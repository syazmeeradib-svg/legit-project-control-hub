"use server";
import type { FormState } from "./actions";
import { day, DRAWING_KINDS, WORK_STATUS } from "./domain";
import { isDate, isUuid, log, newId, onProject, orNull, stale, text, tooLong } from "./edit";
import { version } from "./queries";

/** Sets up the design of a project, or changes who leads it and when it is due. */
export async function saveDesign(code: string, _: FormState, f: FormData): Promise<FormState> {
  const lead = text(f, "lead"), start = text(f, "start"), due = text(f, "due"), spread = !!f.get("spread"), fields: Record<string, string> = {};
  if (lead && !isUuid(lead)) fields.lead = "Choose a designer.";
  if (!isDate(start)) fields.start = "Enter the design start date.";
  if (!isDate(due)) fields.due = "Enter the design due date.";
  else if (isDate(start) && due < start) fields.due = "Due must be on or after the start.";
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, id, me) => {
    let [d] = await sql`select d.id, d.lead_designer_id as lead, ${version(sql, "d")} as version from design_projects d where d.project_id = ${id} for update`;
    const fresh = !d;
    if (fresh) {
      if (f.has("version")) return { error: "This design no longer exists." };
      [d] = await sql`insert into design_projects (project_id, lead_designer_id, design_start, design_due, created_by) values (${id}, ${orNull(lead)}, ${start}, ${due}, ${me}) on conflict (project_id) do nothing returning id, lead_designer_id as lead`;
      if (!d) return { error: "Someone has just set up this design. Load the page again." };
      await sql`insert into design_project_stages (design_project_id, stage_code) select ${d.id}, code from design_stage_types where is_active`;
    } else {
      if (d.version !== text(f, "version")) return stale(sql, d.id, me);
      const done = await sql`update design_projects set lead_designer_id = ${orNull(lead)}, design_start = ${start}, design_due = ${due} where id = ${d.id} returning id`;
      if (!done.length) return { error: "Only a project manager or the design lead can change this." };
    }
    // Each open stage gets a share of the days that matches its weight. Finished stages keep their dates.
    if (fresh || spread) await sql`update design_project_stages s set due_date = ${start}::date + round((${due}::date - ${start}::date) * x.upto / x.total)::int
      from (select code, sum(weight) over (order by sort)::numeric as upto, sum(weight) over ()::numeric as total from design_stage_types where is_active) x
      where s.design_project_id = ${d.id} and s.stage_code = x.code and s.status not in ('completed', 'cancelled')`;
    const [who] = lead ? await sql`select full_name as name from employees where id = ${lead}` : [];
    await log(sql, id, me, fresh ? "design.set_up" : "design.updated", fresh ? `set up the design, due ${day(due)}${who ? `, led by ${who.name}` : ""}` : (d.lead ?? "") !== lead ? who ? `made ${who.name} the lead designer` : "removed the lead designer" : `changed the design dates to ${day(start)} – ${day(due)}`);
    return { ok: fresh ? "Design is set up." : "Saved." };
  }, { form: f });
}

export async function setStage(code: string, stage: string, change: { status?: string; due?: string; inScope?: boolean }): Promise<FormState> {
  const { status, due, inScope } = change;
  if (status !== undefined && (!Object.hasOwn(WORK_STATUS, status) || status === "cancelled")) return { error: "Choose a status." };
  if (due !== undefined && due !== "" && !isDate(due)) return { error: "Enter a valid date." };
  return onProject(code, async (sql, id, me) => {
    const [s] = await sql`select s.id, t.name, s.status from design_project_stages s join design_projects d on d.id = s.design_project_id join design_stage_types t on t.code = s.stage_code where d.project_id = ${id} and s.stage_code = ${stage}`;
    if (!s) return { error: "This stage no longer exists." };
    const set = { ...(status !== undefined && { status }), ...(due !== undefined && { due_date: orNull(due) }), ...(inScope !== undefined && { in_scope: inScope }) };
    if (!Object.keys(set).length) return { error: "Nothing to change." };
    const done = await sql`update design_project_stages set ${sql(set)} where id = ${s.id} returning id`;
    if (!done.length) return { error: "Only the lead designer, the design lead or a project manager can change this stage." };
    await log(sql, id, me, "design.stage", status !== undefined ? `set ${s.name.toLowerCase()} to ${WORK_STATUS[status as keyof typeof WORK_STATUS].toLowerCase()}` : due !== undefined ? `set ${s.name.toLowerCase()} due ${day(due || null)}` : `${inScope ? "added" : "left out"} ${s.name.toLowerCase()} ${inScope ? "to" : "of"} the design scope`);
  });
}

