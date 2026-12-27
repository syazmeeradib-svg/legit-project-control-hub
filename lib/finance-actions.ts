"use server";
import { revalidatePath } from "next/cache";
import type { FormState } from "./actions";
import { asUser, type Tx } from "./db";
import { METHODS, money, rm } from "./domain";
import * as edit from "./edit";
import { isDate, isUuid, log, newId, onProject, orNull } from "./edit";
import { planTotal, type PlanRow } from "./finance";
import { version } from "./queries";

/** Who may invoice, bill and pay, and every limit, is decided in the database (0016_finance.sql). This file reads the forms and words the answers. */
const text = (f: FormData, k: string, max = 300) => edit.text(f, k).slice(0, max);
const percent = (s: string, max = 100) => { const t = s.replace(/%$/, "").trim(); return /^\d{1,3}(\.\d{1,2})?$/.test(t) && Number(t) <= max ? t : null; };
const ASK_REASON = "LP005";
async function run(f: FormData | null, work: (sql: Tx, me: string, demo: boolean) => Promise<FormState | void>): Promise<FormState> {
  try {
    const { user, demo } = await edit.editor(f ?? undefined), r = await asUser(user.id, (sql) => work(sql, user.id, demo));
    if (r?.error || r?.fields) return r;
    revalidatePath("/", "layout");
    return r ?? { ok: "Saved." };
  } catch (e) {
    const { code, message } = e as { code?: string; message?: string };
    return code === ASK_REASON ? { fields: { reason: "Say why. The Boss reads this before approving." }, error: `This bill is ${message}. It needs the Boss's approval.` } : edit.explain(e);
  }
}

/** The plan rows travel as one JSON field. Returns null and fills `fields` when they do not come to 100%. */
function readPlan(f: FormData, fields: Record<string, string>): PlanRow[] | null {
  let raw: PlanRow[] = []; try { const v = JSON.parse(String(f.get("plan") ?? "[]")); if (Array.isArray(v)) raw = v.slice(0, 13); } catch { /* reported below as no stages */ }
  const rows = raw.map((x, i) => { const title = String(x?.title ?? "").replaceAll("\0", "").trim().slice(0, 120), pct = percent(String(x?.pct ?? "")), due = String(x?.due ?? ""); if (title.length < 2) fields[`${i}.title`] = "Name it."; if (!pct || Number(pct) <= 0) fields[`${i}.pct`] = "Above 0."; if (due && !isDate(due)) fields[`${i}.due`] = "Enter a valid date."; return { title, pct: pct ?? "0", due }; });
  if (!rows.length || rows.length > 12) fields.plan = "Use 1 to 12 stages."; else if (planTotal(rows) !== 100) fields.plan = `The stages come to ${planTotal(rows)}%. They have to come to 100%.`;
  return rows;
}
const readTerms = (f: FormData, fields: Record<string, string>) => {
  const on = f.get("sstOn") === "on", rate = percent(text(f, "sstRate") || "0", 50), retention = percent(text(f, "retention") || "0", 50), capText = text(f, "cap"), cap = capText ? percent(capText, 50) : null, first = percent(text(f, "first") || "0");
  if (rate === null || (on && Number(rate) <= 0)) fields.sstRate = "Enter the rate your accountant gives you, for example 8."; if (retention === null) fields.retention = "Enter 0 to 50."; if (capText && (cap === null || Number(cap) <= 0)) fields.cap = "Enter a percentage above 0, or leave it empty."; if (first === null) fields.first = "Enter 0 to 100.";
  return { on, rate, retention, cap, first };
};

