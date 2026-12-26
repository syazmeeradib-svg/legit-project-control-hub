"use server";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as auth from "./auth";
import { asUser, type Tx } from "./db";
import { CATEGORIES, CAUSES, CHANGE_STATES, day, METHODS, PRIORITIES, REGIONS, rm, STAGES, STATUSES, when, WORK_CATEGORIES, WORK_STATUS } from "./domain";
import { passwordProblem } from "./password";
import { version } from "./queries";

export type FormState = { error?: string; fields?: Record<string, string>; ok?: string; stale?: boolean; signIn?: boolean } | null;

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const orNull = (s: string) => s || null;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const oneOf = <T extends object>(set: T, v: string): v is Extract<keyof T, string> => Object.hasOwn(set, v);
/** RM amounts stay as decimal strings all the way to numeric(14,2). */
const money = (s: string) => { const v = s.replace(/[,\s]/g, "").replace(/^RM/i, ""); return /^\d{1,12}(\.\d{1,2})?$/.test(v) ? v : null; };

/** Inside a form a signed-out person must keep their text, so this reports the problem instead of leaving the page. */
class SignedOut extends Error {}
async function editor() {
  const user = await auth.currentUser();
  if (!user || user.mustChange) throw new SignedOut();
  if (!user.canEdit) throw new Error("Your account is read-only.");
  return { user, demo: await auth.isDemoWorkspace() };
}
function explain(e: unknown): FormState {
  if (e instanceof SignedOut) return { signIn: true, error: "You have been signed out. Nothing was saved yet, and your text is still here." };
  const code = (e as { code?: string }).code;
  if (code === "LP001") return { error: "The programme is locked. Use Move date and give the reason." };
  if (code === "42501") return { error: "You do not have permission to do this." };
  if (code === "23514" || code === "23503" || code === "22P02") return { error: "Some values do not fit together. Check the dates and selections." };
  if (code === "23505") return { error: "That record already exists." };
  if (e instanceof Error && e.message === "Your account is read-only.") return { error: e.message };
  console.error(e);
  return { error: "Could not save. Check the connection and try again." };
}
const log = (sql: Tx, projectId: string, actor: string, action: string, summary: string) =>
  sql`insert into activity_log (module, project_id, actor_id, action, summary) values ('core.projects', ${projectId}, ${actor}, ${action}, ${summary})`;

/** Refuses a save made from an out-of-date form, and says who changed the record. */
async function stale(sql: Tx, id: string, me: string): Promise<FormState> {
  const [a] = await sql`select actor_id, e.full_name as name, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at from audit_log a left join employees e on e.id = a.actor_id where a.record_id = ${id} order by a.id desc limit 1`;
  return { stale: true, error: `${!a ? "Someone" : a.actor_id === me ? "You" : a.name} already changed this${a ? ` on ${when(a.at)}` : ""}. Your save was not applied. Copy anything you need, then load the latest version.` };
}
const newId = (f: FormData) => { const id = text(f, "id"); if (!isUuid(id)) throw new Error("Form id is missing"); return id; };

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
  if ("error" in r) return { fields: { current: r.error! } };
  if (user.mustChange) redirect("/");
  revalidatePath("/", "layout");
  return { ok: "Password changed. Other devices have been signed out." };
}

function readProject(f: FormData) {
  const fields: Record<string, string> = {};
  const v = {
    name: text(f, "name"), location: text(f, "location"), region: text(f, "region"), category: text(f, "category"), type: text(f, "propertyType"),
    status: text(f, "status") || "active", stage: text(f, "stage") || "planning", manager: text(f, "manager"),
    start: text(f, "start"), target: text(f, "target"), value: text(f, "value"), scope: text(f, "scope"),
    drawings: text(f, "drawings"), cause: text(f, "cause"), holdNote: text(f, "holdNote"),
  };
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
  if (v.drawings && !/^https:\/\/\S+$/i.test(v.drawings)) fields.drawings = "Paste the full link, starting with https://";
  if (v.status === "on_hold" && !oneOf(CAUSES, v.cause)) fields.cause = "Say what the project is waiting for.";
  if (v.manager && !isUuid(v.manager)) fields.manager = "Choose a project manager.";
  return { v, value, fields };
}

