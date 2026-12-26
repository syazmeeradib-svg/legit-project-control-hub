"use server";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as auth from "./auth";
import { asUser, type Tx } from "./db";
import { CATEGORIES, CAUSES, CHANGE_STATES, day, isDate, METHODS, money, PHASES, PRIORITIES, REGIONS, rm, STAGES, STATUSES, when, WORK_CATEGORIES, WORK_STATUS } from "./domain";
import { passwordProblem } from "./password";
import { editor, explain, isUuid, log, newId, NOTES, onProject, orNull, SHORT, stale, text, tooLong } from "./edit";
import { version } from "./queries";

export type FormState = { error?: string; fields?: Record<string, string>; ok?: string; stale?: boolean; signIn?: boolean } | null;

const oneOf = <T extends object>(set: T, v: string): v is Extract<keyof T, string> => Object.hasOwn(set, v);

export async function login(_: FormState, f: FormData): Promise<FormState> {
  let r;
  try { r = await auth.signIn(text(f, "email"), String(f.get("password") ?? "")); }
  catch (e) { console.error(e); return { error: "Cannot reach the database. Try again in a moment." }; }
  if ("error" in r) return { error: r.error };
  redirect("/");
}
export async function logout() { await auth.signOut(); redirect("/login"); }

export async function switchWorkspace(f: FormData) {
  await auth.requireUser();
  await auth.setWorkspace(f.get("to") === "demo");
  redirect("/");
}

export async function updatePassword(_: FormState, f: FormData): Promise<FormState> {
  const user = await auth.currentUser();
  if (!user) redirect("/login");
  const next = String(f.get("next") ?? "");
  const problem = passwordProblem(next);
  if (problem) return { fields: { next: problem } };
  if (next !== f.get("confirm")) return { fields: { confirm: "The two passwords do not match." } };
  const r = await auth.changePassword(user.id, String(f.get("current") ?? ""), next);
  if ("fields" in r) return { fields: r.fields };
  if (user.mustChange) redirect("/");
  revalidatePath("/", "layout");
  return { ok: "Password changed. Other devices have been signed out." };
}

function readProject(f: FormData) {
  const fields: Record<string, string> = {};
  const v = {
    name: text(f, "name"), location: text(f, "location"), region: text(f, "region"), category: text(f, "category"), type: text(f, "propertyType"),
    status: text(f, "status") || "active", stage: text(f, "stage") || "planning", manager: text(f, "manager"), sales: text(f, "sales"),
    start: text(f, "start"), target: text(f, "target"), value: text(f, "value"), scope: text(f, "scope"),
    drawings: text(f, "drawings"), cause: text(f, "cause"), holdNote: text(f, "holdNote"),
  };
  const long = (k: "name" | "location" | "type" | "scope" | "drawings" | "holdNote", field: string, max: number) => { const m = tooLong(v[k], max); if (m) fields[field] = m; };
  long("name", "name", 160); long("location", "location", SHORT); long("type", "propertyType", SHORT); long("scope", "scope", NOTES); long("drawings", "drawings", 500); long("holdNote", "holdNote", SHORT);
  if (v.name.length < 2) fields.name = "Enter a project name.";
  if (v.location.length < 2) fields.location = "Enter the site location.";
  if (!oneOf(REGIONS, v.region)) fields.region = "Choose a region.";
  if (!oneOf(CATEGORIES, v.category)) fields.category = "Choose a category.";
  if (!oneOf(STATUSES, v.status)) fields.status = "Choose a status.";
  if (!oneOf(STAGES, v.stage)) fields.stage = "Choose a stage.";
  if (v.start && !isDate(v.start)) fields.start = "Enter a valid date.";
  if (!isDate(v.target)) fields.target = "Enter the target completion date.";
  else if (v.start && v.target < v.start) fields.target = "Target must be on or after the start date.";
  const value = v.value ? money(v.value) : null;
  if (v.value && value === null) fields.value = "Enter an amount such as 85000 or 85,000.00.";
  if (f.get("paymentPlan") && !v.value) fields.value = "The payment plan needs a contract value.";
  else if (f.get("paymentPlan") && value !== null && Number(value) < 1) fields.value = "The payment plan needs a contract value of at least RM1.";
  if (v.drawings && !/^https:\/\/\S+$/i.test(v.drawings)) fields.drawings = "Paste the full link, starting with https://";
  if (v.status === "on_hold" && !oneOf(CAUSES, v.cause)) fields.cause = "Say what the project is waiting for.";
  if (v.manager && !isUuid(v.manager)) fields.manager = "Choose a project manager.";
  if (v.sales && !isUuid(v.sales)) fields.sales = "Choose a person.";
  return { v, value, fields };
}

