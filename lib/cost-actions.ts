"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "./actions";
import { asUser, type Tx } from "./db";
import * as edit from "./edit";
import { isDate, isUuid, log, newId, orNull, Refused } from "./edit";
import { day, parseBudget, PO_KINDS, qty, rm, SUPPLIER_KINDS } from "./domain";
import { version } from "./queries";

/** Database rules that belong to one field of a cost form. The rest are worded in lib/edit.ts. */
function explain(e: unknown): FormState {
  const { code, message = "", constraint_name: rule } = e as { code?: string; message?: string; constraint_name?: string };
  if (code === "LP002") return { fields: { overReason: "Say why it goes over budget." }, error: `This order goes over the budget for: ${message}.` };
  if (code === "LP003") return { fields: { reason: "The budget is locked. Say why it changes." } };
  const plain: Record<string, string> = {
    "More than ordered": "More was accepted than ordered. Check the quantities.", "This order is not open": "This order is no longer open.", "Goods have arrived on this order": "Goods have arrived on this order, so it cannot be cancelled. Close it instead.",
    "The order total cannot go below zero": "This would take the order below zero.", "An issued order cannot be edited": "This order has been issued. Add an adjustment instead.", "This status change is not allowed": "Someone already moved this order on. Load the latest version.",
  };
  if (code === "23514" && !rule && plain[message]) return { error: plain[message] };
  if (code === "23503") return { error: "This is used by another record, so it cannot be removed or changed." };
  return edit.explain(e);
}
/** Amounts and quantities stay as decimal strings all the way to numeric columns. Commas only where thousands go, so 1,5 is refused. */
const decimal = (s: string, digits = 11) => { const v = s.replace(/^RM\s*/i, "").replace(/\s/g, ""); return /^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(v) && v.replace(/[,]|\..*/g, "").length <= digits ? v.replaceAll(",", "") : null; };
const text = (f: FormData, k: string, max = 300) => edit.text(f, k).slice(0, max);

async function run(f: FormData | null, need: "buy" | "edit", work: (sql: Tx, me: string, demo: boolean) => Promise<FormState | void>): Promise<FormState> {
  try {
    const { user, demo } = await edit.editor(f ?? undefined, need), r = await asUser(user.id, (sql) => work(sql, user.id, demo));
    if (r?.error || r?.fields) return r;
    revalidatePath("/", "layout");
    return r ?? { ok: "Saved." };
  } catch (e) { return explain(e); }
}
const project = async (sql: Tx, code: string, demo: boolean) => {
  const [p] = await sql`select id, name, budget_locked_at is not null as locked from projects where project_code = ${code} and is_demo = ${demo}`;
  if (!p) throw new Refused("This project no longer exists.");
  return p as unknown as { id: string; name: string; locked: boolean };
};

// Budget -------------------------------------------------------------------------------------------
export async function saveBudgetLine(code: string, lineId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, trade = text(f, "trade", 40), description = text(f, "description", 200), unit = text(f, "unit", 20), n = decimal(text(f, "qty"), 9), cost = decimal(text(f, "unitCost")), change = text(f, "change"), reason = text(f, "reason");
  if (trade.length < 2) fields.trade = "Choose a trade.";
  if (description.length < 2) fields.description = "Describe what this money is for.";
  if (!n || Number(n) <= 0) fields.qty = "Enter a number above zero.";
  if (!unit) fields.unit = "Enter a unit.";
  if (cost === null) fields.unitCost = "Enter an amount such as 1500 or 1,500.00.";
  if (Object.keys(fields).length) return { fields };
  return run(f, "buy", async (sql, me, demo) => {
    const p = await project(sql, code, demo), row = { trade, description, qty: n, unit, unit_cost: cost, provisional: !!f.get("provisional"), change_id: isUuid(change) ? change : null, change_reason: orNull(reason) };
    if (!lineId) {
      const [b] = await sql`insert into project_budget_lines ${sql({ id: newId(f), project_id: p.id, created_by: me, ...row })} on conflict (id) do nothing returning id`;
      if (b) await log(sql, p.id, me, "budget.added", `added a budget line: ${description}`);
      return { ok: "Budget line added." };
    }
    if (!isUuid(lineId)) return { error: "This line no longer exists." };
    const [b] = await sql`select (qty, unit_cost, change_id) is distinct from (${n}::numeric, ${cost}::numeric, ${row.change_id}::uuid) as moved, b.change_reason as reason, ${version(sql, "b")} as version from project_budget_lines b where b.id = ${lineId} and b.project_id = ${p.id} for update`;
    if (!b) return { error: "This line no longer exists." };
    if (b.version !== text(f, "version")) return edit.stale(sql, lineId, me);
    if (!reason) row.change_reason = b.reason;
    if (p.locked && b.moved && reason.length < 3) return { fields: { reason: "The budget is locked. Say why it changes." } };
    // No reason typed: the last one stays, because the page shows it beside the agreed amount.
    await sql`update project_budget_lines set ${sql(row)} where id = ${lineId}`;
    await log(sql, p.id, me, "budget.updated", `edited the budget line ${description}`);
    return { ok: "Saved." };
  });
}