export async function saveBilling(_: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, t = readTerms(f, fields), plan = readPlan(f, fields), supplier = percent(text(f, "supplierRetention") || "0", 50), days = text(f, "days"), bank = edit.text(f, "bank"), no = edit.text(f, "sstNo");
  if (supplier === null) fields.supplierRetention = "Enter 0 to 50."; if (!/^\d{1,3}$/.test(days) || Number(days) > 180) fields.days = "Enter 0 to 180 days."; if (bank.length > 300) fields.bank = edit.tooLong(bank, 300)!; if (no.length > 40) fields.sstNo = edit.tooLong(no, 40)!;
  if (Object.keys(fields).length) return { error: "Check the highlighted fields.", fields };
  return run(f, async (sql, _me, demo) => {
    if (demo) return { error: "These are company settings. Switch to live data to change them. In the demo you can still change them for one project, on the project page." };
    const [c] = await sql`select ${version(sql, "c")} as version from company_profile c`; if (c.version !== edit.text(f, "version")) return { stale: true, error: "Someone changed the company settings while you had this open. Load the latest version, then save again." };
    await sql`select app.save_billing_defaults(${sql.json({ sst_on: t.on, sst_rate: t.rate, sst_no: no, retention_pct: t.retention, retention_cap_pct: t.cap, retention_first_pct: t.first, supplier_retention_pct: supplier, invoice_days: days, bank_details: bank, plan: plan!.map((r) => ({ title: r.title, pct: Number(r.pct) })) } as never)})`;
    return { ok: "Saved. New projects and quotations use these from now on." };
  });
}
export async function saveTerms(code: string, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, t = readTerms(f, fields); if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, id, me) => {
    await sql`select app.save_project_billing(${id}, ${t.on}, ${t.rate}::numeric, ${t.retention}::numeric, ${t.cap}::numeric, ${t.first}::numeric)`;
    await log(sql, id, me, "invoice.terms", `set the invoice terms: SST ${t.on ? `${t.rate}%` : "off"}, retention ${t.retention}%`); return { ok: "Terms saved. Invoices already issued stay as they are." };
  }, { money: true, form: f });
}
export async function replanPayments(code: string, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, plan = readPlan(f, fields); if (Object.keys(fields).length) return { error: fields.plan, fields };
  return onProject(code, async (sql, id, me) => {
    const [r] = await sql`select app.replan_payments(${id}, ${sql.json(plan!.map((x) => ({ title: x.title, pct: Number(x.pct), due: x.due ?? "" })) as never)})::float8 as amount`;
    await log(sql, id, me, "payment.replanned", `made a new payment plan for ${rm(r.amount)}`); return { ok: "Payment plan saved." };
  }, { money: true, form: f });
}

