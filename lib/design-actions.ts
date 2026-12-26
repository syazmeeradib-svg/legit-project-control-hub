"use server";
import type { FormState } from "./actions";
import { day, WORK_STATUS } from "./domain";
import { isDate, isUuid, log, onProject, orNull, stale, text } from "./edit";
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
