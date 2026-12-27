"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "./actions";
import { asUser, type Tx } from "./db";
import { CATEGORIES, isDate, money, REGIONS } from "./domain";
import * as edit from "./edit";
import { isUuid, log, newId, orNull } from "./edit";
import { version } from "./queries";
import { LOST, MAX_LINES, QUOTE_STATES, type QuoteStatus } from "./sales";

/** Who may do which step is decided in the database (0015_sales.sql). This file reads the forms and words the answers. */
const text = (f: FormData, k: string, max = 300) => edit.text(f, k).slice(0, max), has = (o: object, k: string) => Object.hasOwn(o, k), CHECK = "Check the highlighted fields.";
async function run(f: FormData | null, need: "sell" | "edit", work: (sql: Tx, me: string, demo: boolean) => Promise<FormState | void>): Promise<FormState> {
  try {
    const { user, demo } = await edit.editor(f ?? undefined, need), r = await asUser(user.id, (sql) => work(sql, user.id, demo));
    if (r?.error || r?.fields) return r;
    revalidatePath("/", "layout");
    return r ?? { ok: "Saved." };
  } catch (e) { return edit.explain(e); }
}
const projectOf = async (sql: Tx, code: string, demo: boolean) => { const [p] = await sql`select id, name from projects where project_code = ${code} and is_demo = ${demo}`; if (!p) throw new edit.Refused("This project no longer exists."); return p as unknown as { id: string; name: string }; };
type Q = { id: string; projectId: string; code: string; no: string; status: QuoteStatus; name: string };
/** One step on one quotation. A step decides money, so it is refused when the page it was taken from is out of date. */
const onQuote = (f: FormData, id: string, need: "sell" | "edit", work: (sql: Tx, me: string, q: Q) => Promise<FormState | void>, fresh = true) => run(f, need, async (sql, me, demo) => {
  const [q] = isUuid(id) ? await sql`select q.id, q.project_id as "projectId", p.project_code as code, p.name, app.client_quote_no(p.project_code, q.revision) as no, q.status, ${version(sql, "q")} as version from client_quotes q join projects p on p.id = q.project_id where q.id = ${id} and q.is_demo = ${demo}` : [];
  if (!q) return { error: "This quotation no longer exists." };
  if (fresh && q.version !== edit.text(f, "version")) return { stale: true, error: `This quotation changed while you had it open. It is now: ${QUOTE_STATES[q.status as QuoteStatus][0].toLowerCase()}. Load the latest version, then go on.` };
  return work(sql, me, q as unknown as Q);
});

export async function createEnquiry(_: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, name = edit.text(f, "name"), location = edit.text(f, "location"), region = text(f, "region"), category = text(f, "category"), type = text(f, "propertyType", 200), sales = text(f, "sales"), scope = edit.text(f, "scope"), target = text(f, "target"), typed = text(f, "budget"), budget = typed ? money(typed) : null;
  edit.clientProblems(f, fields);
  if (name.length < 2 || name.length > 160) fields.name = name ? "Use 2 to 160 characters." : "Enter a project name.";
  if (location.length < 2 || location.length > 200) fields.location = location ? "Use 2 to 200 characters." : "Enter the site location.";
  if (!has(REGIONS, region)) fields.region = "Choose a region."; if (!has(CATEGORIES, category)) fields.category = "Choose a category.";
  if (sales && !isUuid(sales)) fields.sales = "Choose a person."; if (target && !isDate(target)) fields.target = "Enter a valid date.";
  if (typed && budget === null) fields.budget = "Enter an amount such as 85000 or 85,000.00.";
  const long = edit.tooLong(scope, edit.NOTES); if (long) fields.scope = long;
  if (Object.keys(fields).length) return { error: CHECK, fields };
  let code = "";
  const r = await run(f, "sell", async (sql, me, demo) => {
    const id = newId(f), [made] = await sql`select project_code from projects where id = ${id}`; if (made) { code = made.project_code; return; } // sent twice after a lost connection
    const client = await edit.clientOf(sql, f, me, demo);
    const [p] = await sql`insert into projects (id, project_code, client_id, name, site_location, region, category, property_type, status, stage, client_contact_id, target_date, client_budget, scope_summary, created_by, is_demo)
      values (${id}, ${demo ? sql`app.next_code('DEMO')` : sql`app.next_project_code()`}, ${client}, ${name}, ${location}, ${region}, ${category}, ${orNull(type)}, 'proposal', 'planning', ${orNull(sales)}, ${orNull(target)}, ${budget}, ${orNull(scope)}, ${me}, ${demo}) returning project_code`;
    code = p.project_code; await log(sql, id, me, "enquiry.created", `took a new enquiry: ${name}`);
  });
  if (r?.error || r?.fields) return r;
  redirect(`/sales/${code}`);
}
export async function loseEnquiry(code: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason"), note = text(f, "note"); if (!has(LOST, reason)) return { fields: { reason: "Choose the main reason." } };
  return run(f, "sell", async (sql, me, demo) => {
    const p = await projectOf(sql, code, demo); await sql`select app.lose_enquiry(${p.id}, ${reason}, ${orNull(note)})`;
    await log(sql, p.id, me, "enquiry.lost", `closed the enquiry ${p.name}: ${LOST[reason as keyof typeof LOST].toLowerCase()}`); return { ok: "Enquiry closed." };
  });
}
export async function reopenEnquiry(code: string): Promise<FormState> {
  return run(null, "sell", async (sql, me, demo) => { const p = await projectOf(sql, code, demo); await sql`select app.reopen_enquiry(${p.id})`; await log(sql, p.id, me, "enquiry.reopened", `opened the enquiry ${p.name} again`); return { ok: "Enquiry open again." }; });
}