const MODES = ["all", "percent", "amount", "progress"] as const;
/** The claim is a whole stage, a share or an amount of it, or the work done so far less what was claimed before. */
export async function issueInvoice(code: string, stageId: string, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, mode = text(f, "mode") as (typeof MODES)[number], pct = percent(text(f, "percent")), amount = money(text(f, "amount")), on = text(f, "on"), due = text(f, "due"), ret = text(f, "retention"), keep = percent(ret || "0", 50), title = text(f, "title", 160);
  if (!isUuid(stageId) || !MODES.includes(mode)) return { error: "This payment stage no longer exists." };
  if ((mode === "percent" || mode === "progress") && (!pct || Number(pct) <= 0)) fields.percent = "Enter a percentage from 0.01 to 100."; if (mode === "amount" && (!amount || Number(amount) <= 0)) fields.amount = "Enter an amount above zero.";
  if (!isDate(on)) fields.on = "Enter the invoice date."; if (!isDate(due)) fields.due = "Enter the due date."; else if (due < on) fields.due = "On or after the invoice date."; if (keep === null) fields.retention = "Enter 0 to 50."; if (title.length < 2) fields.title = "Enter what the invoice is for.";
  if (Object.keys(fields).length) return { fields };
  return onProject(code, async (sql, id, me): Promise<FormState> => {
    const [m] = await sql`select m.amount_due as due, m.amount_due::float8 as whole, coalesce(m.change_id is not null or m.retention is not null, false) as plain, b.retention_pct::float8 as agreed,
        (case ${mode} when 'percent' then round(m.amount_due * ${pct}::numeric / 100, 2) when 'amount' then ${amount}::numeric when 'progress' then round(p.contract_value * ${pct}::numeric / 100, 2) - (select coalesce(sum(i.claimed), 0) from client_invoices i join project_milestones x on x.id = i.milestone_id where i.project_id = p.id and i.status = 'issued' and not i.is_release and x.change_id is null) else m.amount_due end)::text as claim
      from project_milestones m join projects p on p.id = m.project_id, app.billing_of(p.id) b where m.id = ${stageId} and m.project_id = ${id} and m.kind = 'payment'`;
    if (!m) return { error: "This payment stage no longer exists." };
    const claim = Number(m.claim), where = mode === "amount" ? "amount" : "percent";
    if (!(claim > 0)) return { fields: { [where]: mode === "progress" ? "This much of the contract is already claimed. Enter a higher percentage." : "This comes to less than one sen." } };
    if (claim > m.whole) return { fields: { [where]: `That comes to ${rm(claim)}, but this stage has ${rm(m.whole)}.` } };
    const typed = m.plain || Number(keep) === m.agreed ? sql`null` : sql`round(${m.claim}::numeric * ${keep}::numeric / 100, 2)`;
    const [r] = await sql`select app.issue_invoice(${newId(f)}, ${stageId}, ${m.claim}::numeric, ${title}, ${on}, ${due}, ${typed}, ${mode === "progress" ? pct : null}::numeric, ${orNull(text(f, "ref", 60))}, ${orNull(text(f, "note", 500))}) as no`;
    await log(sql, id, me, "invoice.issued", `issued the invoice ${r.no} for ${title}`); return { ok: `${r.no} is issued.` };
  }, { money: true, form: f });
}
export async function voidInvoice(code: string, invoiceId: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason"); if (reason.length < 3) return { fields: { reason: "Say why, for example wrong amount." } }; if (!isUuid(invoiceId)) return { error: "This invoice no longer exists." };
  return onProject(code, async (sql, id, me) => {
    const [i] = await sql`select invoice_no as no from client_invoices where id = ${invoiceId} and project_id = ${id}`; if (!i) return { error: "This invoice no longer exists." };
    await sql`select app.void_invoice(${invoiceId}, ${reason})`; await log(sql, id, me, "invoice.voided", `voided the invoice ${i.no}: ${reason}`); return { ok: `${i.no} is void. The stage can be invoiced again.` };
  }, { money: true, form: f });
}
export async function saveInvoiceRef(code: string, invoiceId: string, _: FormState, f: FormData): Promise<FormState> {
  if (!isUuid(invoiceId)) return { error: "This invoice no longer exists." };
  return onProject(code, async (sql, id) => { if (!(await sql`select 1 from client_invoices where id = ${invoiceId} and project_id = ${id}`).length) return { error: "This invoice no longer exists." }; await sql`select app.set_invoice_ref(${invoiceId}, ${text(f, "ref", 60)})`; return { ok: "Number saved." }; }, { money: true, form: f });
}