export async function pasteBudget(code: string, _: FormState, f: FormData): Promise<FormState> {
  const { rows, bad } = parseBudget(String(f.get("rows") ?? "").slice(0, 60_000));
  if (bad.length) return { error: `Nothing was added. ${bad.slice(0, 4).join(". ")}${bad.length > 4 ? `, and ${bad.length - 4} more rows` : ""}.` };
  if (!rows.length) return { fields: { rows: "Paste at least one row." } };
  if (rows.length > 200) return { fields: { rows: `${rows.length} rows is too detailed for a budget. Group them into 200 or fewer.` } };
  return run(f, "buy", async (sql, me, demo) => {
    const p = await project(sql, code, demo), id = newId(f), reason = text(f, "reason");
    if (p.locked && reason.length < 3) return { fields: { reason: "The budget is locked. Say why lines are added." } };
    const [sent] = await sql`select 1 from project_budget_lines where id = ${id}`;
    if (sent) return { ok: "Budget lines added." }; // sent twice after a lost connection
    for (const [i, r] of rows.entries()) await sql`insert into project_budget_lines ${sql({ id: i ? crypto.randomUUID() : id, project_id: p.id, created_by: me, trade: r.trade, description: r.description, qty: r.qty, unit: r.unit, unit_cost: r.cost, change_reason: orNull(reason), sort: i })}`;
    await log(sql, p.id, me, "budget.added", `added ${rows.length} budget line${rows.length > 1 ? "s" : ""}`);
    return { ok: `${rows.length} budget line${rows.length > 1 ? "s" : ""} added.` };
  });
}

export async function removeBudgetLine(code: string, lineId: string): Promise<FormState> {
  return run(null, "buy", async (sql, me, demo) => {
    const p = await project(sql, code, demo);
    if (p.locked) return { error: "The budget is locked, so its lines stay. Edit the amount and give a reason." };
    if (!isUuid(lineId)) return { error: "This line no longer exists." };
    const [b] = await sql`delete from project_budget_lines where id = ${lineId} and project_id = ${p.id} returning description`;
    if (!b) return { error: "This line no longer exists." };
    await log(sql, p.id, me, "budget.removed", `removed the budget line ${b.description}`);
    return { ok: "Budget line removed." };
  });
}
export async function setBuyingDone(code: string, lineId: string, done: boolean): Promise<FormState> {
  return run(null, "buy", async (sql, me, demo) => {
    const p = await project(sql, code, demo);
    const [b] = isUuid(lineId) ? await sql`update project_budget_lines set buying_done = ${done} where id = ${lineId} and project_id = ${p.id} returning description` : [];
    if (!b) return { error: "This line no longer exists." };
    await log(sql, p.id, me, "budget.buying", `${done ? "finished" : "reopened"} buying for ${b.description}`);
    return { ok: done ? "Buying finished on this line." : "Buying reopened on this line." };
  });
}
export async function lockBudget(code: string): Promise<FormState> {
  return run(null, "buy", async (sql, me, demo) => {
    const p = await project(sql, code, demo);
    await sql`update projects set budget_locked_at = now(), budget_locked_by = ${me} where id = ${p.id}`;
    await log(sql, p.id, me, "budget.locked", "locked the budget");
    return { ok: "Budget locked." };
  });
}
/** What the margin is worked out from: the quotation it came from, and the SST inside the contract value. */
export async function saveCostBasis(code: string, _: FormState, f: FormData): Promise<FormState> {
  const on = text(f, "quotationDate"), typed = text(f, "sst"), sst = typed ? decimal(typed) : null, fields: Record<string, string> = {};
  if (on && !isDate(on)) fields.quotationDate = "Enter a valid date.";
  if (typed && sst === null) fields.sst = "Enter an amount such as 1500 or 1,500.00. Use 0 if there is none.";
  if (Object.keys(fields).length) return { fields };
  return run(f, "buy", async (sql, me, demo) => {
    const p = await project(sql, code, demo);
    const [was] = await sql`select concat_ws('|', coalesce(quotation_ref, ''), coalesce(quotation_date::text, ''), coalesce(client_sst::text, '')) as basis, r.revenue + coalesce(client_sst, 0) as gross from projects join (select id as pid, revenue from project_costs) r on r.pid = projects.id where id = ${p.id} for update of projects`;
    if (was.basis !== text(f, "was")) return edit.stale(sql, p.id, me);
    if (sst && was.gross !== null && Number(sst) >= Number(was.gross)) return { fields: { sst: "This is more than the contract value." } };
    await sql`update projects set quotation_ref = ${orNull(text(f, "quotationRef", 80))}, quotation_date = ${orNull(on)}, client_sst = ${sst} where id = ${p.id}`;
    await log(sql, p.id, me, "budget.basis", "updated the quotation details");
    return { ok: "Saved." };
  });
}