// Drawings ----------------------------------------------------------------------------------------------
export async function saveDrawing(code: string, id: string | null, _: FormState, f: FormData): Promise<FormState> {
  const v = { title: text(f, "title"), no: text(f, "no"), kind: text(f, "kind"), stage: text(f, "stage"), area: text(f, "area"), assignee: text(f, "assignee"), due: text(f, "due") }, fields: Record<string, string> = {};
  if (v.title.length < 2) fields.title = "Name the drawing."; else if (v.title.length > 160) fields.title = tooLong(v.title, 160)!;
  if (v.no.length > 40) fields.no = "Use 40 characters or fewer."; if (v.due && !isDate(v.due)) fields.due = "Enter a valid date."; if (v.assignee && !isUuid(v.assignee)) fields.assignee = "Choose from the list.";
  if (Object.keys(fields).length) return { fields }; if (!Object.hasOwn(DRAWING_KINDS, v.kind)) return { error: "Choose a type." };
  return onProject(code, async (sql, p, me) => {
    const [g] = await sql`select id from design_projects where project_id = ${p}`; if (!g) return { error: "Set up the design first." };
    if (v.no && (await sql`select 1 from design_deliverables where design_project_id = ${g.id} and lower(drawing_no) = lower(${v.no}) and id <> ${id ?? newId(f)}`).length) return { fields: { no: "This number is already used on this project." } };
    const row = { title: v.title, drawing_no: orNull(v.no), kind: v.kind, stage_code: v.stage, area: orNull(v.area.slice(0, 80)), assignee_id: orNull(v.assignee), due_date: orNull(v.due) };
    if (id) {
      const [d] = await sql`select ${version(sql, "d")} as version, d.current_revision as n from design_deliverables d where d.id = ${id} and d.design_project_id = ${g.id} for update`; if (!d) return { error: "This drawing no longer exists." };
      if (d.version !== text(f, "version")) return stale(sql, id, me);
      if (!(await sql`update design_deliverables set ${sql(row)} where id = ${id} returning id`).length) return { error: "You do not have permission to do this." };
      return { ok: "Drawing saved." };
    }
    const [made] = await sql`insert into design_deliverables ${sql({ id: newId(f), design_project_id: g.id, created_by: me, requires_management_approval: !!f.get("boss"), ...row })} on conflict (id) do nothing returning id`;
    if (made) await log(sql, p, me, "design.drawing", `added the drawing ${[v.no, v.title].filter(Boolean).join(" ")}`);
    return { ok: "Drawing added." };
  }, { form: f });
}
export async function cancelDrawing(code: string, id: string): Promise<FormState> {
  return onProject(code, async (sql, p, me) => {
    const [d] = await sql`update design_deliverables d set status = 'cancelled' from design_projects g where d.id = ${id} and g.id = d.design_project_id and g.project_id = ${p} and d.current_revision = 0 returning d.title`; if (!d) return { error: "A drawing with revisions stays on the list." };
    await log(sql, p, me, "design.drawing", `removed the drawing ${d.title}`);
  });
}
const drawing = async (sql: Parameters<Parameters<typeof onProject>[1]>[0], project: string, where: { id?: string; revision?: string }) => (await sql`select d.id, d.title, coalesce(r.revision_no, d.current_revision + 1) as no from design_deliverables d join design_projects g on g.id = d.design_project_id left join design_revisions r on r.deliverable_id = d.id and r.id = ${where.revision ?? null} where g.project_id = ${project} and (d.id = ${where.id ?? null} or r.id = ${where.revision ?? null})`)[0];
export async function submitDrawing(code: string, id: string, _: FormState, f: FormData): Promise<FormState> {
  const file = text(f, "file"), url = text(f, "url"), notes = text(f, "notes");
  if (!file && !url) return { error: "Choose a file, or paste a link." }; if (!file && !/^https:\/\/\S+$/i.test(url)) return { fields: { url: "Paste the full link, starting with https://" } }; if (notes.length > 500) return { fields: { notes: tooLong(notes, 500)! } };
  return onProject(code, async (sql, p, me) => {
    const d = await drawing(sql, p, { id }); if (!d) return { error: "This drawing no longer exists." };
    if (d.no > 1 && notes.length < 3) return { fields: { notes: "Say what changed, so the site and the client know." } };
    await sql`select app.submit_drawing(${newId(f)}, ${id}, ${orNull(file)}, ${file ? null : url}, ${notes})`;
    await log(sql, p, me, "design.drawing", `uploaded revision ${d.no} of ${d.title}`); return { ok: "Sent for checking." };
  }, { form: f });
}
export async function checkDrawing(code: string, revision: string, ok: boolean, _: FormState, f: FormData): Promise<FormState> {
  const note = text(f, "note"); if (!ok && note.length < 3) return { fields: { note: "Say what has to change." } }; if (note.length > 1000) return { fields: { note: tooLong(note, 1000)! } };
  return onProject(code, async (sql, p, me) => {
    const d = await drawing(sql, p, { revision }); if (!d) return { error: "This drawing no longer exists." };
    await sql`select app.review_drawing(${revision}, ${ok}, ${note})`; await log(sql, p, me, "design.drawing", `${ok ? "checked" : "sent back"} revision ${d.no} of ${d.title}`); return { ok: ok ? "Marked as correct." : "Sent back." };
  }, { form: f });
}
export async function clientAnswer(code: string, revision: string, ok: boolean, _: FormState, f: FormData): Promise<FormState> {
  const name = text(f, "name"), on = text(f, "on"), note = text(f, "note"), fields: Record<string, string> = {};
  if (name.length < 2) fields.name = "Enter the name on the client's side."; if (!isDate(on)) fields.on = "Enter the day the client answered."; if (!ok && note.length < 3) fields.note = "Write what the client wants changed."; else if (note.length > 1000) fields.note = tooLong(note, 1000)!;
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, p, me) => {
    const d = await drawing(sql, p, { revision }); if (!d) return { error: "This drawing no longer exists." };
    await sql`select app.client_answer(${revision}, ${ok}, ${name}, ${on}, ${note})`; await log(sql, p, me, "design.drawing", `recorded that ${name} ${ok ? "approved" : "wants changes to"} revision ${d.no} of ${d.title}`); return { ok: ok ? "Approval recorded. The site can build from it." : "Changes recorded." };
  }, { form: f });
}