type Line = { id: string; area: string; trade: string; description: string; qty: string | null; unit: string; rate: string | null; cost: string | null };
/** Saves the draft and its BOQ in one go: the lines travel as one JSON list, so 200 of them are still one statement. */
export async function saveClientQuote(code: string, quoteId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, until = text(f, "until"), discount = money(text(f, "discount") || "0"), rate = f.get("sstOn") === "on" ? text(f, "sstRate").replace(/%$/, "").trim() : "0", terms = edit.text(f, "terms"), exclusions = edit.text(f, "exclusions"), note = edit.text(f, "note");
  let raw: Record<string, unknown>[] = []; try { const v = JSON.parse(String(f.get("lines") ?? "[]")); if (Array.isArray(v)) raw = v.slice(0, MAX_LINES + 1); } catch { /* reported below as no lines */ }
  const s = (v: unknown, max: number) => String(v ?? "").replaceAll("\0", "").trim().slice(0, max), num = (v: unknown, digits: number) => { const n = money(s(v, 30)); return n !== null && n.split(".")[0].length <= digits ? n : null; };
  const lines = raw.map((x, i): Line => {
    const o = { id: s(x.id, 36), area: s(x.area, 80), trade: s(x.trade, 40), description: s(x.description, 500), qty: num(x.qty, 9), unit: s(x.unit, 20), rate: num(x.rate, 11), cost: s(x.cost, 30) ? num(x.cost, 11) : "" };
    if (!o.area) fields[`${i}.area`] = "Which room?"; if (o.trade.length < 2) fields[`${i}.trade`] = "Which trade?"; if (o.description.length < 2) fields[`${i}.description`] = "Describe it."; if (!o.qty || Number(o.qty) <= 0) fields[`${i}.qty`] = "Above zero."; if (!o.unit) fields[`${i}.unit`] = "Unit?"; if (o.rate === null) fields[`${i}.rate`] = "Amount?"; if (o.cost === null) fields[`${i}.cost`] = "Amount?";
    return o;
  });
  if (until && !isDate(until)) fields.until = "Enter a valid date.";
  if (discount === null) fields.discount = "Enter an amount."; if (!/^\d{1,2}(\.\d{1,2})?$/.test(rate) || Number(rate) > 50 || (f.get("sstOn") === "on" && Number(rate) <= 0)) fields.sstRate = "Enter the rate your accountant gives you, for example 8.";
  for (const [k, v, max] of [["terms", terms, 2000], ["exclusions", exclusions, 2000], ["note", note, 1000]] as const) { const m = edit.tooLong(v, max); if (m) fields[k] = m; }
  if (!lines.length || lines.length > MAX_LINES) fields.lines = lines.length ? `One quotation can hold ${MAX_LINES} lines. Group the small ones.` : "Add at least one line.";
  if (lines.some((l) => !isUuid(l.id)) || new Set(lines.map((l) => l.id)).size !== lines.length) fields.lines = "The list could not be read. Load the page again.";
  if (Object.keys(fields).length) return { error: CHECK, fields };
  const head = { valid_until: orNull(until), discount, sst_rate: rate, terms: orNull(terms), exclusions: orNull(exclusions), note: orNull(note) };
  const write = async (sql: Tx, id: string, projectId: string, me: string) => {
    const list = sql.json(lines.map((l, i) => ({ ...l, sort: i })) as never), [{ cost }] = await sql`select app.can_cost_quotes() as cost`;
    await sql`delete from client_quote_lines where quote_id = ${id} and not id = any(${lines.map((l) => l.id)}::uuid[])`;
    await sql`insert into client_quote_lines (id, quote_id, project_id, sort, area, trade, description, qty, unit, rate) select x.id, ${id}, ${projectId}, x.sort, x.area, x.trade, x.description, x.qty, x.unit, x.rate from jsonb_to_recordset(${list}) x(id uuid, sort smallint, area text, trade text, description text, qty numeric, unit text, rate numeric)
      on conflict (id) do update set sort = excluded.sort, area = excluded.area, trade = excluded.trade, description = excluded.description, qty = excluded.qty, unit = excluded.unit, rate = excluded.rate where client_quote_lines.quote_id = excluded.quote_id`;
    await sql`select app.tax_client_quote(${id})`;
    if (!cost) return; // the costs others typed stay as they are
    await sql`delete from client_quote_costs where quote_id = ${id} and line_id in (select x.id from jsonb_to_recordset(${list}) x(id uuid, cost text) where x.cost = '')`;
    await sql`insert into client_quote_costs (line_id, quote_id, project_id, unit_cost, updated_by) select x.id, ${id}, ${projectId}, x.cost::numeric, ${me} from jsonb_to_recordset(${list}) x(id uuid, cost text) where x.cost <> ''
      on conflict (line_id) do update set unit_cost = excluded.unit_cost, updated_by = excluded.updated_by where client_quote_costs.unit_cost <> excluded.unit_cost`;
  };
  const r = quoteId ? await onQuote(f, quoteId, "sell", async (sql, me, q) => {
    if (q.status !== "draft") return { error: "This quotation has moved on. Take it back or make a revision before changing it." };
    await sql`update client_quotes set ${sql(head)} where id = ${q.id}`; await write(sql, q.id, q.projectId, me); await log(sql, q.projectId, me, "quote.saved", `edited the quotation ${q.no}`);
  }) : await run(f, "sell", async (sql, me, demo) => {
    const p = await projectOf(sql, code, demo), id = newId(f), [sent] = await sql`select 1 from client_quotes where id = ${id}`; if (sent) return; // sent twice after a lost connection
    if ((await sql`select 1 from client_quotes where project_id = ${p.id} and status in ('draft', 'approval', 'approved')`).length) return { error: "Someone already started a quotation for this project. Open it from the project's sales page." };
    const [q] = await sql`insert into client_quotes ${sql({ id, project_id: p.id, is_demo: demo, prepared_by: me, ...head })} returning app.client_quote_no(${code}, revision) as no`;
    await write(sql, id, p.id, me); await log(sql, p.id, me, "quote.saved", `prepared the quotation ${q.no}`);
  });
  if (r?.error || r?.fields) return r;
  redirect(`/sales/${code}`);
}
/** Costs only, by whoever may see them, while the client has not answered. */
export async function saveQuoteCosts(id: string, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, costs: { id: string; cost: string }[] = [];
  for (const k of f.keys()) if (k.startsWith("cost:") && isUuid(k.slice(5))) { const t = text(f, k, 30), n = t ? money(t) : ""; if (n === null) fields[k] = "Amount?"; else costs.push({ id: k.slice(5), cost: n }); }
  if (Object.keys(fields).length) return { error: CHECK, fields };
  return onQuote(f, id, "edit", async (sql, me, q) => {
    const list = sql.json(costs as never);
    await sql`delete from client_quote_costs where quote_id = ${id} and line_id in (select x.id from jsonb_to_recordset(${list}) x(id uuid, cost text) where x.cost = '')`;
    await sql`insert into client_quote_costs (line_id, quote_id, project_id, unit_cost, updated_by) select x.id, ${id}, ${q.projectId}, x.cost::numeric, ${me} from jsonb_to_recordset(${list}) x(id uuid, cost text) where x.cost <> ''
      on conflict (line_id) do update set unit_cost = excluded.unit_cost, updated_by = excluded.updated_by where client_quote_costs.unit_cost <> excluded.unit_cost`;
    await log(sql, q.projectId, me, "quote.costs", `updated the costs behind ${q.no}`); return { ok: "Costs saved." };
  }, false);
}