// Suppliers ----------------------------------------------------------------------------------------
export async function saveSupplier(supplierId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const name = text(f, "name", 160), kind = text(f, "kind"), email = text(f, "email", 160), fields: Record<string, string> = {};
  if (name.length < 2) fields.name = "Enter the company name.";
  if (!Object.hasOwn(SUPPLIER_KINDS, kind)) fields.kind = "Choose a type.";
  if (email && !/^\S+@\S+\.\S+$/.test(email)) fields.email = "Check this email address.";
  if (Object.keys(fields).length) return { fields };
  const row = { name, kind, contact: orNull(text(f, "contact", 120)), phone: orNull(text(f, "phone", 40)), email: orNull(email), terms: orNull(text(f, "terms", 200)) };
  return run(f, "buy", async (sql, me, demo) => {
    const [same] = await sql`select 1 from suppliers where is_demo = ${demo} and lower(trim(name)) = lower(${name}) and id <> ${supplierId && isUuid(supplierId) ? supplierId : newId(f)}`;
    if (same) return { fields: { name: "This supplier is already in the list." } };
    if (!supplierId) { await sql`insert into suppliers ${sql({ id: newId(f), is_demo: demo, created_by: me, ...row })} on conflict (id) do nothing`; return { ok: "Supplier added." }; }
    const [s] = isUuid(supplierId) ? await sql`select ${version(sql, "s")} as version from suppliers s where s.id = ${supplierId} and s.is_demo = ${demo} for update` : [];
    if (!s) return { error: "This supplier no longer exists." };
    if (s.version !== text(f, "version")) return edit.stale(sql, supplierId!, me);
    await sql`update suppliers set ${sql({ ...row, is_active: !f.get("inactive") })} where id = ${supplierId}`;
    return { ok: "Saved." };
  });
}

