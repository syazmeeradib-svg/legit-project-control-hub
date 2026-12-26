"use server";
import type { FormState } from "./actions";
import { asUser } from "./db";
import { day, FOLDERS, STEPS, type Step } from "./domain";
import { editor, explain, isDate, isUuid, log, newId, onProject, orNull, Refused, stale, text, tooLong } from "./edit";
import { version } from "./queries";

const AFTER = { money: true } as const; // defects and files are also needed after a project is finished
const step = (s: string): s is Step => Object.hasOwn(STEPS, s);
const words = (s: string) => s.slice(0, 1).toLowerCase() + s.slice(1);

// Contractors -------------------------------------------------------------------------------------------
/** Share of the days each step gets when only the first and last day are given. A first proposal: every date can be changed. */
const SHARE: Record<Step, number> = { site_walk: 5, measurement: 5, fabrication: 45, delivery: 5, installation: 30, inspection: 5, handover: 5 };
export async function saveContractor(code: string, id: string | null, _: FormState, f: FormData): Promise<FormState> {
  const trade = text(f, "trade"), supplier = text(f, "supplier"), contact = text(f, "contact"), note = text(f, "note"), from = text(f, "from"), to = text(f, "to"), fields: Record<string, string> = {};
  if (trade.length < 2) fields.trade = "Enter the trade, for example Carpentry."; else if (trade.length > 60) fields.trade = "Use 60 characters or fewer.";
  if (supplier && !isUuid(supplier)) fields.supplier = "Choose from the list.";
  if (from && !isDate(from)) fields.from = "Enter a valid date."; if (to && !isDate(to)) fields.to = "Enter a valid date.";
  if (!id && !fields.from && !fields.to && !!from !== !!to) fields[from ? "to" : "from"] = "Enter both days, or leave both empty.";
  if (isDate(from) && isDate(to) && to < from) fields.to = "The last day must be on or after the first day.";
  if (contact.length > 120) fields.contact = "Use 120 characters or fewer."; if (note.length > 500) fields.note = tooLong(note, 500)!;
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, p, me) => {
    const [twin] = await sql`select id from site_contractors where project_id = ${p} and lower(trim(trade)) = lower(${trade}) and id is distinct from ${id ?? text(f, "id")}`;
    if (twin) return { fields: { trade: "This trade is already on the project. Add a detail, for example Carpentry, kitchen." } };
    if (id) {
      const [c] = await sql`select ${version(sql, "c")} as version from site_contractors c where c.id = ${id} and c.project_id = ${p} for update`;
      if (!c) return { error: "This contractor no longer exists." };
      if (c.version !== text(f, "version")) return stale(sql, id, me);
      await sql`update site_contractors set trade = ${trade}, supplier_id = ${orNull(supplier)}, contact = ${orNull(contact)}, note = ${orNull(note)} where id = ${id}`;
      await log(sql, p, me, "site.contractor", `changed the ${words(trade)} contractor`); return { ok: "Contractor saved." };
    }
    const cid = newId(f);
    const [made] = await sql`insert into site_contractors (id, project_id, is_demo, trade, supplier_id, contact, note, created_by) select ${cid}, p.id, p.is_demo, ${trade}, ${orNull(supplier)}, ${orNull(contact)}, ${orNull(note)}, ${me} from projects p where p.id = ${p} on conflict (id) do nothing returning id`;
    if (made && from) {
      let used = 0; const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1, at = (n: number) => new Date(Date.parse(from) + n * 864e5).toISOString().slice(0, 10);
      for (const [s, share] of Object.entries(SHARE)) { const a = Math.min(days - 1, Math.floor((used / 100) * days)); used += share; const b = Math.min(days - 1, Math.max(a, Math.ceil((used / 100) * days) - 1)); await sql`update contractor_dates set start_on = ${at(a)}, due_on = ${at(b)} where contractor_id = ${cid} and step = ${s}`; }
    }
    if (made) await log(sql, p, me, "site.contractor", `added ${words(trade)} to the contractor schedule${from ? `, ${day(from, false)} to ${day(to, false)}` : ""}`);
    return { ok: "Contractor added." };
  }, { form: f });
}
export async function removeContractor(code: string, id: string): Promise<FormState> {
  return onProject(code, async (sql, p, me) => {
    const [c] = await sql`delete from site_contractors where id = ${id} and project_id = ${p} returning trade`; if (!c) return { error: "This contractor no longer exists." };
    await log(sql, p, me, "site.contractor", `removed ${words(c.trade as string)} from the contractor schedule`); return { ok: "Contractor removed." };
  });
}
/** Every step of one contractor in one save. */
export async function saveSteps(code: string, id: string, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, rows = Object.keys(STEPS).map((s) => ({ s: s as Step, off: !!f.get(`off:${s}`), start: text(f, `start:${s}`), due: text(f, `due:${s}`) }));
  for (const r of rows) { if (r.start && !isDate(r.start)) fields[`start:${r.s}`] = "Not a date"; if (r.due && !isDate(r.due)) fields[`due:${r.s}`] = "Not a date"; else if (r.start && !r.due) fields[`due:${r.s}`] = "Add the finish"; else if (r.start && r.due < r.start) fields[`due:${r.s}`] = "Before the start"; }
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, p, me) => {
    const [c] = await sql`select c.trade from site_contractors c where c.id = ${id} and c.project_id = ${p} for update`; if (!c) return { error: "This contractor no longer exists." };
    const [v] = await sql`select to_char(max(updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as v from contractor_dates where contractor_id = ${id}`;
    if (v.v !== text(f, "version")) return { stale: true, error: "Someone has just changed these dates. Your save was not applied. Load the latest version first." };
    let n = 0;
    for (const r of rows) n += (await sql`update contractor_dates set in_scope = case when done_on is null then ${!r.off} else true end, start_on = ${orNull(r.start)}, due_on = ${orNull(r.due)} where contractor_id = ${id} and step = ${r.s} and (in_scope, start_on, due_on) is distinct from (case when done_on is null then ${!r.off} else true end, ${orNull(r.start)}::date, ${orNull(r.due)}::date) returning id`).length;
    if (n) await log(sql, p, me, "site.dates", `changed ${n} date${n > 1 ? "s" : ""} of ${words(c.trade as string)}`);
    return { ok: "Dates saved." };
  }, { form: f });
}
export async function tickStep(code: string, id: string, s: string, done: boolean): Promise<FormState> {
  if (!step(s)) return { error: "Choose a step." };
  return onProject(code, async (sql, p, me) => {
    const [c] = await sql`select trade from site_contractors where id = ${id} and project_id = ${p}`; if (!c) return { error: "This contractor no longer exists." };
    const [x] = await sql`update contractor_dates set done_on = ${done ? sql`app.today()` : null}, done_by = ${done ? me : null} where contractor_id = ${id} and step = ${s} and (done_on is null) = ${done} returning id`;
    if (x) await log(sql, p, me, "site.step", `${done ? "finished" : "reopened"} ${STEPS[s].toLowerCase()} of ${words(c.trade as string)}`);
  });
}