/** Today in Malaysia, as YYYY-MM-DD. The database checks again with its own clock. */
const today = () => new Date(Date.now() + 288e5).toISOString().slice(0, 10);
const PROGRAMME: [string, number][] = [["Design approval", 25], ["Procurement", 15], ["Site works", 30], ["Installation", 20], ["Handover", 10]];
const PAYMENTS: [string, number][] = [["40% deposit", 40], ["30% before installation", 30], ["25% substantial completion", 25], ["5% final balance", 5]];

export async function createProject(_: FormState, f: FormData): Promise<FormState> {
  const { v, value, fields } = readProject(f);
  const clientId = text(f, "client"), clientName = text(f, "clientName");
  if (clientId === "new" ? clientName.length < 2 : !isUuid(clientId)) fields[clientId === "new" ? "clientName" : "client"] = "Choose a client or enter a new one.";
  else if (clientId === "new") for (const [k, max] of [["clientName", 160], ["clientPhone", SHORT]] as const) { const m = tooLong(text(f, k), max); if (m) fields[k] = m; }
  if (Object.keys(fields).length) return { error: "Check the highlighted fields.", fields };
  let code: string;
  try {
    const { user, demo } = await editor(f);
    const id = newId(f);
    code = await asUser(user.id, async (sql) => {
      // The same form sent twice, after a lost connection, opens the project already made.
      const [made] = await sql`select project_code from projects where id = ${id}`;
      if (made) return made.project_code as string;
      let client = clientId;
      if (client === "new") {
        const [c] = await sql`insert into clients (client_code, name, phone, created_by, is_demo) values (app.next_code('CL'), ${clientName}, ${orNull(text(f, "clientPhone"))}, ${user.id}, ${demo}) returning id`;
        client = c.id;
      }
      const [p] = await sql`insert into projects (id, drawings_url, project_code, client_id, name, site_location, region, category, property_type, status, stage, project_manager_id, client_contact_id, kickoff_date, target_date, contract_value, scope_summary, created_by, is_demo)
        values (${id}, ${orNull(v.drawings)}, ${demo ? sql`app.next_code('DEMO')` : sql`app.next_project_code()`}, ${client}, ${v.name}, ${v.location}, ${v.region}, ${v.category}, ${orNull(v.type)}, 'active', ${v.stage}, ${orNull(v.manager)}, ${orNull(v.sales)}, ${orNull(v.start)}, ${v.target}, ${value}, ${orNull(v.scope)}, ${user.id}, ${demo})
        returning id, project_code`;
      if (v.manager) await sql`insert into project_members (project_id, employee_id, responsibility, added_by) values (${p.id}, ${v.manager}, 'Project manager', ${user.id})`;
      if (f.get("programme")) for (const [i, [title, weight]] of PROGRAMME.entries())
        await sql`insert into project_milestones (project_id, title, sort, weight, due_date, created_by) values (${p.id}, ${title}, ${i}, ${weight}, ${i === PROGRAMME.length - 1 ? v.target : null}, ${user.id})`;
      // The last stage takes the remainder so the four always add up to the contract value.
      if (f.get("paymentPlan") && value && Number(value) > 0) for (const [i, [title, pct]] of PAYMENTS.entries())
        await sql`insert into project_milestones (project_id, kind, title, sort, amount_due, amount_received, created_by)
          values (${p.id}, 'payment', ${title}, ${i}, ${i < 3 ? sql`round(${value}::numeric * ${pct} / 100, 2)`
            : sql`${value}::numeric - (select sum(amount_due) from project_milestones where project_id = ${p.id} and kind = 'payment')`}, 0, ${user.id})`;
      await log(sql, p.id, user.id, "project.created", `created the project ${v.name}`);
      return p.project_code as string;
    });
  } catch (e) { return explain(e); }
  revalidatePath("/", "layout");
  redirect(`/projects/${code}`);
}

