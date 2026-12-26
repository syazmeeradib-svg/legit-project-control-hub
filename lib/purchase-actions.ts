"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "./actions";
import { actAs } from "./auth";
import { asUser, type Tx } from "./db";
import * as edit from "./edit";
import { isDate, isUuid, log, newId, orNull } from "./edit";
import { PO_KINDS, REQ_STATES, type ReqStatus } from "./domain";
import { version } from "./queries";

/** Who may do which step is decided in the database (0013_purchase_approval.sql). This file reads the forms and words the answers. */
const text = (f: FormData, k: string, max = 300) => edit.text(f, k).slice(0, max);
const decimal = (s: string, digits = 12) => { const t = s.replace(/^RM\s*/i, ""), n = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t) ? t.replaceAll(",", "") : t; return /^\d+(\.\d{1,2})?$/.test(n) && n.split(".")[0].length <= digits ? n : null; };
function explain(e: unknown): FormState {
  const { code, message = "", constraint_name: rule } = e as { code?: string; message?: string; constraint_name?: string };
  if (code === "LP002") return { fields: { overReason: "Say why it goes over budget." }, error: `Together with what is already ordered and other requests on their way, this goes over the budget for: ${message}.` };
  if (code === "23505" && rule === "supplier_quotes_request_id_supplier_id_key") return { fields: { supplier: "This supplier already has a quotation here. Edit that one." } };
  return edit.explain(e);
}
async function run(f: FormData | null, need: "buy" | "edit", work: (sql: Tx, me: string, demo: boolean) => Promise<FormState | void>): Promise<FormState> {
  try {
    const { user, demo } = await edit.editor(f ?? undefined, need), r = await asUser(user.id, (sql) => work(sql, user.id, demo));
    if (r?.error || r?.fields) return r;
    revalidatePath("/", "layout");
    return r ?? { ok: "Saved." };
  } catch (e) { return explain(e); }
}
type Req = { id: string; projectId: string; no: string; title: string; status: ReqStatus; version: string; demo: boolean };
/** One step on one request. A step decides money, so it is refused when the page it was taken from is out of date. */
const onRequest = (f: FormData, id: string, need: "buy" | "edit", work: (sql: Tx, me: string, r: Req) => Promise<FormState | void>, fresh = true) => run(f, need, async (sql, me, demo) => {
  const [r] = isUuid(id) ? await sql`select r.id, r.project_id as "projectId", r.req_no as no, r.title, r.status, ${version(sql, "r")} as version from purchase_requests r where r.id = ${id} and r.is_demo = ${demo}` : [];
  if (!r) return { error: "This request no longer exists." };
  if (fresh && r.version !== edit.text(f, "version")) return { stale: true, error: `This request changed while you had it open. It is now: ${REQ_STATES[r.status as ReqStatus][0].toLowerCase()}. Load the latest version, then decide.` };
  return work(sql, me, { ...r, demo } as Req);
});

