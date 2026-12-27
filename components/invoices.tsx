"use client";
import Link from "next/link";
import { useState } from "react";
import { day, money, rm, sen, type Company } from "@/lib/domain";
import { issueInvoice, replanPayments, saveInvoiceRef, saveTerms, voidInvoice } from "@/lib/finance-actions";
import { claimResult, invoiceState, planTotal, type Billing, type Invoice, type PlanRow, type ProjectBilling, type Terms } from "@/lib/finance";
import type { InvoiceSheet } from "@/lib/finance-queries";
import type { Milestone } from "@/lib/queries";
import { Badge, Empty, Icon } from "./ui";
import { ActionForm, Dialog, Field, FormNote, useAction } from "./ui/client";
import { Pick, useUrlFilters, distinct } from "./ui/filters";
import { Buttons } from "./work-form";

type Change = React.ChangeEvent<HTMLInputElement>;
const n2 = (n: number) => String(n), plus = (d: string, days: number) => new Date(Date.parse(d) + days * 864e5).toISOString().slice(0, 10);
export const termsText = (t: Terms) => `${t.sstOn ? `SST ${t.sstRate}%` : "No SST"}. ${t.retention ? `${t.retention}% retention${t.cap ? `, up to ${t.cap}% of the contract` : ""}, ${t.first}% of it released at handover` : "No retention"}.`;

/** SST and retention, the same fields for the company and for one project. */
export function TermsFields({ t, e }: { t: Terms; e: Record<string, string> }) {
  const [on, setOn] = useState(t.sstOn), [keep, setKeep] = useState(n2(t.retention));
  return <><label className="check full"><input type="checkbox" name="sstOn" checked={on} onChange={(x) => setOn(x.target.checked)} /><span>Charge SST</span></label>
    <div className="full" hidden={!on}><Field label="SST rate (%)" name="sstRate" inputMode="decimal" defaultValue={t.sstRate ? n2(t.sstRate) : ""} hint="Use the rate your accountant gives you. The system does not decide which work carries SST." error={e.sstRate} /></div>
    <Field label="Client retention (% of each claim)" name="retention" inputMode="decimal" value={keep} onChange={(x: Change) => setKeep(x.target.value)} hint="Enter 0 for none" error={e.retention} />
    <div className="full form" hidden={!Number(keep)} style={{ padding: 0 }}><Field label="Stop at (% of the contract)" name="cap" inputMode="decimal" defaultValue={t.cap ?? ""} hint="Optional" error={e.cap} /><Field label="Released at handover (%)" name="first" inputMode="decimal" defaultValue={n2(t.first)} hint="The rest is due after the defect liability period" error={e.first} /></div></>;
}
export function TermsForm({ code, b, onDone }: { code: string; b: ProjectBilling; onDone: () => void }) {
  const [s, act, busy] = useAction(saveTerms.bind(null, code), onDone);
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} /><p className="full mute">{b.saved ? "For this project only. Invoices already issued stay as they are." : "These come from the company settings. Change them here when this client agreed something else."} The contract value and every stage already include SST.</p><TermsFields t={b.terms} e={s?.fields ?? {}} /><Buttons onDone={onDone}>Save terms</Buttons></ActionForm>;
}