const PROGRAMME: [string, number][] = [["Design approval", 25], ["Procurement", 15], ["Site works", 30], ["Installation", 20], ["Handover", 10]];
const PAYMENTS: [string, number][] = [["40% deposit", 40], ["30% before installation", 30], ["25% substantial completion", 25], ["5% final balance", 5]];

export async function createProject(_: FormState, f: FormData): Promise<FormState> {
  const { v, value, fields } = readProject(f);
  const clientId = text(f, "client"), clientName = text(f, "clientName");
  if (clientId === "new" ? clientName.length < 2 : !isUuid(clientId)) fields[clientId === "new" ? "clientName" : "client"] = "Choose a client or enter a new one.";
  if (Object.keys(fields).length) return { error: "Check the highlighted fields.", fields };
  let code: string;
  try {
    const { user, demo } = await editor();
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
      const [p] = await sql`insert into projects (id, drawings_url, project_code, client_id, name, site_location, region, category, property_type, status, stage, project_manager_id, kickoff_date, target_date, contract_value, scope_summary, created_by, is_demo)
        values (${id}, ${orNull(v.drawings)}, ${demo ? sql`app.next_code('DEMO')` : sql`app.next_project_code()`}, ${client}, ${v.name}, ${v.location}, ${v.region}, ${v.category}, ${orNull(v.type)}, 'active', ${v.stage}, ${orNull(v.manager)}, ${orNull(v.start)}, ${v.target}, ${value}, ${orNull(v.scope)}, ${user.id}, ${demo})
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
    const { user, demo } = await editor();
    const r = await asUser(user.id, async (sql): Promise<FormState> => {
      const [p] = await sql`select id, status, stage, ${version(sql, "projects")} as version from projects where project_code = ${code} and is_demo = ${demo} for update`;
      if (!p) return { error: "This project no longer exists." };
      if (p.version !== text(f, "version")) return stale(sql, p.id, user.id);
      if (v.status === "completed" && p.status !== "completed") {
        const [{ open }] = await sql`select (select count(*) from project_milestones where project_id = ${p.id} and kind = 'programme' and completed_on is null)
          + (select count(*) from project_tasks where project_id = ${p.id} and status not in ('completed','cancelled')) as open`;
        if (Number(open) > 0) return { error: `${open} milestones or work items are still open. Close them before completing the project.`, fields: { status: "Still has open items." } };
      }
      await sql`update projects set name = ${v.name}, site_location = ${v.location}, region = ${v.region}, category = ${v.category}, property_type = ${orNull(v.type)}, status = ${v.status}, stage = ${v.stage},
        project_manager_id = ${orNull(v.manager)}, kickoff_date = ${orNull(v.start)}, target_date = ${v.target}, contract_value = ${value}, scope_summary = ${orNull(v.scope)}, drawings_url = ${orNull(v.drawings)},
        hold_cause = ${v.status === "on_hold" ? v.cause : null}, hold_note = ${v.status === "on_hold" ? orNull(v.holdNote) : null},
        completed_on = ${v.status === "completed" ? sql`coalesce(completed_on, app.today())` : null} where id = ${p.id}`;
      const moved = p.stage !== v.stage && oneOf(STAGES, v.stage), changed = p.status !== v.status && oneOf(STATUSES, v.status);
      await log(sql, p.id, user.id, "project.updated", changed ? `changed status to ${STATUSES[v.status as keyof typeof STATUSES]}` : moved ? `moved the project to ${STAGES[v.stage as keyof typeof STAGES]}` : "updated project details");
      return null;
    });
    if (r) return r;
  } catch (e) { return explain(e); }
  revalidatePath("/", "layout");
  redirect(`/projects/${code}`);
}

/** Shared wrapper for the small edits made on the project page. */
async function onProject(code: string, run: (sql: Tx, projectId: string, userId: string) => Promise<FormState | void>): Promise<FormState> {
  try {
    const { user, demo } = await editor();
    const r = await asUser(user.id, async (sql) => {
      const [p] = await sql`select id from projects where project_code = ${code} and is_demo = ${demo}`;
      if (!p) return { error: "This project no longer exists." };
      return run(sql, p.id, user.id);
    });
    if (r?.error || r?.fields) return r;
    revalidatePath("/", "layout");
    return r ?? { ok: "Saved." };
  } catch (e) { return explain(e); }
}

function readWork(f: FormData) {
  const fields: Record<string, string> = {};
  const v = {
    title: text(f, "title"), category: text(f, "category"), due: text(f, "due"), priority: text(f, "priority"), assignee: text(f, "assignee"), milestone: text(f, "milestone"),
    notes: text(f, "notes"), waiting: text(f, "waiting"), outside: text(f, "outside"),
    state: text(f, "changeState"), approvedBy: text(f, "approvedBy"), approvedOn: text(f, "approvedOn"), evidence: text(f, "evidence"),
  };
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
    const [t] = await sql`select t.status, t.change_state, t.change_amount::text as amount, ${version(sql, "t")} as version, exists (select from project_milestones m where m.change_id = t.id) as billed
      from project_tasks t where t.id = ${taskId} and t.project_id = ${id} for update of t`;
    if (!t) return { error: "This item no longer exists." };
    if (t.version !== text(f, "version")) return stale(sql, taskId, me);
    if (t.billed && (row.change_state !== "approved" || Number(row.change_amount) !== Number(t.amount)))
      return { fields: { changeAmount: `This approval already made a payment stage of ${rm(Number(t.amount))}. Add a new change request for the difference.` } };
    const dropped = row.change_state === "rejected" && t.change_state !== "rejected", revived = t.change_state === "rejected" && row.change_state !== "rejected";
    await sql`update project_tasks set ${sql({ ...row, ...(dropped ? { status: "cancelled", completed_at: null } : revived ? { status: "not_started" } : {}) })} where id = ${taskId}`;
    await log(sql, id, me, "task.updated", `edited ${v.title}`);
    await billChange(sql, id, taskId, me, row);
    return { ok: "Saved." };
  });
}

export async function setWorkStatus(code: string, taskId: string, status: string, cause?: string, note?: string): Promise<FormState> {
  if (!oneOf(WORK_STATUS, status) || !isUuid(taskId)) return { error: "Choose a status." };
  const blocked = status === "on_hold";
  if (blocked && !oneOf(CAUSES, cause ?? "")) return { fields: { cause: "Say what it is waiting for." } };
  return onProject(code, async (sql, id, me) => {
    const line = (note ?? "").trim().slice(0, 500);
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
    if (done) {
      const [{ open }] = await sql`select count(*)::int as open from project_tasks where milestone_id = ${milestoneId} and status not in ('completed','cancelled')`;
      if (open) return { error: `${open} linked work item${open > 1 ? "s are" : " is"} still open.` };
    }
    const [m] = await sql`update project_milestones set completed_on = ${done ? sql`app.today()` : null}, verified_by = ${done ? me : null}
      where id = ${milestoneId} and project_id = ${id} and kind = 'programme' returning title`;
    if (!m) return { error: "This milestone no longer exists." };
    await log(sql, id, me, done ? "milestone.completed" : "milestone.reopened", `${done ? "verified" : "reopened"} milestone ${m.title}`);
  });
}

export async function setMilestoneDue(code: string, milestoneId: string, due: string): Promise<FormState> {
  if (!isUuid(milestoneId) || !isDate(due)) return { error: "Enter a valid date." };
  return onProject(code, async (sql, id, me) => {
    const [m] = await sql`update project_milestones set due_date = ${due} where id = ${milestoneId} and project_id = ${id} returning title`;
    if (!m) return { error: "This milestone no longer exists." };
    await log(sql, id, me, "milestone.rescheduled", `set ${m.title} due ${due}`);
  });
}

/** Adds or edits a programme milestone (weight) or a payment stage (amount). */
export async function saveMilestone(code: string, kind: "programme" | "payment", milestoneId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const title = text(f, "title"), due = text(f, "due"), cause = text(f, "cause"), fields: Record<string, string> = {};
  const isPay = kind === "payment", amount = isPay ? money(text(f, "amount")) : null, weight = Number(text(f, "weight"));
  if (title.length < 2) fields.title = "Enter a name.";
  if (due && !isDate(due)) fields.due = "Enter a valid date.";
  if (isPay && (!amount || Number(amount) <= 0)) fields.amount = "Enter an amount above zero.";
  if (!isPay && (!Number.isInteger(weight) || weight < 1 || weight > 100)) fields.weight = "Enter a whole number from 1 to 100.";
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, id, me) => {
    const [p] = await sql`select programme_locked_at is not null as locked from projects where id = ${id}`;
    if (!isPay && p.locked && !due) return { fields: { due: "The programme is locked, so this needs a date." } };
    if (!milestoneId) {
      const [m] = await sql`insert into project_milestones (id, project_id, kind, title, sort, weight, due_date, amount_due, amount_received, created_by)
        values (${newId(f)}, ${id}, ${kind}, ${title}, (select coalesce(max(sort), -1) + 1 from project_milestones where project_id = ${id} and kind = ${kind} and change_id is null), ${isPay ? 0 : weight}, ${orNull(due)}, ${amount}, ${isPay ? 0 : null}, ${me})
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
    await sql`update project_milestones set title = ${title}, due_date = ${orNull(due)}, ${isPay ? sql`amount_due = ${amount}` : sql`weight = ${weight}`} where id = ${milestoneId}`;
    await log(sql, id, me, moved ? "milestone.rescheduled" : "milestone.updated", moved && p.locked ? `moved ${title} from ${day(m.due)} to ${day(due)}: ${CAUSES[cause as keyof typeof CAUSES].toLowerCase()}` : moved ? `set ${title} due ${day(due)}` : `edited ${isPay ? "payment stage" : "milestone"} ${title}`);
    return { ok: "Saved." };
  });
}