export async function updateProject(code: string, _: FormState, f: FormData): Promise<FormState> {
  const { v, value, fields } = readProject(f);
  if (Object.keys(fields).length) return { error: "Check the highlighted fields.", fields };
  try {
    const { user, demo } = await editor(f);
    const r = await asUser(user.id, async (sql): Promise<FormState> => {
      const [p] = await sql`select id, status, stage, target_date as target, project_manager_id as manager, programme_locked_at is not null as locked, ${version(sql, "projects")} as version from projects where project_code = ${code} and is_demo = ${demo} for update`;
      if (!p) return { error: "This project no longer exists." };
      if (p.version !== text(f, "version")) return stale(sql, p.id, user.id);
      if (v.status === "completed" && p.status !== "completed") {
        const [{ open }] = await sql`select (select count(*) from project_milestones where project_id = ${p.id} and kind = 'programme' and completed_on is null)
          + (select count(*) from project_tasks where project_id = ${p.id} and status not in ('completed','cancelled')) as open`;
        if (Number(open) > 0) return { error: `${open} milestones or work items are still open. Close them before completing the project.`, fields: { status: "Still has open items." } };
      }
      const moved = p.target !== v.target, why = text(f, "moveCause"), note = text(f, "moveNote");
      if (moved && p.locked) {
        if (!oneOf(CAUSES, why)) return { error: "Check the highlighted fields.", fields: { moveCause: "The programme is locked. Say why the target moved." } };
        const long = tooLong(note, 500); if (long) return { error: "Check the highlighted fields.", fields: { moveNote: long } };
        await sql`select set_config('app.delay_cause', ${why}, true), set_config('app.delay_note', ${note}, true)`;
      }
      await sql`update projects set name = ${v.name}, site_location = ${v.location}, region = ${v.region}, category = ${v.category}, property_type = ${orNull(v.type)}, status = ${v.status}, stage = ${v.stage},
        project_manager_id = ${orNull(v.manager)}, client_contact_id = ${orNull(v.sales)}, kickoff_date = ${orNull(v.start)}, target_date = ${v.target}, contract_value = ${value}, scope_summary = ${orNull(v.scope)}, drawings_url = ${orNull(v.drawings)},
        hold_cause = ${v.status === "on_hold" ? v.cause : null}, hold_note = ${v.status === "on_hold" ? orNull(v.holdNote) : null},
        completed_on = ${v.status === "completed" ? sql`coalesce(completed_on, app.today())` : null} where id = ${p.id}`;
      // The last milestone is the handover. While dates are still open to change it follows the target; a locked date only moves on its own, with a reason.
      const [last] = moved && !p.locked ? await sql`update project_milestones set due_date = ${v.target} where id = (select id from project_milestones where project_id = ${p.id} and kind = 'programme' order by sort desc, due_date desc nulls last limit 1)
        and due_date = ${p.target} and completed_on is null and (start_date is null or start_date <= ${v.target}) returning title` : [];
      if (moved) await log(sql, p.id, user.id, "project.target", `moved the target completion from ${day(p.target)} to ${day(v.target)}${p.locked ? `: ${CAUSES[why as keyof typeof CAUSES].toLowerCase()}` : last ? `, and ${last.title} with it` : ""}`);
      if ((p.manager ?? "") !== v.manager) { const [m] = v.manager ? await sql`select full_name as name from employees where id = ${v.manager}` : []; await log(sql, p.id, user.id, "project.manager", m ? `made ${m.name} the project manager` : "removed the project manager"); }
      const staged = p.stage !== v.stage && oneOf(STAGES, v.stage), changed = p.status !== v.status && oneOf(STATUSES, v.status);
      await log(sql, p.id, user.id, "project.updated", changed ? `changed status to ${STATUSES[v.status as keyof typeof STATUSES]}` : staged ? `moved the project to ${STAGES[v.stage as keyof typeof STAGES]}` : "updated project details");
      return null;
    });
    if (r) return r;
  } catch (e) { return explain(e); }
  revalidatePath("/", "layout");
  redirect(`/projects/${code}`);
}

function readWork(f: FormData) {
  const fields: Record<string, string> = {};
  const v = {
    title: text(f, "title"), category: text(f, "category"), due: text(f, "due"), priority: text(f, "priority"), assignee: text(f, "assignee"), milestone: text(f, "milestone"),
    notes: text(f, "notes"), waiting: text(f, "waiting"), outside: text(f, "outside"),
    state: text(f, "changeState"), approvedBy: text(f, "approvedBy"), approvedOn: text(f, "approvedOn"), evidence: text(f, "evidence"),
  };
  for (const [k, max] of [["title", 200], ["notes", NOTES], ["outside", 160], ["approvedBy", SHORT], ["evidence", 500]] as const) { const m = tooLong(v[k], max); if (m) fields[k] = m; }
  if (v.title.length < 2) fields.title = "Describe the work.";
  if (!isDate(v.due)) fields.due = "Enter a due date.";
  if (!oneOf(WORK_CATEGORIES, v.category)) fields.category = "Choose a type.";
  if (!oneOf(PRIORITIES, v.priority)) fields.priority = "Choose a priority.";
  if (v.waiting && !oneOf(CAUSES, v.waiting)) fields.waiting = "Choose from the list.";
  const change = v.category === "change_request", typed = change ? text(f, "changeAmount") : "", amount = typed ? money(typed) : null;
  if (change) {
    if (!oneOf(CHANGE_STATES, v.state)) fields.changeState = "Choose where this change stands.";
    if (typed && amount === null) fields.changeAmount = "Enter an amount such as 1500 or 1,500.00.";
    if ((v.state === "approved" || v.state === "priced") && !typed) fields.changeAmount = "Enter the price. Use 0 if there is no charge.";
    if (v.state === "approved") {
      if (v.approvedBy.length < 2) fields.approvedBy = "Who approved it on the client's side?";
      if (!isDate(v.approvedOn)) fields.approvedOn = "When did they approve it?";
      else if (v.approvedOn > today()) fields.approvedOn = "This date is in the future.";
      if (v.evidence.length < 2) fields.evidence = "Where is the proof? For example the WhatsApp message date.";
    }
  }
  const approved = change && v.state === "approved";
  return { v, fields, row: {
    category: v.category, title: v.title, assignee_id: orNull(v.assignee), milestone_id: orNull(v.milestone), due_date: v.due, priority: v.priority, description: orNull(v.notes), waiting_for: orNull(v.waiting), outside_company: orNull(v.outside),
    change_state: change ? v.state : null, change_amount: amount, approved_by_client: approved ? v.approvedBy : null, approved_on: approved ? v.approvedOn : null, approval_evidence: change ? orNull(v.evidence) : null,
  } };
}
/** An approved client change with a price becomes its own payment stage. */
async function billChange(sql: Tx, projectId: string, taskId: string, me: string, row: { title: string; change_state: string | null; change_amount: string | null }) {
  if (row.change_state !== "approved" || !(Number(row.change_amount) > 0)) return;
  const [m] = await sql`insert into project_milestones (project_id, kind, title, sort, amount_due, amount_received, change_id, created_by)
    values (${projectId}, 'payment', ${`Change: ${row.title}`.slice(0, 160)}, 100, ${row.change_amount}, 0, ${taskId}, ${me}) on conflict (change_id) do nothing returning id`;
  if (m) await log(sql, projectId, me, "change.approved", `recorded client approval of ${rm(Number(row.change_amount))} for ${row.title}`);
}