// Supplier bills -----------------------------------------------------------------------------------
type B = { id: string; no: string; projectId: string; supplier: string };
const onBill = (f: FormData | null, id: string, work: (sql: Tx, me: string, b: B) => Promise<FormState | void>) => run(f, async (sql, me, demo) => {
  const [b] = isUuid(id) ? await sql`select b.id, b.bill_no as no, b.project_id as "projectId", s.name as supplier from supplier_bills b join suppliers s on s.id = b.supplier_id where b.id = ${id} and b.is_demo = ${demo}` : [];
  return b ? work(sql, me, b as B) : { error: "This bill no longer exists." };
});
export async function recordBill(orderId: string, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, no = text(f, "no", 60), on = text(f, "on"), due = text(f, "due"), keep = text(f, "retention") ? money(text(f, "retention")) : "0", lines: { line: string; amount: string }[] = [];
  for (const k of f.keys()) if (k.startsWith("line:") && isUuid(k.slice(5))) { const t = text(f, k, 30), minus = /^[-−]/.test(t), n = t ? money(t.replace(/^[-−]/, "")) : "0"; if (n === null) fields[k] = "Amount?"; else if (Number(n)) lines.push({ line: k.slice(5), amount: minus ? `-${n}` : n }); }
  if (!no) fields.no = "Enter the number on the bill."; if (!isDate(on)) fields.on = "Enter the date on the bill."; if (!isDate(due)) fields.due = "Enter the due date."; else if (due < on) fields.due = "On or after the bill date."; if (keep === null) fields.retention = "Enter an amount.";
  if (Object.keys(fields).length) return { fields }; if (!lines.length) return { error: "Enter what the supplier billed." };
  if (Number(keep) > 0 && Number(keep) >= lines.reduce((a, l) => a + Number(l.amount), 0)) return { fields: { retention: "This has to be less than the bill." } };
  return run(f, async (sql, me, demo) => {
    const [o] = isUuid(orderId) ? await sql`select o.project_id as id, o.po_no as no, s.name as supplier from purchase_orders o join suppliers s on s.id = o.supplier_id where o.id = ${orderId} and o.is_demo = ${demo}` : []; if (!o) return { error: "This order no longer exists." };
    const [r] = await sql`select app.record_bill(${newId(f)}, ${orderId}, ${no}, ${on}, ${due}, ${sql.json(lines as never)}, ${keep}::numeric, ${orNull(text(f, "reason"))}, ${orNull(text(f, "note", 500))}) as status`;
    await log(sql, o.id, me, "bill.recorded", `recorded the bill ${no} from ${o.supplier}`); return { ok: r.status === "waiting" ? "Recorded. It waits for the Boss before it can be paid." : "Bill recorded. It counts as actual cost now." };
  });
}
export async function decideBill(id: string, yes: boolean, _: FormState, f: FormData): Promise<FormState> {
  const note = text(f, "reason"); if (!yes && note.length < 3) return { fields: { reason: "Say why." } };
  return onBill(f, id, async (sql, me, b) => { await sql`select app.decide_bill(${id}, ${yes}, ${orNull(note)})`; await log(sql, b.projectId, me, "bill.decided", `${yes ? "approved" : "refused"} the bill ${b.no} from ${b.supplier}`); return { ok: yes ? "Approved. Finance can pay it now." : "Refused. Finance is told." }; });
}
export async function voidBill(id: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason"); if (reason.length < 3) return { fields: { reason: "Say why, for example wrong order." } };
  return onBill(f, id, async (sql, me, b) => { await sql`select app.void_bill(${id}, ${reason})`; await log(sql, b.projectId, me, "bill.voided", `voided the bill ${b.no} from ${b.supplier}`); return { ok: "Bill voided." }; });
}
export async function payBill(id: string, _: FormState, f: FormData): Promise<FormState> {
  const fields: Record<string, string> = {}, amount = money(text(f, "amount")), on = text(f, "on"), method = text(f, "method"); if (!amount || Number(amount) <= 0) fields.amount = "Enter an amount above zero."; if (!isDate(on)) fields.on = "Enter the date you paid."; if (!Object.hasOwn(METHODS, method)) fields.method = "Choose how it was paid.";
  if (Object.keys(fields).length) return { fields };
  return onBill(f, id, async (sql, me, b) => { await sql`select app.pay_bill(${newId(f)}, ${id}, ${amount}::numeric, ${on}, ${method}, ${orNull(text(f, "reference", 80))})`; await log(sql, b.projectId, me, "bill.paid", `recorded a payment to ${b.supplier} for ${b.no}`); return { ok: "Payment recorded." }; });
}
export async function voidSupplierPayment(billId: string, id: string, _: FormState, f: FormData): Promise<FormState> {
  const reason = text(f, "reason"); if (reason.length < 3) return { fields: { reason: "Say why, for example the cheque bounced." } }; if (!isUuid(id)) return { error: "This payment no longer exists." };
  return onBill(f, billId, async (sql, me, b) => { if (!(await sql`select 1 from supplier_payments where id = ${id} and bill_id = ${billId}`).length) return { error: "This payment no longer exists." }; await sql`select app.void_supplier_payment(${id}, ${reason})`; await log(sql, b.projectId, me, "bill.payment_voided", `voided a payment to ${b.supplier} for ${b.no}`); return { ok: "Payment voided." }; });
}
export async function releaseRetention(id: string): Promise<FormState> {
  return onBill(null, id, async (sql, me, b) => { await sql`select app.release_bill_retention(${id})`; await log(sql, b.projectId, me, "bill.retention_released", `released the retention on ${b.no} from ${b.supplier}`); return { ok: "Released. It can be paid now." }; });
}