export async function removeMilestone(code: string, milestoneId: string): Promise<FormState> {
  if (!isUuid(milestoneId)) return { error: "This record no longer exists." };
  const r = await onProject(code, async (sql, id, me) => {
    const [used] = await sql`select 1 from project_tasks where milestone_id = ${milestoneId} union all select 1 from payment_receipts where milestone_id = ${milestoneId} limit 1`;
    if (used) return { error: "It has receipts or linked work items, so it cannot be removed." };
    const [m] = await sql`delete from project_milestones where id = ${milestoneId} and project_id = ${id} returning title, kind`;
    if (!m) return { error: "This cannot be removed. It is part of a locked programme, already verified, or bills an approved change." };
    await log(sql, id, me, "milestone.removed", `removed ${m.kind === "payment" ? "payment stage" : "milestone"} ${m.title}`);
  });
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
  });
}

export async function voidReceipt(code: string, receiptId: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason");
  if (reason.length < 3) return { fields: { reason: "Say why, for example wrong project." } };
  if (!isUuid(receiptId)) return { error: "This receipt no longer exists." };
  return onProject(code, async (sql, id, me) => {
    const [r] = await sql`update payment_receipts set voided_at = now(), voided_by = ${me}, void_reason = ${reason} where id = ${receiptId} and project_id = ${id} and voided_at is null returning amount::text as amount`;
    if (!r) return { error: "This receipt is already void." };
    await log(sql, id, me, "payment.voided", `voided a payment of ${rm(Number(r.amount))}: ${reason}`);
    return { ok: "Receipt voided." };
  });
}

export async function markRead(id: string | null) {
  const user = await auth.requireUser();
  await asUser(user.id, async (sql) => id && /^\d+$/.test(id)
    ? sql`update notifications set read_at = now() where id = ${id} and read_at is null`
    : sql`update notifications set read_at = now() where read_at is null`);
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