export async function saveWork(code: string, taskId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const { v, fields, row } = readWork(f);
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, id, me) => {
    if (!taskId) {
      const task = newId(f);
      const [t] = await sql`insert into project_tasks ${sql({ id: task, project_id: id, created_by: me, ...row, ...(v.state === "rejected" && row.change_state ? { status: "cancelled" } : {}) })} on conflict (id) do nothing returning id`;
      if (!t) return { ok: "Added." }; // sent twice after a lost connection
      await log(sql, id, me, "task.created", `added ${WORK_CATEGORIES[v.category as keyof typeof WORK_CATEGORIES].toLowerCase()}: ${v.title}`);
      await billChange(sql, id, task, me, row);
      return { ok: "Added." };
    }
    if (!isUuid(taskId)) return { error: "This item no longer exists." };
    const [t] = await sql`select t.status, t.change_state, t.change_amount::text as amount, ${version(sql, "t")} as version, exists (select from project_milestones m where m.change_id = t.id and m.reversed_at is null) as billed
      from project_tasks t where t.id = ${taskId} and t.project_id = ${id} for update of t`;
    if (!t) return { error: "This item no longer exists." };
    if (t.version !== text(f, "version")) return stale(sql, taskId, me);
    if (t.billed && (row.change_state !== "approved" || Number(row.change_amount) !== Number(t.amount)))
      return { fields: { changeAmount: `This approval already made a payment stage of ${rm(Number(t.amount))}. Add a new change request for the difference, or reverse this change.` } };
    const dropped = row.change_state === "rejected" && t.change_state !== "rejected", revived = row.change_state !== "rejected" && (t.change_state === "rejected" || (t.status === "cancelled" && row.change_state === "approved" && t.change_state !== "approved"));
    await sql`update project_tasks set ${sql({ ...row, ...(dropped ? { status: "cancelled", completed_at: null } : revived ? { status: "not_started", completed_at: null } : {}) })} where id = ${taskId}`;
    await log(sql, id, me, "task.updated", `edited ${v.title}`);
    await billChange(sql, id, taskId, me, row);
    return { ok: "Saved." };
  }, { form: f });
}

export async function setWorkStatus(code: string, taskId: string, status: string, cause?: string, note?: string): Promise<FormState> {
  if (!oneOf(WORK_STATUS, status) || !isUuid(taskId)) return { error: "Choose a status." };
  const blocked = status === "on_hold";
  if (blocked && !oneOf(CAUSES, cause ?? "")) return { fields: { cause: "Say what it is waiting for." } };
  return onProject(code, async (sql, id, me) => {
    const line = (note ?? "").replaceAll("\0", "").trim().slice(0, 500);
    if (blocked && line) { const [{ n }] = await sql`select coalesce(length(description), 0) as n from project_tasks where id = ${taskId} and project_id = ${id}`.then((r) => (r.length ? r : [{ n: 0 }])); if (n + line.length + 12 > NOTES) return { error: "The notes on this item are full. Edit the item and shorten them first." }; }
    const [t] = await sql`update project_tasks set status = ${status}, completed_at = ${status === "completed" ? sql`coalesce(completed_at, now())` : null}, waiting_for = ${blocked ? cause! : null}
      ${blocked && line ? sql`, description = concat_ws(E'\n', description, to_char(app.today(), 'FMDD Mon') || ': ' || ${line}::text)` : sql``}
      where id = ${taskId} and project_id = ${id} returning title`;
    if (!t) return { error: "This item no longer exists." };
    await log(sql, id, me, `task.${status}`, blocked ? `put ${t.title} on hold, waiting for ${CAUSES[cause as keyof typeof CAUSES].toLowerCase()}` : `marked ${t.title} as ${WORK_STATUS[status].toLowerCase()}`);
  });
}