type Item = { id: string; description: string; qty: string; unit: string };
export async function saveRequest(code: string, requestId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, title = text(f, "title", 160), kind = text(f, "kind"), needed = text(f, "needed"), task = text(f, "task"), note = text(f, "note", 1000);
  let raw: Item[] = []; try { const v = JSON.parse(String(f.get("items") ?? "[]")); if (Array.isArray(v)) raw = v.slice(0, 61); } catch { /* reported below as no items */ }
  const s = (v: unknown, max: number) => String(v ?? "").replaceAll("\0", "").trim().slice(0, max);
  const items = raw.map((x, i) => {
    const o = { id: s(x.id, 36), description: s(x.description, 200), qty: decimal(s(x.qty, 20), 9), unit: s(x.unit, 20) };
    if (o.description.length < 2) fields[`${i}.description`] = "Describe the item."; if (!o.qty || Number(o.qty) <= 0) fields[`${i}.qty`] = "Above zero."; if (!o.unit) fields[`${i}.unit`] = "Enter a unit.";
    return o;
  });
  if (title.length < 2) fields.title = "Say what is needed.";
  if (!Object.hasOwn(PO_KINDS, kind)) fields.kind = "Choose a type.";
  if (needed && !isDate(needed)) fields.needed = "Enter a valid date.";
  if (kind === "supply" && !needed) fields.needed = "When is it needed on site?";
  if (!items.length || items.length > 60) fields.items = items.length ? "One request can hold 60 items." : "Add at least one item.";
  if (Object.keys(fields).length) return { error: "Check the highlighted fields.", fields };
  let id = requestId ?? "";
  const row = { title, kind, needed_by: kind === "direct" ? null : orNull(needed), note: orNull(note), task_id: isUuid(task) ? task : null };
  const r = requestId ? await onRequest(f, requestId, "edit", async (sql, me, q) => {
    if (q.status !== "open") return { error: "This request has moved on. Take it back before changing it." };
    const [done] = await sql`update purchase_requests set ${sql(row)} where id = ${q.id} returning id`;
    if (!done) return { error: "Only the person who asked, or someone in purchasing, can change this." };
    const keep = items.map((x) => x.id).filter(isUuid);
    await sql`delete from purchase_request_lines where request_id = ${q.id} and not id = any(${keep}::uuid[])`;
    for (const [i, x] of items.entries()) { const v = { description: x.description, qty: x.qty, unit: x.unit, sort: i };
      const [had] = isUuid(x.id) ? await sql`update purchase_request_lines set ${sql(v)} where id = ${x.id} and request_id = ${q.id} returning id` : []; // prices already typed stay with their item
      if (!had) await sql`insert into purchase_request_lines ${sql({ request_id: q.id, project_id: q.projectId, ...v })}`; }
    await log(sql, q.projectId, me, "request.updated", `edited the purchase request ${title}`);
  }) : await run(f, "edit", async (sql, me, demo) => {
    id = newId(f);
    const [p] = await sql`select id from projects where project_code = ${code} and is_demo = ${demo}`; if (!p) return { error: "This project no longer exists." };
    const [sent] = await sql`select 1 from purchase_requests where id = ${id}`; if (sent) return; // sent twice after a lost connection
    await sql`insert into purchase_requests ${sql({ id, project_id: p.id, is_demo: demo, requested_by: me, ...row })}`;
    for (const [i, x] of items.entries()) await sql`insert into purchase_request_lines ${sql({ request_id: id, project_id: p.id, description: x.description, qty: x.qty, unit: x.unit, sort: i })}`;
    await log(sql, p.id, me, "request.added", `asked for a purchase: ${title}`);
  });
  if (r?.error || r?.fields) return r;
  redirect(`/procurement/requests/${id}`);
}

export async function saveQuote(requestId: string, quoteId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, supplier = text(f, "supplier"), name = text(f, "supplierName", 160), on = text(f, "on"), deliver = text(f, "deliver"), prices: { line: string; price: string; tax: string }[] = [];
  if (supplier === "new" ? name.length < 2 : !isUuid(supplier)) fields[supplier === "new" ? "supplierName" : "supplier"] = supplier === "new" ? "Enter the company name." : "Choose a supplier.";
  if (on && !isDate(on)) fields.on = "Enter a valid date."; if (deliver && !isDate(deliver)) fields.deliver = "Enter a valid date.";
  for (const k of f.keys()) if (k.startsWith("price:")) {
    const line = k.slice(6), a = text(f, k, 20), t = text(f, `tax:${line}`, 20), price = decimal(a), tax = t ? decimal(t) : "0";
    if (!a || price === null) fields[k] = "Enter an amount."; if (tax === null) fields[`tax:${line}`] = "Enter an amount.";
    if (isUuid(line) && price !== null && tax !== null) prices.push({ line, price, tax });
  }
  if (Object.keys(fields).length) return { fields };
  return onRequest(f, requestId, "buy", async (sql, me, r) => {
    if (r.status !== "open") return { error: "This request has moved on. Take it back before changing a quotation." };
    let sup = supplier;
    if (sup === "new") { const [s] = await sql`select id from suppliers where is_demo = ${r.demo} and lower(trim(name)) = lower(${name})`; sup = s?.id ?? (await sql`insert into suppliers ${sql({ name, kind: "supplier", is_demo: r.demo, created_by: me })} returning id`)[0].id; }
    const v = { supplier_id: sup, ref: orNull(text(f, "ref", 80)), quoted_on: orNull(on), deliver_on: orNull(deliver), terms: orNull(text(f, "terms", 200)), note: orNull(text(f, "note")) };
    let id = quoteId;
    if (id) {
      const [q] = isUuid(id) ? await sql`select ${version(sql, "q")} as version from supplier_quotes q where q.id = ${id} and q.request_id = ${r.id} for update` : [];
      if (!q) return { error: "This quotation no longer exists." };
      if (q.version !== text(f, "version")) return edit.stale(sql, id, me);
      await sql`update supplier_quotes set ${sql(v)} where id = ${id}`;
    } else { id = newId(f); const [sent] = await sql`select 1 from supplier_quotes where id = ${id}`; if (sent) return { ok: "Quotation saved." }; await sql`insert into supplier_quotes ${sql({ id, request_id: r.id, project_id: r.projectId, is_demo: r.demo, created_by: me, ...v })}`; }
    for (const p of prices) await sql`insert into supplier_quote_lines ${sql({ quote_id: id, request_id: r.id, project_id: r.projectId, line_id: p.line, unit_price: p.price, tax: p.tax })} on conflict (quote_id, line_id) do update set unit_price = excluded.unit_price, tax = excluded.tax`;
    return { ok: "Quotation saved." };
  }, false);
}
export async function removeQuote(requestId: string, quoteId: string): Promise<FormState> {
  return run(null, "buy", async (sql, _me, demo) => {
    const [q] = isUuid(requestId) && isUuid(quoteId) ? await sql`delete from supplier_quotes where id = ${quoteId} and request_id = ${requestId} and is_demo = ${demo} returning id` : [];
    return q ? { ok: "Quotation removed." } : { error: "This quotation no longer exists." };
  });
}