// Checklists --------------------------------------------------------------------------------------------
export async function startChecks(code: string, list: string): Promise<FormState> {
  if (list !== "start" && list !== "handover") return { error: "Choose a checklist." };
  return onProject(code, async (sql, p, me) => { await sql`select app.start_checks(${p}, ${list})`; await log(sql, p, me, "site.checks", `started the ${list === "start" ? "site readiness" : "handover"} checklist`); return { ok: "Checklist started." }; });
}
export async function setCheck(code: string, id: string, state: string): Promise<FormState> {
  if (!["open", "ready", "not_needed"].includes(state)) return { error: "Choose a state." };
  return onProject(code, async (sql, p, me) => {
    const [c] = await sql`update site_checks set state = ${state} where id = ${id} and project_id = ${p} and state <> ${state} returning label`;
    if (c) await log(sql, p, me, "site.check", `${state === "open" ? "reopened" : state === "ready" ? "ticked" : "marked as not needed"}: ${c.label}`);
  });
}
export async function addCheck(code: string, list: string, _: FormState, f: FormData): Promise<FormState> {
  const label = text(f, "label"); if (label.length < 2) return { fields: { label: "Write what has to be ready." } }; if (label.length > 160) return { fields: { label: tooLong(label, 160)! } };
  return onProject(code, async (sql, p, me) => {
    if ((await sql`select 1 from site_checks where project_id = ${p} and list = ${list} and lower(trim(label)) = lower(${label}) and id <> ${newId(f)}`).length) return { fields: { label: "This is already on the list." } };
    await sql`insert into site_checks (id, project_id, list, label, created_by) values (${newId(f)}, ${p}, ${list}, ${label}, ${me}) on conflict (id) do nothing`; return { ok: "Added to the list." };
  }, { form: f });
}

