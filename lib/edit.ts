import "server-only";
import { revalidatePath } from "next/cache";
import type { FormState } from "./actions";
import * as auth from "./auth";
import { asUser, type Tx } from "./db";
import { when } from "./domain";

/** Shared by every server action that saves a form. Kept out of the "use server" files, where each export becomes a public endpoint. */
export const text = (f: FormData, k: string) => String(f.get(k) ?? "").replaceAll("\0", "").trim();
export const orNull = (s: string) => s || null;
export const isUuid = (s: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s) && s >= "2000" && s < "2100";
export const newId = (f: FormData) => { const id = text(f, "id"); if (!isUuid(id)) throw new Error("Form id is missing"); return id; };
export const NOTES = 5000, SHORT = 200;
export const tooLong = (s: string, max: number) => (s.length > max ? `Use ${max.toLocaleString("en-MY")} characters or fewer. This has ${s.length.toLocaleString("en-MY")}.` : undefined);

/** Inside a form a signed-out person must keep their text, so this reports the problem instead of leaving the page. */
export class SignedOut extends Error {}
/** A problem already worded for the person at the screen. */
export class Refused extends Error {}

/** The person saving and the workspace they save into. Pass the form: when it carries a `workspace` field ("live" or "demo", see
 *  getFormOptions), a save from a tab that was opened in the other workspace is refused. */
export async function editor(f?: FormData, need: "edit" | "buy" | "sell" = "edit") {
  const user = await auth.currentUser();
  if (!user || user.mustChange) throw new SignedOut();
  if (need === "buy" ? !user.canBuy : need === "sell" ? !user.canSell : !user.canEdit) throw new Refused(need === "buy" ? "Your account cannot change budgets or orders." : need === "sell" ? "Your account cannot prepare quotations." : "Your account is read-only.");
  const demo = await auth.isDemoWorkspace(), from = f ? text(f, "workspace") : "";
  if (from && (from === "demo") !== demo) {
    const [here, now] = demo ? ["live data", "demo data"] : ["demo data", "live data"];
    throw new Refused(`This form was opened in ${here}, but another tab has switched to ${now}. Nothing was saved, and your text is still here. Switch the other tab back to ${here}, then save again.`);
  }
  return { user, demo };
}

export function explain(e: unknown): FormState {
  if (e instanceof SignedOut) return { signIn: true, error: "You have been signed out. Nothing was saved yet, and your text is still here." };
  if (e instanceof Refused) return { error: e.message };
  const { code, constraint_name: rule, message } = e as { code?: string; constraint_name?: string; message?: string };
  if (code === "LP001") return { error: "The programme is locked. Use Move date and give the reason." };
  if (code === "42501") return { error: "You do not have permission to do this." };
  // Without a constraint name the sentence comes from one of our own database rules, written for people.
  if (code === "23514" && !rule && message) return { error: `${message}.` };
  if (code === "23514" && rule?.endsWith("_length")) return { error: "One of the texts is too long. Shorten it and save again." };
  if (code === "23514" || code === "23503" || code === "22P02") return { error: "Some values do not fit together. Check the dates and selections." };
  if (code === "22003") return { error: "One of the amounts is too large." };
  if (code === "23505") return { error: "That record already exists." };
  console.error(e);
  return { error: "Could not save. Check the connection and try again." };
}
export const log = (sql: Tx, projectId: string, actor: string, action: string, summary: string) =>
  sql`insert into activity_log (module, project_id, actor_id, action, summary) values ('core.projects', ${projectId}, ${actor}, ${action}, ${summary})`;

/** Refuses a save made from an out-of-date form, and says who changed the record. */
export async function stale(sql: Tx, id: string, me: string): Promise<FormState> {
  const [a] = await sql`select actor_id, e.full_name as name, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at from audit_log a left join employees e on e.id = a.actor_id where a.record_id = ${id} order by a.id desc limit 1`;
  return { stale: true, error: `${!a ? "Someone" : a.actor_id === me ? "You" : a.name} already changed this${a ? ` on ${when(a.at)}` : ""}. Your save was not applied. Copy anything you need, then load the latest version.` };
}

/** Shared wrapper for the edits made on the project page. Work needs an open project. Money does not: clients still pay after handover. */
export async function onProject(code: string, run: (sql: Tx, projectId: string, userId: string) => Promise<FormState | void>, o: { money?: boolean; form?: FormData } = {}): Promise<FormState> {
  try {
    const { user, demo } = await editor(o.form);
    const r = await asUser(user.id, async (sql) => {
      const [p] = await sql`select id, status from projects where project_code = ${code} and is_demo = ${demo} for no key update`;
      if (!p) return { error: "This project no longer exists." };
      if (!o.money && (p.status === "completed" || p.status === "cancelled")) return { error: `This project is ${p.status}. Reopen the project first.` };
      return run(sql, p.id, user.id);
    });
    if (r?.error || r?.fields) return r;
    revalidatePath("/", "layout");
    return r ?? { ok: "Saved." };
  } catch (e) { return explain(e); }
}

/** The client chosen in a form, or a new one from the name typed there. */
export async function clientOf(sql: Tx, f: FormData, me: string, demo: boolean) {
  const id = text(f, "client"); if (id !== "new") return id;
  const [c] = await sql`insert into clients (client_code, name, phone, created_by, is_demo) values (app.next_code('CL'), ${text(f, "clientName")}, ${orNull(text(f, "clientPhone"))}, ${me}, ${demo}) returning id`;
  return c.id as string;
}
export function clientProblems(f: FormData, fields: Record<string, string>) {
  const id = text(f, "client"), name = text(f, "clientName");
  if (id === "new" ? name.length < 2 : !isUuid(id)) fields[id === "new" ? "clientName" : "client"] = "Choose a client or enter a new one.";
  else if (id === "new") for (const [k, max] of [["clientName", 160], ["clientPhone", SHORT]] as const) { const m = tooLong(text(f, k), max); if (m) fields[k] = m; }
}
const PROGRAMME: [string, number][] = [["Design approval", 25], ["Procurement", 15], ["Site works", 30], ["Installation", 20], ["Handover", 10]];
const PAYMENTS: [string, number][] = [["40% deposit", 40], ["30% before installation", 30], ["25% substantial completion", 25], ["5% final balance", 5]];
export async function addProgramme(sql: Tx, projectId: string, target: string, me: string) {
  for (const [i, [title, weight]] of PROGRAMME.entries())
    await sql`insert into project_milestones (project_id, title, sort, weight, due_date, created_by) values (${projectId}, ${title}, ${i}, ${weight}, ${i === PROGRAMME.length - 1 ? target : null}, ${me})`;
}
/** The last stage takes the remainder so the four always add up to the contract value. */
export async function addPaymentPlan(sql: Tx, projectId: string, value: string, me: string, quoteId: string | null = null) {
  for (const [i, [title, pct]] of PAYMENTS.entries())
    await sql`insert into project_milestones (project_id, kind, title, sort, amount_due, amount_received, created_by, quote_id)
      values (${projectId}, 'payment', ${title}, ${i}, round(${value}::numeric * ${pct} / 100, 2) ${i < 3 ? sql`` : sql`+ ${value}::numeric - (select sum(round(${value}::numeric * x / 100, 2)) from unnest(array[40, 30, 25, 5]) x)`}, 0, ${me}, ${quoteId})`;
}