// Orders -------------------------------------------------------------------------------------------
type Line = { budget: string; description: string; qty: string; unit: string; price: string; tax: string };
function readOrder(f: FormData) {
  const fields: Record<string, string> = {}, kind = text(f, "kind"), supplier = text(f, "supplier"), supplierName = text(f, "supplierName", 160), expected = text(f, "expected"), receipt = text(f, "receiptRef", 80), task = text(f, "task");
  let raw: Line[] = [];
  try { const v = JSON.parse(String(f.get("lines") ?? "[]")); if (Array.isArray(v)) raw = v.slice(0, 61); } catch { /* reported below as no lines */ }
  const s = (v: unknown, max: number) => String(v ?? "").replaceAll("\0", "").trim().slice(0, max);
  const lines = raw.map((l, i) => {
    const o = { budget: s(l.budget, 36), description: s(l.description, 200), qty: decimal(s(l.qty, 20), 9), unit: s(l.unit, 20), price: decimal(s(l.price, 20)), tax: s(l.tax, 20) ? decimal(s(l.tax, 20)) : "0" };
    if (!isUuid(o.budget)) fields[`${i}.budget`] = "Choose the budget line.";
    if (o.description.length < 2) fields[`${i}.description`] = "Describe the item.";
    if (!o.qty || Number(o.qty) <= 0) fields[`${i}.qty`] = "Above zero.";
    if (!o.unit) fields[`${i}.unit`] = "Enter a unit.";
    if (o.price === null) fields[`${i}.price`] = "Enter an amount.";
    if (o.tax === null) fields[`${i}.tax`] = "Enter an amount.";
    return o;
  });
  if (!lines.length) fields.lines = "Add at least one line.";
  if (lines.length > 60) fields.lines = "One order can hold 60 items. Split the rest into another order.";
  if (!Object.hasOwn(PO_KINDS, kind)) fields.kind = "Choose a type.";
  if (supplier === "new" ? supplierName.length < 2 : !isUuid(supplier)) fields[supplier === "new" ? "supplierName" : "supplier"] = supplier === "new" ? "Enter the company name." : "Choose a supplier.";
  if (expected && !isDate(expected)) fields.expected = "Enter a valid date.";
  if (kind === "supply" && !expected) fields.expected = "When should the goods arrive?";
  if (kind === "direct" && receipt.length < 2) fields.receiptRef = "Enter the receipt or invoice number.";
  return { fields, lines, v: { kind, supplier, supplierName, expected, receipt, task: isUuid(task) ? task : null, notes: text(f, "notes", 1000) } };
}
/** Saves a draft. Nothing is committed until the order is issued. */
export async function saveOrder(code: string, orderId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const { fields, lines, v } = readOrder(f);
  if (Object.keys(fields).length) return { error: "Check the highlighted fields.", fields };
  let id = orderId ?? "";
  const r = await run(f, "buy", async (sql, me, demo) => {
    const p = await project(sql, code, demo);
    id = orderId ?? newId(f);
    if (orderId) {
      const [o] = isUuid(orderId) ? await sql`select status, ${version(sql, "o")} as version from purchase_orders o where o.id = ${orderId} and o.project_id = ${p.id} for update` : [];
      if (!o) return { error: "This order no longer exists." };
      if (o.status !== "draft") return { error: "This order has been issued. Add an adjustment instead." };
      if (o.version !== text(f, "version")) return edit.stale(sql, orderId, me);
    } else { const [sent] = await sql`select 1 from purchase_orders where id = ${id}`; if (sent) return; }
    let supplier = v.supplier;
    if (supplier === "new") {
      const [s] = await sql`select id from suppliers where is_demo = ${demo} and lower(trim(name)) = lower(${v.supplierName})`;
      supplier = s?.id ?? (await sql`insert into suppliers ${sql({ name: v.supplierName, kind: v.kind === "subcontract" ? "subcontractor" : "supplier", is_demo: demo, created_by: me })} returning id`)[0].id;
    }
    const row = { supplier_id: supplier, kind: v.kind, expected_on: v.kind === "direct" ? null : orNull(v.expected), task_id: v.task, receipt_ref: v.kind === "direct" ? v.receipt : null, notes: orNull(v.notes) };
    if (orderId) { await sql`update purchase_orders set ${sql(row)} where id = ${id}`; await sql`delete from purchase_order_lines where po_id = ${id}`; }
    else await sql`insert into purchase_orders ${sql({ id, project_id: p.id, is_demo: demo, created_by: me, ...row })}`;
    for (const [i, l] of lines.entries()) await sql`insert into purchase_order_lines ${sql({ po_id: id, project_id: p.id, budget_line_id: l.budget, description: l.description, qty: l.qty, unit: l.unit, unit_price: l.price, tax: l.tax, sort: i, created_by: me })}`;
  });
  if (r?.error || r?.fields) return r;
  redirect(`/procurement/${id}`);
}

/** Shared by every step on one order. */
const onOrder = (f: FormData | null, id: string, need: "buy" | "edit", work: (sql: Tx, me: string, o: { id: string; projectId: string; no: string | null; kind: string; status: string; supplier: string; version: string; demo: boolean }) => Promise<FormState | void>) =>
  run(f, need, async (sql, me, demo) => {
    const [o] = isUuid(id) ? await sql`select o.id, o.project_id as "projectId", o.po_no as no, o.kind, o.status, s.name as supplier, ${version(sql, "o")} as version from purchase_orders o join suppliers s on s.id = o.supplier_id where o.id = ${id} and o.is_demo = ${demo} ${need === "buy" ? sql`for update of o` : sql``}` : [];
    if (!o) return { error: "This order no longer exists." };
    return work(sql, me, { ...o, demo } as never);
  });