export async function setMilestoneDone(code: string, milestoneId: string, done: boolean): Promise<FormState> {
  if (!isUuid(milestoneId)) return { error: "Choose a milestone." };
  return onProject(code, async (sql, id, me) => {
    const [now] = await sql`select title, completed_on as on, (select full_name from employees where id = verified_by) as by from project_milestones where id = ${milestoneId} and project_id = ${id} and kind = 'programme' for update`;
    if (!now) return { error: "This milestone no longer exists." };
    if (done && now.on) return { error: `${now.title} was already verified by ${now.by} on ${day(now.on)}.` };
    if (!done && !now.on) return { ok: "Saved." };
    if (done) {
      const [{ open }] = await sql`select count(*)::int as open from project_tasks where milestone_id = ${milestoneId} and status not in ('completed','cancelled')`;
      if (open) return { error: `${open} linked work item${open > 1 ? "s are" : " is"} still open.` };
    }
    await sql`update project_milestones set completed_on = ${done ? sql`app.today()` : null}, verified_by = ${done ? me : null} where id = ${milestoneId}`;
    await log(sql, id, me, done ? "milestone.completed" : "milestone.reopened", `${done ? "verified" : "reopened"} milestone ${now.title}`);
  });
}

export async function setMilestoneDue(code: string, milestoneId: string, due: string): Promise<FormState> {
  if (!isUuid(milestoneId) || !isDate(due)) return { error: "Enter a valid date." };
  return onProject(code, async (sql, id, me) => {
    const [m] = await sql`update project_milestones set due_date = ${due} where id = ${milestoneId} and project_id = ${id} and kind = 'programme' returning title`;
    if (!m) return { error: "This milestone no longer exists." };
    await log(sql, id, me, "milestone.rescheduled", `set ${m.title} due ${day(due)}`);
  });
}

/** Adds or edits a programme milestone (weight) or a payment stage (amount). */
export async function saveMilestone(code: string, kind: "programme" | "payment", milestoneId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const title = text(f, "title"), due = text(f, "due"), cause = text(f, "cause"), fields: Record<string, string> = {};
  const isPay = kind === "payment", amount = isPay ? money(text(f, "amount")) : null, weight = Number(text(f, "weight")), phase = text(f, "phase");
  const long = tooLong(title, 160);
  if (long) fields.title = long;
  if (title.length < 2) fields.title = "Enter a name.";
  if (due && !isDate(due)) fields.due = "Enter a valid date.";
  if (isPay && (!amount || Number(amount) <= 0)) fields.amount = "Enter an amount above zero.";
  if (!isPay && (!Number.isInteger(weight) || weight < 1 || weight > 100)) fields.weight = "Enter a whole number from 1 to 100.";
  if (!isPay && phase && !oneOf(PHASES, phase)) fields.phase = "Choose a department.";
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, id, me) => {
    const [p] = await sql`select programme_locked_at is not null as locked from projects where id = ${id}`;
    if (!isPay && p.locked && !due) return { fields: { due: "The programme is locked, so this needs a date." } };
    if (!milestoneId) {
      const [m] = await sql`insert into project_milestones (id, project_id, kind, phase, title, sort, weight, due_date, amount_due, amount_received, created_by)
        values (${newId(f)}, ${id}, ${kind}, ${isPay ? null : orNull(phase)}, ${title}, (select coalesce(max(sort), -1) + 1 from project_milestones where project_id = ${id} and kind = ${kind} and change_id is null), ${isPay ? 0 : weight}, ${orNull(due)}, ${amount}, ${isPay ? 0 : null}, ${me})
        on conflict (id) do nothing returning id`;
      if (m) await log(sql, id, me, isPay ? "payment.stage_added" : "milestone.added", `added ${isPay ? "payment stage" : "milestone"} ${title}`);
      return { ok: "Added." };
    }
    if (!isUuid(milestoneId)) return { error: "This record no longer exists." };
    const [m] = await sql`select m.title, m.due_date as due, m.amount_due::text as amount, m.amount_received::text as received, m.change_id, ${version(sql, "m")} as version from project_milestones m where m.id = ${milestoneId} and m.project_id = ${id} and m.kind = ${kind} for update`;
    if (!m) return { error: "This record no longer exists." };
    if (m.version !== text(f, "version")) return stale(sql, milestoneId, me);
    if (isPay && Number(amount) < Number(m.received)) return { fields: { amount: `${rm(Number(m.received))} has already been received on this stage.` } };
    if (isPay && m.change_id && Number(amount) !== Number(m.amount)) return { fields: { amount: "This amount comes from the client's approval. Add a new change request instead." } };
    const moved = !isPay && (m.due ?? "") !== due;
    if (moved && p.locked) {
      if (!oneOf(CAUSES, cause)) return { fields: { cause: "Say why the date moved." } };
      await sql`select set_config('app.delay_cause', ${cause}, true), set_config('app.delay_note', ${text(f, "note").slice(0, 500)}, true)`;
    }
    await sql`update project_milestones set title = ${title}, due_date = ${orNull(due)}, ${isPay ? sql`amount_due = ${amount}` : sql`weight = ${weight}, phase = ${phase ? phase : sql`phase`}`} where id = ${milestoneId}`;
    await log(sql, id, me, moved ? "milestone.rescheduled" : "milestone.updated", moved && p.locked ? `moved ${title} from ${day(m.due)} to ${day(due)}: ${CAUSES[cause as keyof typeof CAUSES].toLowerCase()}` : moved ? `set ${title} due ${day(due)}` : `edited ${isPay ? "payment stage" : "milestone"} ${title}`);
    return { ok: "Saved." };
  }, { money: isPay, form: f });
}