export async function recommend(id: string, _: FormState, f: FormData): Promise<FormState> {
  const quote = text(f, "quote"), reason = text(f, "reason"), fields: Record<string, string> = {}, charges: Record<string, string> = {};
  if (!isUuid(quote)) fields.quote = "Choose a quotation.";
  if (reason.length < 3) fields.reason = "Say why this one, for example lowest price or stock ready.";
  for (const k of f.keys()) if (k.startsWith("budget:")) { const b = text(f, k); if (isUuid(b)) charges[k.slice(7)] = b; else fields[k] = "Choose the budget line."; }
  if (Object.keys(fields).length) return { fields };
  return onRequest(f, id, "buy", async (sql, me, r) => {
    await sql`select app.recommend_purchase(${id}, ${quote}, ${reason}, ${orNull(text(f, "overReason"))}, ${sql.json(charges)})`;
    await log(sql, r.projectId, me, "request.recommended", `recommended a supplier for ${r.title}: ${r.no}`);
    return { ok: "Sent to Finance." };
  });
}
export async function review(id: string, pass: boolean, _: FormState, f: FormData): Promise<FormState> {
  const note = text(f, "note"); if (!pass && note.length < 3) return { fields: { note: "Say what has to change." } };
  return onRequest(f, id, "edit", async (sql, me, r) => {
    await sql`select app.review_purchase(${id}, ${pass}, ${orNull(note)})`; const [n] = await sql`select status from purchase_requests where id = ${id}`;
    await log(sql, r.projectId, me, "request.reviewed", `${pass ? "reviewed" : "sent back"} ${r.title}: ${r.no}`);
    return { ok: !pass ? "Sent back." : n.status === "approved" ? "Reviewed. It is within the small purchase limit, so it can be ordered." : "Reviewed. It is now with the Boss." };
  });
}
export async function decide(id: string, what: "approve" | "back" | "reject", _: FormState, f: FormData): Promise<FormState> {
  const note = text(f, "note"); if (what !== "approve" && note.length < 3) return { fields: { note: what === "back" ? "Say what has to change." : "Say why." } };
  return onRequest(f, id, "edit", async (sql, me, r) => {
    await sql`select app.decide_purchase(${id}, ${what}, ${orNull(note)})`; const [n] = await sql`select (select full_name from employees where id = approved_for) as for from purchase_requests where id = ${id}`;
    await log(sql, r.projectId, me, "request.decided", `${what === "approve" ? "approved" : what === "back" ? "sent back" : "did not approve"} ${r.title}${n.for ? ` for ${n.for}` : ""}: ${r.no}`);
    return { ok: what === "approve" ? `Approved${n.for ? ` for ${n.for}` : ""}. Purchasing can order now.` : what === "back" ? "Sent back." : "Marked as not approved." };
  });
}
export async function withdraw(id: string, cancel: boolean, _: FormState, f: FormData): Promise<FormState> {
  const note = text(f, "note"); if (note.length < 3) return { fields: { note: "Say why." } };
  return onRequest(f, id, "edit", async (sql, me, r) => {
    await sql`select app.withdraw_purchase(${id}, ${cancel}, ${note})`; await log(sql, r.projectId, me, "request.withdrawn", `${cancel ? "cancelled" : "took back"} the request ${r.title}: ${r.no}`);
    return { ok: cancel ? "Request cancelled." : "Taken back. It needs review and approval again." };
  });
}
export async function placeOrder(id: string, _: FormState, f: FormData): Promise<FormState> {
  const expected = text(f, "expected"); if (expected && !isDate(expected)) return { fields: { expected: "Enter a valid date." } };
  let po = "";
  const r = await onRequest(f, id, "buy", async (sql, me, q) => {
    if (q.status === "ordered") { const [o] = await sql`select coalesce(extra_po_id, (select o.id from purchase_orders o where o.request_id = r.id and o.status <> 'cancelled')) as id from purchase_requests r where r.id = ${id}`; po = o.id; return; } // sent twice
    if (q.version !== text(f, "version")) return { stale: true, error: "This request changed while you had it open. Load the latest version." };
    const [o] = await sql`select app.order_purchase(${id}, ${orNull(expected)}, ${orNull(text(f, "notes", 1000))}, ${orNull(text(f, "overReason"))}) as id`; po = o.id;
    const [n] = await sql`select o.po_no as no, s.name as supplier from purchase_orders o join suppliers s on s.id = o.supplier_id where o.id = ${po}`; await log(sql, q.projectId, me, "purchase.issued", `ordered ${q.title} from ${n.supplier}: ${n.no}`);
  }, false);
  if (r?.error || r?.fields) return r;
  redirect(`/procurement/${po}`);
}