export async function issueOrder(id: string, _: FormState, f: FormData): Promise<FormState> {
  return onOrder(f, id, "buy", async (sql, me, o) => {
    if (o.status !== "draft") return { ok: "Order issued." };
    if (o.version !== text(f, "version")) return edit.stale(sql, id, me); // somebody edited the draft after this total was shown
    const [n] = await sql`update purchase_orders set status = ${o.kind === "direct" ? "closed" : "issued"}, over_reason = ${orNull(text(f, "overReason"))} where id = ${id} returning po_no, over_reason`;
    await log(sql, o.projectId, me, "purchase.issued", `${o.kind === "direct" ? "recorded a purchase" : "issued an order"} to ${o.supplier}: ${n.po_no}`);
    return { ok: o.kind === "direct" ? `${n.po_no} recorded.` : `${n.po_no} issued.` };
  });
}
export async function deleteDraft(id: string): Promise<FormState> {
  let code = "";
  const r = await onOrder(null, id, "buy", async (sql) => {
    const [o] = await sql`delete from purchase_orders where id = ${id} and status = 'draft' returning project_id`;
    if (!o) return { error: "Only a draft can be deleted." };
    code = (await sql`select project_code from projects where id = ${o.project_id}`)[0].project_code;
  });
  if (r?.error) return r;
  redirect(`/projects/${code}/costs`);
}
export async function cancelOrder(id: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason");
  if (reason.length < 3) return { fields: { reason: "Say why, for example the supplier has no stock." } };
  return onOrder(f, id, "buy", async (sql, me, o) => {
    await sql`update purchase_orders set status = 'cancelled', cancel_reason = ${reason} where id = ${id}`;
    await log(sql, o.projectId, me, "purchase.cancelled", `cancelled ${o.no ?? "a draft order"} to ${o.supplier}`);
    return { ok: "Order cancelled." };
  });
}
/** `seen` is what the person was looking at: deliveries that count, quantity accepted, and lines. Closing decides money, so it must be current. */
export async function closeOrder(id: string, seen: string): Promise<FormState> {
  return onOrder(null, id, "buy", async (sql, me, o) => {
    if (o.status === "closed") return { ok: "Order closed." };
    const [now] = await sql`select concat_ws(':', (select count(*) from deliveries where po_id = ${id} and voided_at is null), (select coalesce(sum(accepted), 0)::numeric(14,2) from deliveries where po_id = ${id} and voided_at is null), (select count(*) from purchase_order_lines where po_id = ${id})) as seen`;
    if (now.seen !== seen) return { error: "Deliveries or prices changed while this was open. Check the order again, then close it." };
    await sql`update purchase_orders set status = 'closed' where id = ${id}`;
    await log(sql, o.projectId, me, "purchase.closed", `closed ${o.no} with ${o.supplier}`);
    return { ok: "Order closed." };
  });
}
export async function moveDelivery(id: string, _: FormState, f: FormData): Promise<FormState> {
  const on = text(f, "expected");
  if (!isDate(on)) return { fields: { expected: "Enter a valid date." } };
  return onOrder(f, id, "buy", async (sql, me, o) => {
    if (o.status !== "issued") return { error: "This order is no longer open." };
    const [x] = await sql`select expected_on as old, task_id from purchase_orders where id = ${id} for update`;
    await sql`update purchase_orders set expected_on = ${on} where id = ${id}`;
    if (x.task_id) await sql`update project_tasks set due_date = ${on} where id = ${x.task_id} and status not in ('completed','cancelled')`;
    await log(sql, o.projectId, me, "purchase.moved", `moved the date of ${o.no} from ${day(x.old)} to ${day(on)}`);
    return { ok: "Date moved." };
  });
}
export async function adjustOrder(id: string, _: FormState, f: FormData): Promise<FormState> {
  const amount = decimal(text(f, "amount")), reason = text(f, "reason"), budget = text(f, "budget"), fields: Record<string, string> = {};
  if (!amount || Number(amount) === 0) fields.amount = "Enter an amount above zero.";
  if (reason.length < 3) fields.reason = "Say why, for example the bill was higher.";
  if (!isUuid(budget)) fields.budget = "Choose the budget line.";
  if (Object.keys(fields).length) return { fields };
  return onOrder(f, id, "buy", async (sql, me, o) => {
    const less = text(f, "direction") === "less";
    const [added] = await sql`insert into purchase_order_lines ${sql({ id: newId(f), po_id: id, project_id: o.projectId, budget_line_id: budget, description: less ? "Reduction" : "Addition", qty: 1, unit: "lot", unit_price: `${less ? "-" : ""}${amount}`, is_adjustment: true, reason, sort: 999, created_by: me })} on conflict (id) do nothing returning id`;
    if (added) await log(sql, o.projectId, me, "purchase.adjusted", `adjusted ${o.no} with ${o.supplier}`);
    const [b] = await sql`select committed > budget as over from budget_line_costs where id = ${budget}`;
    return { ok: `Adjustment of ${rm(Number(amount))} recorded.${!less && b?.over ? " This budget line is now over budget, and management was told." : ""}` };
  });
}