// Defects -----------------------------------------------------------------------------------------------
export async function saveDefect(code: string, id: string | null, _: FormState, f: FormData): Promise<FormState> {
  const v = { title: text(f, "title"), place: text(f, "place"), detail: text(f, "detail"), contractor: text(f, "contractor"), task: text(f, "task"), due: text(f, "due"), major: !!f.get("major"), found: text(f, "found") === "client" ? "client" : "us" }, fields: Record<string, string> = {};
  if (v.title.length < 2) fields.title = "Say what is wrong."; else if (v.title.length > 160) fields.title = tooLong(v.title, 160)!;
  if (v.place.length > 120) fields.place = tooLong(v.place, 120)!; if (v.detail.length > 1000) fields.detail = tooLong(v.detail, 1000)!;
  if (v.due && !isDate(v.due)) fields.due = "Enter a valid date."; if (v.contractor && !isUuid(v.contractor)) fields.contractor = "Choose from the list."; if (v.task && !isUuid(v.task)) fields.task = "Choose from the list.";
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, p, me) => {
    const row = { title: v.title, place: orNull(v.place), detail: orNull(v.detail), major: v.major, found_by: v.found, contractor_id: orNull(v.contractor), due_on: orNull(v.due) };
    if (id) {
      const [d] = await sql`select ${version(sql, "d")} as version from defects d where d.id = ${id} and d.project_id = ${p} for update`; if (!d) return { error: "This defect no longer exists." };
      if (d.version !== text(f, "version")) return stale(sql, id, me);
      await sql`update defects set ${sql(row)} where id = ${id}`; await log(sql, p, me, "site.defect", `changed the defect "${v.title}"`); return { ok: "Defect saved." };
    }
    const [made] = await sql`insert into defects ${sql({ id: newId(f), project_id: p, raised_by: me, task_id: orNull(v.task), ...row })} on conflict (id) do nothing returning no`;
    if (made) await log(sql, p, me, "site.defect", `recorded defect ${made.no}: ${v.title}`);
    return { ok: "Defect recorded." };
  }, { ...AFTER, form: f });
}
export async function moveDefect(code: string, id: string, to: string, note = ""): Promise<FormState> {
  if (note.length > 300) return { fields: { note: tooLong(note, 300)! } };
  return onProject(code, async (sql, p, me) => {
    const [d] = await sql`select no, title from defects where id = ${id} and project_id = ${p}`; if (!d) return { error: "This defect no longer exists." };
    await sql`select app.move_defect(${id}, ${to}, ${note})`;
    await log(sql, p, me, "site.defect", `${{ fixed: "marked as fixed", closed: "checked and closed", open: "sent back", cancelled: "marked as not a defect" }[to]} defect ${d.no}: ${d.title}`);
    return { ok: { fixed: "Marked as fixed. Someone checks it next.", closed: "Defect closed.", open: "Defect is open again.", cancelled: "Marked as not a defect." }[to] };
  }, AFTER);
}

// Handover ----------------------------------------------------------------------------------------------
export async function planHandover(code: string, _: FormState, f: FormData): Promise<FormState> {
  const planned = text(f, "planned"), until = text(f, "until"), note = text(f, "note"), fields: Record<string, string> = {};
  if (planned && !isDate(planned)) fields.planned = "Enter a valid date."; if (until && !isDate(until)) fields.until = "Enter a valid date."; if (note.length > 1000) fields.note = tooLong(note, 1000)!;
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, p, me) => {
    await sql`insert into handovers (project_id, planned_on, liability_until, note, created_by) values (${p}, ${orNull(planned)}, ${orNull(until)}, ${orNull(note)}, ${me}) on conflict (project_id) do update set planned_on = excluded.planned_on, liability_until = excluded.liability_until, note = excluded.note`;
    await log(sql, p, me, "site.handover", planned ? `planned the handover for ${day(planned)}` : "changed the handover plan"); return { ok: "Handover plan saved." };
  }, { form: f });
}
export async function signHandover(code: string, _: FormState, f: FormData): Promise<FormState> {
  const on = text(f, "on"), received = text(f, "received"), until = text(f, "until"), fields: Record<string, string> = {};
  if (!isDate(on)) fields.on = "Enter the day the client signed."; if (received.length < 2) fields.received = "Enter the name on the client's side."; else if (received.length > 160) fields.received = tooLong(received, 160)!;
  if (until && !isDate(until)) fields.until = "Enter a valid date."; else if (until && until <= on) fields.until = "This must be after the handover.";
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, p, me) => { await sql`select app.sign_handover(${p}, ${on}, ${received}, ${orNull(until)})`; await log(sql, p, me, "site.handover", `handed the project over to ${received} on ${day(on)}`); return { ok: "Handover is signed." }; }, { form: f });
}
export async function reopenHandover(code: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason"); if (reason.length < 3) return { fields: { reason: "Give the reason." } }; if (reason.length > 300) return { fields: { reason: tooLong(reason, 300)! } };
  return onProject(code, async (sql, p, me) => { await sql`select app.reopen_handover(${p}, ${reason})`; await log(sql, p, me, "site.handover", `reopened the handover: ${reason}`); return { ok: "Handover is open again." }; }, { form: f });
}