/** Stages by name and share. The rows go into the form as one field. */
export function PlanRows({ start, amount, dates, e }: { start: PlanRow[]; amount?: number; dates?: boolean; e: Record<string, string> }) {
  const [rows, setRows] = useState(start), total = planTotal(rows), set = (i: number, v: Partial<PlanRow>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...v } : r)));
  return <div className="full stack" style={{ gap: ".75rem" }}><input type="hidden" name="plan" value={JSON.stringify(rows)} />
    {dates && <div className="row wrap"><button type="button" className="btn sm" onClick={() => setRows(start)}>Company plan</button><button type="button" className="btn sm" onClick={() => setRows([{ title: "Contract balance", pct: "100", due: "" }])}>Claim by progress</button></div>}
    <ol className="plan">{rows.map((r, i) => <li key={i} className={dates ? "dated" : ""}><Field label="Stage" name={`t${i}`} value={r.title} maxLength={120} onChange={(x: Change) => set(i, { title: x.target.value })} error={e[`${i}.title`]} aria-label={`Stage ${i + 1}`} /><Field label="%" name={`p${i}`} inputMode="decimal" value={r.pct} onChange={(x: Change) => set(i, { pct: x.target.value })} hint={amount ? rm(sen((amount * (Number(r.pct) || 0)) / 100)) : undefined} error={e[`${i}.pct`]} aria-label={`Percentage of stage ${i + 1}`} />
      {dates && <Field label="Due" name={`d${i}`} type="date" value={r.due ?? ""} onChange={(x: Change) => set(i, { due: x.target.value })} error={e[`${i}.due`]} aria-label={`Due date of stage ${i + 1}`} />}
      <button type="button" className="icon" aria-label={`Remove stage ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, k) => k !== i))}><Icon n="close" s={18} /></button></li>)}</ol>
    <div className="between wrap"><button type="button" className="btn sm" disabled={rows.length >= 12} onClick={() => setRows([...rows, { title: "", pct: total < 100 ? n2(sen(100 - total)) : "", due: "" }])}><Icon n="plus" s={16} />Add stage</button><b className="num" style={total === 100 ? undefined : { color: "var(--critical)" }} role="status">{total}% of 100%</b></div>{e.plan && <p className="note t-critical" role="alert">{e.plan}</p>}</div>;
}
export function PlanForm({ code, b, stages, receipts, onDone }: { code: string; b: ProjectBilling; stages: Milestone[]; receipts: { stageId: string }[]; onDone: () => void }) {
  const [s, act, busy] = useAction(replanPayments.bind(null, code), onDone), live = new Set(b.invoices.filter((i) => i.status === "issued").map((i) => i.stageId)), paid = new Set(receipts.map((r) => r.stageId));
  const base = stages.filter((m) => !m.changeId), kept = sen(base.filter((m) => m.retention || live.has(m.id) || paid.has(m.id)).reduce((a, m) => a + m.amount!, 0)), left = sen((b.contract ?? 0) - kept);
  if (left < 1) return <p>Everything in this contract is already invoiced or paid, so there is nothing left to plan.</p>;
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s?.fields?.plan ? null : s} /><p className="full">Plans <b className="num">{rm(left)}</b>{kept > 0 ? `. The ${rm(kept)} already invoiced, paid or held back stays as it is.` : ", the whole contract."} This replaces the stages that are not invoiced yet. Client changes stay separate.</p>
    <PlanRows start={b.plan.map((p) => ({ title: p.title, pct: n2(p.pct), due: "" }))} amount={left} dates e={s?.fields ?? {}} /><Buttons onDone={onDone}>Save payment plan</Buttons></ActionForm>;
}

type Mode = "all" | "percent" | "amount" | "progress";
export function InvoiceForm({ code, m, b, today, onDone }: { code: string; m: Milestone; b: ProjectBilling; today: string; onDone: () => void }) {
  const [s, act, busy] = useAction(issueInvoice.bind(null, code, m.id), onDone), e = s?.fields ?? {}, plain = !!m.changeId || !!m.retention, t = b.terms, claims = b.invoices.filter((i) => i.donePct !== null && i.status === "issued").length;
  const [mode, setMode] = useState<Mode>(claims || m.title === "Contract balance" ? "progress" : "all"), [pct, setPct] = useState(""), [amount, setAmount] = useState(""), [keep, setKeep] = useState(n2(t.retention)), [on, setOn] = useState(today), [due, setDue] = useState(plus(today, b.days)), [title, setTitle] = useState(claims || m.title === "Contract balance" ? `Progress claim no. ${claims + 1}` : m.title);
  const claim = mode === "all" ? m.amount! : mode === "amount" ? Number(money(amount) ?? 0) : mode === "percent" ? sen((m.amount! * (Number(pct) || 0)) / 100) : sen(sen(((b.contract ?? 0) * (Number(pct) || 0)) / 100) - b.claimed), over = claim > m.amount!, r = claimResult(claim, Number(keep) || 0, b, plain), ok = claim > 0 && !over;
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} />
    {!plain && <div className="full"><div className="seg wrap" role="group" aria-label="How much to claim">{([["all", "Whole stage"], ["percent", "% of stage"], ["amount", "Amount"], ["progress", "Work done"]] as [Mode, string][]).map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}</div></div>}<input type="hidden" name="mode" value={mode} />
    {(mode === "percent" || mode === "progress") && <Field label={mode === "progress" ? "Contract work done so far (%)" : "Share of this stage (%)"} name="percent" full inputMode="decimal" value={pct} onChange={(x: Change) => setPct(x.target.value)} hint={mode === "progress" ? `All work up to today, not only this month. ${b.claimed > 0 ? `${rm(b.claimed)} was claimed before, ${sen((b.claimed / (b.contract || 1)) * 100).toFixed(1)}%.` : "Nothing was claimed before."}` : `The stage is ${rm(m.amount!)}`} error={e.percent} />}
    {mode === "amount" && <Field label="Amount to claim (RM)" name="amount" full inputMode="decimal" value={amount} onChange={(x: Change) => setAmount(x.target.value)} hint={`SST included. The stage is ${rm(m.amount!)}`} error={e.amount} />}
    <Field label="Invoice for" name="title" full maxLength={160} value={title} onChange={(x: Change) => setTitle(x.target.value)} error={e.title} />
    <Field label="Invoice date" name="on" type="date" max={today} value={on} onChange={(x: Change) => { setOn(x.target.value); if (x.target.value) setDue(plus(x.target.value, b.days)); }} error={e.on} /><Field label="Payment due" name="due" type="date" value={due} onChange={(x: Change) => setDue(x.target.value)} error={e.due} />
    {!plain && <Field label="Retention (%)" name="retention" inputMode="decimal" value={keep} onChange={(x: Change) => setKeep(x.target.value)} hint={t.retention ? `Agreed ${t.retention}%` : "None agreed"} error={e.retention} />}<Field label="Accounting or e-Invoice number" name="ref" maxLength={60} hint="Optional. You can add it later" />
    <Field label="Note on the invoice" name="note" full maxLength={500} />
    <dl className="sums full" aria-live="polite"><div><dt>Claim</dt><dd className="num">{ok ? rm(claim) : "–"}</dd></div>{ok && r.retention > 0 && <div><dt>Held back{r.capped ? ", limit reached" : ""}</dt><dd className="num">−{rm(r.retention)}</dd></div>}<div className="tot"><dt>Invoice total</dt><dd className="num">{ok ? rm(r.total) : "–"}</dd></div>{t.sstOn && ok && <div><dt>Of which SST {t.sstRate}%</dt><dd className="num">{rm(r.sst)}</dd></div>}</dl>
    {over && <p className="note t-critical full" role="status">{rm(claim)} is more than this stage, {rm(m.amount!)}.</p>}{ok && claim < m.amount! && <p className="cap full">The other {rm(sen(m.amount! - claim))} stays as its own stage, to invoice later.</p>}
    <Buttons onDone={onDone}>Issue invoice</Buttons></ActionForm>;
}
export function VoidInvoiceForm({ i, onDone }: { i: Pick<Invoice, "id" | "no" | "projectCode" | "received" | "retention">; onDone: () => void }) {
  const [s, act, busy] = useAction(voidInvoice.bind(null, i.projectCode, i.id), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p>{i.no} stays in the list marked void, and its number is not used again.{i.retention > 0 && ` The ${rm(i.retention)} held back returns to the stage.`}{i.received > 0 && ` The ${rm(i.received)} already received stays on the stage.`} If it was sent to the client or as an e-Invoice, cancel it there yourself.</p><Field label="Reason" name="reason" maxLength={300} hint="For example wrong amount" error={s?.fields?.reason} autoFocus /><Buttons onDone={onDone}>Void invoice</Buttons></ActionForm>;
}

export function InvoiceTable({ rows, today, showProject = true }: { rows: Invoice[]; today: string; showProject?: boolean }) {
  return <table className="table"><thead><tr><th>Invoice</th>{showProject && <th>Project</th>}<th>Due</th><th className="r">Total</th><th className="r">Received</th><th>Status</th></tr></thead><tbody>{rows.map((i) => { const [label, tone] = invoiceState(i, today); return <tr key={i.id} className={i.status === "void" ? "void" : ""}><td><Link className="t num" href={`/invoices/${i.id}`}>{i.no}</Link><div className="cap">{i.title}</div></td>{showProject && <td>{i.projectName}<div className="cap num">{i.projectCode}</div></td>}<td data-l="Due:">{day(i.dueOn, false)}</td><td className="r" data-l="Total:"><b>{rm(i.total)}</b>{i.retention > 0 && <div className="cap">{rm(i.retention)} held back</div>}</td><td className="r" data-l="Received:">{rm(i.received)}</td><td><Badge tone={tone}>{label}</Badge></td></tr>; })}</tbody></table>;
}
const NONE = { client: "", state: "" };
export function InvoiceList({ rows, today }: { rows: Invoice[]; today: string }) {
  const [f, setF] = useUrlFilters(NONE), state = (i: Invoice) => invoiceState(i, today)[0], shown = rows.filter((i) => (!f.client || i.projectCode === f.client) && (!f.state || state(i) === f.state));
  if (!rows.length) return <Empty icon="docs" title="No invoices yet"><p>Open a project, then issue an invoice from one of its payment stages.</p></Empty>;
  return <><div className="row wrap filters tools"><Pick label="Any project" value={f.client} options={distinct(rows, (r) => [r.projectCode, r.projectName])} onChange={(client) => setF({ ...f, client })} /><Pick label="Any status" value={f.state} options={distinct(rows, (r) => [state(r), state(r)])} onChange={(s) => setF({ ...f, state: s })} /><span className="cap" role="status">{shown.length} of {rows.length}</span></div>
    {shown.length ? <InvoiceTable rows={shown} today={today} /> : <Empty title="Nothing matches these filters"><button type="button" className="btn" onClick={() => setF(NONE)}>Clear filters</button></Empty>}</>;
}

/** One invoice. On paper only the sheet is printed. */
export function InvoicePage({ i, today, company: c, billing: s, demo, canBill }: { i: InvoiceSheet; today: string; company: Company; billing: Pick<Billing, "sstNo" | "bank">; demo: boolean; canBill: boolean }) {
  const [dlg, setDlg] = useState<null | "void" | "ref">(null), close = () => setDlg(null), [label, tone] = invoiceState(i, today), mark = [i.status === "void" && "VOID", demo && "DEMO, NOT A REAL INVOICE"].filter(Boolean).join(". ");
  return <><section className="card po quo inv" data-company={c.legalName ?? c.name}><div className="stack">
    <div className="between wrap"><div><h1 className="row wrap">{i.no}<Badge tone={tone}>{label}</Badge></h1><p className="onlyprint cap">{[c.registrationNo && `Reg. no. ${c.registrationNo}`, i.sst > 0 && s.sstNo && `SST no. ${s.sstNo}`, c.address, c.phone, c.email].filter(Boolean).join(", ")}</p></div>
      <div className="row wrap noprint">{canBill && i.status === "issued" && <button className="btn sm danger" onClick={() => setDlg("void")}>Void</button>}{canBill && <button className="btn sm" onClick={() => setDlg("ref")}>{i.ref ? "Change e-Invoice number" : "Add e-Invoice number"}</button>}<button className="btn sm pri" onClick={() => print()}>Print or save PDF</button></div></div>
    {mark && <b className="onlyprint">{mark}</b>}{i.status === "void" && <p className="note t-idle">Voided by {i.voidedBy}: {i.voidReason}</p>}
    <dl className="facts">{([["Bill to", i.client], ["Project", i.projectName], ["Site", i.location], ["Invoice date", day(i.issuedOn)], ["Payment due", day(i.dueOn)], ...(i.quotationRef ? [["Quotation", i.quotationRef]] : []), ...(i.ref ? [["Accounting or e-Invoice no.", i.ref]] : [])] as [string, string][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    <table className="table"><thead><tr><th>Description</th><th className="r">Amount</th></tr></thead><tbody><tr><td><b>{i.title}</b>{i.donePct !== null && <div className="cap">Work done up to {i.donePct}% of the contract, less earlier claims</div>}</td><td className="r">{rm(i.claimed)}</td></tr>{i.retention > 0 && <tr><td>Less retention held by the client</td><td className="r">−{rm(i.retention)}</td></tr>}</tbody>
      <tfoot>{i.sst > 0 && <><tr><th className="r">Before SST</th><td className="r">{rm(sen(i.total - i.sst))}</td></tr><tr><th className="r">SST {i.sstRate}%</th><td className="r">{rm(i.sst)}</td></tr></>}<tr><th className="r">Total to pay</th><td className="r"><b className="money">{rm(i.total)}</b></td></tr></tfoot></table>
    {i.contract !== null && <p className="cap num">Contract {rm(i.contract)}. Claimed up to this invoice {rm(i.toDate)}, {sen((i.toDate / i.contract) * 100).toFixed(1)}%.{i.heldToDate > 0 && ` Retention held ${rm(i.heldToDate)}.`}</p>}
    {(i.note || s.bank) && <div className="twocol">{s.bank && <div><h3>Pay to</h3><p className="notes">{s.bank}</p></div>}{i.note && <div><h3>Note</h3><p className="notes">{i.note}</p></div>}</div>}
    <p className="cap noprint">Issued by {i.by}. {i.received > 0 && i.status === "issued" && `${rm(i.received)} received so far. `}This system does not send e-Invoices to LHDN. Submit it through MyInvois or your accounting software, then add the number here.</p></div></section>
    <Dialog open={dlg === "void"} onClose={close} title={`Void ${i.no}?`}>{dlg === "void" && <VoidInvoiceForm i={i} onDone={close} />}</Dialog><Dialog open={dlg === "ref"} onClose={close} title="Accounting or e-Invoice number">{dlg === "ref" && <RefForm i={i} onDone={close} />}</Dialog></>;
}
function RefForm({ i, onDone }: { i: Invoice; onDone: () => void }) {
  const [s, act, busy] = useAction(saveInvoiceRef.bind(null, i.projectCode, i.id), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><Field label="Number" name="ref" maxLength={60} defaultValue={i.ref ?? ""} hint="Printed on the invoice" autoFocus /><Buttons onDone={onDone}>Save</Buttons></ActionForm>;
}