/** Anyone working on the project may record what arrived. There are no prices here. */
export async function receiveGoods(id: string, _: FormState, f: FormData): Promise<FormState> {
  const on = text(f, "on"), fields: Record<string, string> = {}, got: { line: string; accepted: string; rejected: string }[] = [];
  if (!isDate(on)) fields.on = "Enter the date the goods arrived.";
  for (const k of f.keys()) if (k.startsWith("ok:")) {
    const line = k.slice(3), a = text(f, k), r = text(f, `no:${line}`), accepted = a ? decimal(a, 9) : "0", rejected = r ? decimal(r, 9) : "0";
    if (accepted === null) fields[k] = "Enter a number."; if (rejected === null) fields[`no:${line}`] = "Enter a number.";
    if (isUuid(line) && accepted && rejected && Number(accepted) + Number(rejected) > 0) got.push({ line, accepted, rejected });
  }
  if (Object.keys(fields).length) return { fields };
  if (!got.length) return { error: "Enter the quantity that arrived on at least one item." };
  return onOrder(f, id, "edit", async (sql, me, o) => {
    const did = newId(f); await sql`select pg_advisory_xact_lock(hashtextextended(${did}, 0))`; // the same form sent twice at once takes turns
    const [sent] = await sql`select 1 from deliveries where id = ${did}`;
    if (sent) return { ok: "Delivery recorded." }; // sent twice after a lost connection
    const items = new Map((await sql`select id, qty - accepted as rest, unit from app.purchase_items(${o.demo}, ${o.projectId}) where po_id = ${id}`).map((i) => [i.id as string, i]));
    for (const g of got) { const i = items.get(g.line); if (!i) return { error: "This item is not on this order." }; if (Number(g.accepted) > Number(i.rest)) fields[`ok:${g.line}`] = Number(i.rest) > 0 ? `Only ${qty(Number(i.rest))} ${i.unit} still to come.` : "All of this has already arrived."; }
    if (Object.keys(fields).length) return { fields };
    for (const g of got) await sql`insert into deliveries ${sql({ id: did, line_id: g.line, po_id: id, project_id: o.projectId, received_on: on, do_no: orNull(text(f, "doNo", 80)), accepted: g.accepted, rejected: g.rejected, remark: orNull(text(f, "remark")), received_by: me })} on conflict (id, line_id) do nothing`;
    await log(sql, o.projectId, me, "purchase.received", `recorded a delivery from ${o.supplier}: ${o.no}`);
    return { ok: "Delivery recorded." };
  });
}
export async function voidDelivery(id: string, deliveryId: string, lineId: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason");
  if (reason.length < 3) return { fields: { reason: "Say why, for example wrong quantity typed." } };
  return onOrder(f, id, "edit", async (sql, me, o) => {
    const [d] = isUuid(deliveryId) && isUuid(lineId) ? await sql`update deliveries set voided_at = now(), voided_by = ${me}, void_reason = ${reason} where id = ${deliveryId} and line_id = ${lineId} and po_id = ${id} and voided_at is null returning id` : [];
    if (!d) return { error: "Only the person who recorded this, or someone in purchasing, can undo it." };
    await log(sql, o.projectId, me, "purchase.voided", `undid a delivery on ${o.no}`);
    return { ok: "Delivery undone." };
  });
}