export async function removeMilestone(code: string, milestoneId: string): Promise<FormState> {
  if (!isUuid(milestoneId)) return { error: "This record no longer exists." };
  const r = await onProject(code, async (sql, id, me) => {
    const [on] = await sql`select m.kind, p.status from project_milestones m join projects p on p.id = m.project_id where m.id = ${milestoneId} and m.project_id = ${id}`;
    if (on?.kind === "programme" && (on.status === "completed" || on.status === "cancelled")) return { error: `This project is ${on.status}. Reopen the project first.` };
    const [used] = await sql`select 1 from project_tasks where milestone_id = ${milestoneId} union all select 1 from payment_receipts where milestone_id = ${milestoneId} limit 1`;
    if (used) return { error: "It has receipts or linked work items, so it cannot be removed." };
    const [m] = await sql`delete from project_milestones where id = ${milestoneId} and project_id = ${id} returning title, kind`;
    if (!m) return { error: "This cannot be removed. It is part of a locked programme, already verified, or bills an approved change." };
    await log(sql, id, me, "milestone.removed", `removed ${m.kind === "payment" ? "payment stage" : "milestone"} ${m.title}`);
  }, { money: true });
  return r;
}

export async function lockProgramme(code: string): Promise<FormState> {
  return onProject(code, async (sql, id, me) => {
    const [n] = await sql`select count(*)::int as all, (count(*) filter (where due_date is null))::int as undated from project_milestones where project_id = ${id} and kind = 'programme'`;
    if (!n.all || n.undated) return { error: "Set every milestone date first." };
    const [p] = await sql`update projects set programme_locked_at = now(), programme_locked_by = ${me} where id = ${id} and programme_locked_at is null returning id`;
    if (!p) return { error: "The programme is already locked." };
    await log(sql, id, me, "programme.locked", "locked the programme dates");
  });
}

export async function recordPayment(code: string, milestoneId: string, _: FormState, f: FormData): Promise<FormState> {
  const amount = money(text(f, "amount")), on = text(f, "on"), method = text(f, "method"), fields: Record<string, string> = {};
  if (!amount || Number(amount) <= 0) fields.amount = "Enter an amount above zero.";
  if (!isDate(on)) fields.on = "Enter the date the money arrived.";
  if (!oneOf(METHODS, method)) fields.method = "Choose how it was paid.";
  if (!isUuid(milestoneId)) return { error: "This payment stage no longer exists." };
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, id, me): Promise<FormState> => {
    const receipt = newId(f);
    const [m] = await sql`select title, (amount_due - amount_received)::text as balance, ${amount}::numeric > amount_due - amount_received as over, ${on}::date > app.today() as future,
      exists (select from payment_receipts where id = ${receipt}) as sent from project_milestones where id = ${milestoneId} and project_id = ${id} and kind = 'payment' for update`;
    if (!m) return { error: "This payment stage no longer exists." };
    if (m.sent) return { ok: "Payment recorded." }; // sent twice after a lost connection
    if (m.future) return { fields: { on: "This date is in the future." } };
    if (m.over) return { fields: { amount: `Only ${rm(Number(m.balance))} is outstanding on this stage.` } };
    await sql`insert into payment_receipts (id, project_id, milestone_id, amount, received_on, method, reference, recorded_by) values (${receipt}, ${id}, ${milestoneId}, ${amount}, ${on}, ${method}, ${orNull(text(f, "reference").slice(0, 80))}, ${me})`;
    await log(sql, id, me, "payment.received", `recorded a client payment: ${rm(Number(amount))} for ${m.title}`);
    return { ok: "Payment recorded." };
  }, { money: true, form: f });
}