export async function submitQuote(id: string, _: FormState, f: FormData): Promise<FormState> {
  return onQuote(f, id, "sell", async (sql, me, q) => { await sql`select app.submit_client_quote(${id})`; await log(sql, q.projectId, me, "quote.submitted", `sent the quotation ${q.no} for approval`); return { ok: "Sent to the Boss." }; });
}
export async function decideQuote(id: string, yes: boolean, _: FormState, f: FormData): Promise<FormState> {
  const note = text(f, "note"); if (!yes && note.length < 3) return { fields: { note: "Say what has to change." } };
  return onQuote(f, id, "edit", async (sql, me, q) => { await sql`select app.decide_client_quote(${id}, ${yes}, ${orNull(note)})`; await log(sql, q.projectId, me, "quote.decided", `${yes ? "approved" : "sent back"} the quotation ${q.no}`); return { ok: yes ? "Approved. Sales can send it now." : "Sent back." }; });
}
export async function withdrawQuote(id: string, cancel: boolean, _: FormState, f: FormData): Promise<FormState> {
  const note = text(f, "note"); if (note.length < 3) return { fields: { note: "Say why." } };
  return onQuote(f, id, "sell", async (sql, me, q) => { await sql`select app.withdraw_client_quote(${id}, ${cancel}, ${note})`; await log(sql, q.projectId, me, "quote.withdrawn", `${cancel ? "withdrew" : "took back"} the quotation ${q.no}`); return { ok: cancel ? "Quotation withdrawn." : "It is a draft again." }; });
}
export async function sendQuote(id: string, _: FormState, f: FormData): Promise<FormState> {
  const on = text(f, "on"); if (!isDate(on)) return { fields: { on: "Enter a valid date." } };
  return onQuote(f, id, "sell", async (sql, me, q) => { await sql`select app.send_client_quote(${id}, ${on})`; await log(sql, q.projectId, me, "quote.sent", `sent the quotation ${q.no} to the client`); return { ok: "Recorded as sent. The price now waits for the client." }; });
}
export async function reviseQuote(id: string, _: FormState, f: FormData): Promise<FormState> {
  let code = "";
  const r = await onQuote(f, id, "sell", async (sql, me, q) => { code = q.code; await sql`select app.revise_client_quote(${id}, ${newId(f)})`; await log(sql, q.projectId, me, "quote.revised", `started a revision of ${q.no}`); });
  if (r?.error || r?.fields) return r;
  redirect(`/sales/${code}/quotation`);
}
export async function answerQuote(id: string, yes: boolean, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, on = text(f, "on"), by = text(f, "by", 120), evidence = text(f, "evidence"), reason = text(f, "reason"), start = text(f, "start"), target = text(f, "target"), budget = text(f, "costBudget");
  if (!isDate(on)) fields.on = "Enter a valid date.";
  if (yes) { if (by.length < 2) fields.by = "Who accepted it?"; if (evidence.length < 3) fields.evidence = "For example signed quotation in Documents, or WhatsApp on 3 Jan."; if (!isDate(target)) fields.target = "Enter the target completion date."; if (start && !isDate(start)) fields.start = "Enter a valid date."; else if (start && target && target < start) fields.target = "Target must be on or after the start date."; }
  else if (reason.length < 3) fields.reason = "Say why, for example over their budget.";
  if (Object.keys(fields).length) return { error: CHECK, fields };
  return onQuote(f, id, "sell", async (sql, me, q) => {
    const [{ n }] = await sql`select app.answer_client_quote(${id}, ${yes}, ${on}, ${orNull(by)}, ${orNull(evidence)}, ${orNull(reason)}, ${budget}, ${orNull(start)}, ${orNull(target)}) as n`;
    if (!yes) { await log(sql, q.projectId, me, "quote.declined", `recorded that the client declined ${q.no}`); return { ok: "Recorded. Revise the quotation, or close the enquiry." }; }
    const [p] = await sql`select contract_value::text as value, exists (select from project_milestones m where m.project_id = p.id and m.kind = 'programme') as programme from projects p where p.id = ${q.projectId}`;
    if (f.get("programme") && !p.programme) await edit.addProgramme(sql, q.projectId, target, me);
    if (f.get("paymentPlan") && Number(p.value) >= 1) await edit.addPaymentPlan(sql, q.projectId, p.value, id);
    await log(sql, q.projectId, me, "quote.accepted", `recorded that the client accepted ${q.no}`);
    return { ok: `${q.name} is confirmed.${n ? ` ${n} budget line${n > 1 ? "s" : ""} added.` : ""}` };
  });
}
export async function undoAnswer(id: string, _: FormState, f: FormData): Promise<FormState> {
  const note = text(f, "note"); if (note.length < 3) return { fields: { note: "Say why." } };
  return onQuote(f, id, "edit", async (sql, me, q) => { await sql`select app.undo_client_answer(${id}, ${note})`; await log(sql, q.projectId, me, "quote.undone", `took back the client's answer on ${q.no}`); return { ok: "Taken back. The quotation waits for the client again." }; });
}