// Boss away, small purchases ---------------------------------------------------------------------------
export async function saveCover(_: FormState, f: FormData): Promise<FormState> {
  const who = text(f, "cover"), from = text(f, "from"), to = text(f, "to"), fields: Record<string, string> = {};
  if (!isUuid(who)) fields.cover = "Choose the project coordinator."; if (!isDate(from)) fields.from = "Enter the first day."; if (!isDate(to)) fields.to = "Enter the last day.";
  if (Object.keys(fields).length) return { fields };
  return run(f, "edit", async (sql) => { await sql`select app.save_cover(${who}, ${from}, ${to})`; return { ok: "Saved. It starts and ends by itself." }; });
}
export async function endCover(id: string): Promise<FormState> {
  if (!isUuid(id)) return { error: "This no longer exists." };
  return run(null, "edit", async (sql) => { await sql`select app.end_cover(${id})`; return { ok: "Ended. Purchases wait for you again." }; });
}
export async function saveLimit(_: FormState, f: FormData): Promise<FormState> {
  const n = decimal(text(f, "limit", 20)); if (n === null) return { fields: { limit: "Enter an amount such as 500. Use 0 to approve everything yourself." } };
  return run(f, "edit", async (sql, _me, demo) => {
    if (demo) return { error: "This is a company setting. Switch to live data to change it." };
    const [c] = await sql`update company_profile set small_purchase_limit = ${n} returning 1 as ok`;
    return c ? { ok: "Limit saved." } : { error: "You do not have permission to do this." };
  });
}

// Returns ------------------------------------------------------------------------------------------------
export async function reportDamage(orderId: string, deliveryId: string, lineId: string, _: FormState, f: FormData): Promise<FormState> {
  const n = decimal(text(f, "qty", 20), 9), problem = text(f, "problem"), fields: Record<string, string> = {};
  if (!n || Number(n) <= 0) fields.qty = "Enter how many are damaged."; if (problem.length < 3) fields.problem = "Say what is wrong.";
  if (Object.keys(fields).length) return { fields };
  return run(f, "edit", async (sql, me, demo) => {
    const [o] = [orderId, deliveryId, lineId].every(isUuid) ? await sql`select o.project_id, o.po_no from purchase_orders o where o.id = ${orderId} and o.is_demo = ${demo}` : [];
    if (!o) return { error: "This order no longer exists." };
    await sql`select app.report_damage(${newId(f)}, ${deliveryId}, ${lineId}, ${n}, ${problem})`; await log(sql, o.project_id, me, "purchase.damaged", `reported damaged goods on ${o.po_no}`);
    return { ok: "Damage reported. A replacement is now outstanding." };
  });
}
export async function moveReturn(id: string, to: "returned" | "closed" | "reopen", _: FormState, f: FormData): Promise<FormState> {
  const on = text(f, "on"), outcome = text(f, "outcome"), fields: Record<string, string> = {};
  if (to === "returned" && !isDate(on)) fields.on = "Enter the day the goods went back."; if (to === "closed" && outcome !== "replaced" && outcome !== "credited") fields.outcome = "Choose how it ended.";
  if (Object.keys(fields).length) return { fields };
  return run(f, "edit", async (sql, me, demo) => {
    const [t] = isUuid(id) ? await sql`select t.project_id, o.po_no from supplier_returns t join purchase_orders o on o.id = t.po_id where t.id = ${id} and o.is_demo = ${demo}` : [];
    if (!t) return { error: "This return no longer exists." };
    await sql`select app.move_return(${id}, ${to}, ${orNull(on)}, ${orNull(text(f, "ref", 80))}, ${orNull(outcome)}, ${orNull(text(f, "note"))})`; await log(sql, t.project_id, me, "purchase.return", `${to === "returned" ? "sent goods back to the supplier" : to === "closed" ? "closed a return" : "reopened a return"} on ${t.po_no}`);
    return { ok: to === "returned" ? "Marked as returned." : to === "closed" ? "Return closed." : "Return reopened." };
  });
}

/** Demo workspace: look at the system as one of the demo people. */
export async function tryAs(f: FormData) {
  await actAs(String(f.get("person") ?? "")); revalidatePath("/", "layout"); redirect("/procurement");
}