export async function voidReceipt(code: string, receiptId: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason");
  if (reason.length < 3) return { fields: { reason: "Say why, for example wrong project." } };
  if (reason.length > 300) return { fields: { reason: tooLong(reason, 300)! } };
  if (!isUuid(receiptId)) return { error: "This receipt no longer exists." };
  return onProject(code, async (sql, id, me) => {
    const [r] = await sql`update payment_receipts set voided_at = now(), voided_by = ${me}, void_reason = ${reason} where id = ${receiptId} and project_id = ${id} and voided_at is null returning amount::text as amount`;
    if (!r) return { error: "This receipt is already void." };
    await log(sql, id, me, "payment.voided", `voided a payment of ${rm(Number(r.amount))}: ${reason}`);
    return { ok: "Receipt voided." };
  }, { money: true, form: f });
}

/** Takes back an approved, billed client change: its unpaid payment stage goes, the change becomes rejected, and the reason stays with it. */
export async function reverseChange(code: string, taskId: string, reason: string): Promise<FormState> {
  const why = String(reason ?? "").replaceAll("\0", "").trim();
  if (why.length < 3) return { fields: { reason: "Say why, for example the client withdrew it." } };
  if (why.length > 300) return { fields: { reason: tooLong(why, 300)! } };
  if (!isUuid(taskId)) return { error: "This item no longer exists." };
  return onProject(code, async (sql, id, me) => {
    const [t] = await sql`select title from project_tasks where id = ${taskId} and project_id = ${id}`;
    if (!t) return { error: "This item no longer exists." };
    const [r] = await sql`select app.reverse_change(${id}, ${taskId}, ${why})::text as amount`;
    await log(sql, id, me, "change.reversed", `reversed the client change ${t.title}, ${rm(Number(r.amount))}: ${why}`);
    return { ok: "Change reversed." };
  }, { money: true });
}

export async function markRead(id: string | null) {
  const user = await auth.requireUser(), demo = await auth.isDemoWorkspace();
  await asUser(user.id, async (sql) => id && /^\d+$/.test(id)
    ? sql`update notifications set read_at = now() where id = ${id} and read_at is null`
    : sql`update notifications set read_at = now() where read_at is null and coalesce((select p.is_demo from projects p where p.id = notifications.project_id), false) = ${demo}`);
  revalidatePath("/", "layout");
}

export async function addPerson(_: FormState, f: FormData): Promise<FormState> {
  const user = await auth.requireUser();
  const name = text(f, "name"), email = text(f, "email").toLowerCase(), role = text(f, "role"), department = text(f, "department");
  const fields: Record<string, string> = {};
  if (name.length < 2) fields.name = "Enter the person's name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fields.email = "Enter a valid email.";
  if (Object.keys(fields).length) return { fields };
  const password = randomBytes(9).toString("base64url");
  try {
    const [e] = await asUser(user.id, (sql) => sql`insert into employees (full_name, email, role_code, department_id) values (${name}, ${email}, ${role}, ${orNull(department)}) returning id`);
    await auth.setInitialPassword(user.id, e.id, password);
  } catch (e) {
    return (e as { code?: string }).code === "23505" ? { fields: { email: "This email already has an account." } } : (e as { code?: string }).code === "42501" ? { fields: { role: "Only an admin can add another admin." } } : explain(e);
  }
  revalidatePath("/settings");
  return { ok: `Account created. One-time password for ${email}: ${password}` };
}

export async function setPersonActive(id: string, active: boolean): Promise<FormState> {
  const user = await auth.requireUser();
  if (id === user.id) return { error: "You cannot deactivate your own account." };
  try {
    const rows = await asUser(user.id, (sql) => sql`update employees set is_active = ${active} where id = ${id} returning id`);
    if (!rows.length) return { error: "You do not have permission to do this." };
  } catch (e) {
    if ((e as { code?: string }).code === "42501") return { error: "Only an admin can change an admin account." };
    if ((e as { code?: string }).code === "23514") return { error: "Keep at least one active admin." };
    return explain(e);
  }
  revalidatePath("/settings");
  return { ok: active ? "Account reactivated." : "Account deactivated." };
}