// Files -------------------------------------------------------------------------------------------------
export type FileInfo = { id: string; name: string; mime: string; size: number; folder: string; defect?: string; phase?: string; task?: string; quote?: string };
/** Books the space and checks the rules before any byte is sent. The parts go to /api/files/[id]. */
export async function startFile(code: string, i: FileInfo, workspace: string): Promise<FormState> {
  try {
    const f = new FormData(); f.set("workspace", workspace); const { user, demo } = await editor(f, i.quote ? "buy" : "edit"), name = String(i.name).replace(/[\0-\x1f\\/:*?"<>|]/g, " ").trim().slice(-160) || "file";
    if (![i.id, i.defect, i.task, i.quote].every((x) => x === undefined || isUuid(x)) || !isUuid(i.id) || !Object.hasOwn(FOLDERS, i.folder) || !Number.isInteger(i.size)) throw new Refused("This file cannot be added here.");
    if (i.size < 1) throw new Refused(`${name} is empty.`);
    return await asUser(user.id, async (sql) => {
      const [p] = await sql`select id from projects where project_code = ${code} and is_demo = ${demo} and status <> 'cancelled'`; if (!p) return { error: "This project no longer exists." };
      if ((await sql`select 1 from project_documents where id = ${i.id}`).length) return null; // trying again after a lost connection
      const title = name.replace(/\.[a-z0-9]{2,5}$/i, "").trim();
      await sql`insert into project_documents ${sql({ id: i.id, project_id: p.id, folder: i.folder, title: title.length < 2 ? name.padEnd(2, "_") : title, file_name: name, mime_type: i.mime, byte_size: i.size, storage_provider: "database", storage_ref: i.id, uploaded_by: user.id, defect_id: i.defect ?? null, phase: i.phase ?? null, task_id: i.task ?? null, quote_id: i.quote ?? null })}`;
      return null;
    });
  } catch (e) { return explain(e); }
}
/** After the last part: one line in the history, and every open page shows the new files. */
export async function filesAdded(code: string, ids: string[]): Promise<FormState> {
  if (!Array.isArray(ids) || ids.length > 50 || !ids.every(isUuid)) return { error: "Nothing to add." };
  return onProject(code, async (sql, p, me) => {
    const rows = await sql`select d.title, d.folder, d.quote_id, x.no, t.title as task from project_documents d left join defects x on x.id = d.defect_id left join project_tasks t on t.id = d.task_id where d.id = any(${ids}::uuid[]) and d.project_id = ${p} and d.uploaded_by = ${me} and d.ready_at is not null and d.removed_at is null`;
    if (!rows.length) return { error: "The upload did not finish. Try again." };
    const [r] = rows, n = rows.length;
    await log(sql, p, me, "files.added", r.quote_id ? "attached a quotation file" : `added ${n > 1 ? `${n} ${r.no ? "photos" : "files"}` : r.no ? "a photo" : `"${r.title}"`} to ${r.no ? `defect ${r.no}` : r.task ?? FOLDERS[r.folder as keyof typeof FOLDERS].toLowerCase()}`);
    return { ok: n > 1 ? `${n} files added.` : "File added." };
  }, AFTER);
}
export async function removeFile(code: string, id: string): Promise<FormState> {
  if (!isUuid(id)) return { error: "This file no longer exists." };
  return onProject(code, async (sql, p, me) => {
    const [d] = await sql`select title, quote_id from project_documents where id = ${id} and project_id = ${p} and removed_at is null`; if (!d) return { error: "This file no longer exists." };
    await sql`select app.remove_file(${id})`; await log(sql, p, me, "files.removed", d.quote_id ? "removed a quotation file" : `removed the file "${d.title}"`); return { ok: "File removed." };
  }, AFTER);
}