export async function resetPassword(id: string): Promise<FormState> {
  const user = await auth.requireUser();
  if (!user.isAdmin) return { error: "You do not have permission to do this." };
  if (id === user.id) return { error: "Change your own password in the Password section." };
  try {
    const [p] = await asUser(user.id, (sql) => sql`select full_name as name, role_code as role, is_active as active from employees where id = ${id} and not is_demo`);
    if (!p) return { error: "This account no longer exists." };
    if (!p.active) return { error: "Reactivate the account first." };
    // Management can manage the team, but must not be able to take over an admin account.
    if (p.role === "admin" && user.role !== "admin") return { error: "Only an admin can reset an admin's password." };
    const password = randomBytes(9).toString("base64url");
    await auth.setInitialPassword(user.id, id, password);
    return { ok: `New one-time password for ${p.name}: ${password}. Share it privately; it is shown once.` };
  } catch (e) { return explain(e); }
}

export async function saveProfile(_: FormState, f: FormData): Promise<FormState> {
  const name = text(f, "name"), phone = text(f, "phone"), pic = text(f, "pic"), fields: Record<string, string> = {};
  if (name.length < 2 || name.length > 120) fields.name = "Enter your name, up to 120 characters.";
  if (phone && !/^[+\d][\d\s-]{6,24}$/.test(phone)) fields.phone = "Enter a phone number such as 012-345 6789.";
  if (pic && !/^b(0[1-9]|1[0-6])$/.test(pic)) return { error: "Choose a picture from the list." };
  if (Object.keys(fields).length) return { fields };
  try { const user = await auth.requireUser(); await asUser(user.id, (sql) => sql`select app.save_my_profile(${name}, ${orNull(phone)}, ${orNull(pic)})`); } catch (e) { return explain(e); }
  revalidatePath("/", "layout");
  return { ok: "Profile saved." };
}

export async function saveCompany(_: FormState, f: FormData): Promise<FormState> {
  const v = Object.fromEntries(["name", "product", "legalName", "registrationNo", "phone", "email", "address", "prefix"].map((k) => [k, text(f, k)])), fields: Record<string, string> = {};
  if (v.name.length < 2) fields.name = "Enter the company name.";
  if (v.product.length < 2) fields.product = "Enter a name for the system.";
  for (const [k, max] of [["name", 60], ["product", 60], ["legalName", 160], ["registrationNo", 60], ["phone", 60], ["email", 160], ["address", 400]] as const) { const m = tooLong(v[k], max); if (m) fields[k] = m; }
  if (!/^[A-Z]{2,8}$/.test(v.prefix) || v.prefix === "DEMO") fields.prefix = "Use 2 to 8 capital letters. DEMO is reserved.";
  if (Object.keys(fields).length) return { fields };
  try {
    const user = await auth.requireUser();
    const r = await asUser(user.id, async (sql): Promise<FormState> => {
      const [c] = await sql`select ${version(sql, "c")} as version from company_profile c for update`;
      if (!c) return { error: "You do not have permission to do this." }; // locking needs the edit right
      if (c.version !== text(f, "version")) return stale(sql, "true", user.id);
      await sql`update company_profile set display_name = ${v.name}, product_name = ${v.product}, legal_name = ${orNull(v.legalName)}, registration_no = ${orNull(v.registrationNo)}, phone = ${orNull(v.phone)}, email = ${orNull(v.email)}, address = ${orNull(v.address)}, project_prefix = ${v.prefix}, updated_by = ${user.id}`;
      return null;
    });
    if (r) return r;
  } catch (e) { return explain(e); }
  revalidatePath("/", "layout");
  return { ok: "Company details saved." };
}

export async function updatePerson(id: string, _: FormState, f: FormData): Promise<FormState> {
  const name = text(f, "name"), title = text(f, "title"), role = text(f, "role"), department = text(f, "department"), capacity = Number(text(f, "capacity") || 5), fields: Record<string, string> = {};
  if (name.length < 2 || name.length > 120) fields.name = "Enter the person's name, up to 120 characters.";
  if (title.length > 80) fields.title = "Use 80 characters or fewer.";
  if (department && !isUuid(department)) fields.department = "Choose a department.";
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 50) fields.capacity = "Enter a whole number from 1 to 50.";
  if (Object.keys(fields).length) return { fields };
  try {
    const user = await auth.requireUser();
    const r = await asUser(user.id, async (sql): Promise<FormState> => {
      const [p] = await sql`select e.role_code as role, ${version(sql, "e")} as version from employees e where e.id = ${id} and not e.is_demo for update`;
      if (!p) return { error: "You do not have permission to do this." };
      if (p.version !== text(f, "version")) return stale(sql, id, user.id);
      if (id === user.id && role !== p.role) return { fields: { role: "Ask another admin to change your own role." } };
      await sql`update employees set full_name = ${name}, job_title = ${orNull(title)}, role_code = ${role}, department_id = ${orNull(department)}, design_capacity = ${capacity} where id = ${id}`;
      return null;
    });
    if (r) return r;
  } catch (e) { return (e as { code?: string }).code === "42501" ? { error: "Only an admin can change an admin account." } : explain(e); }
  revalidatePath("/", "layout");
  return { ok: "Account updated." };
}
