"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { FormState } from "@/lib/actions";
import { day, METHODS, money, rm, sen, type PoLine, type PurchaseRow } from "@/lib/domain";
import { decideBill, payBill, recordBill, releaseRetention, voidBill, voidSupplierPayment } from "@/lib/finance-actions";
import { billState, BILL_STATES, held, type Bill, type SupplierPayment } from "@/lib/finance";
import type { Unbilled } from "@/lib/finance-queries";
import { Badge, Card, Empty, Icon } from "./ui";
import { ActionForm, Confirm, Dialog, Field, FormNote, useAction, useReport, safely } from "./ui/client";
import { distinct, Pick, useUrlFilters } from "./ui/filters";
import { Buttons, options } from "./work-form";

type Change = React.ChangeEvent<HTMLInputElement>;
type Me = { bill: boolean; approve: boolean };
type Dlg = null | { pay: Bill } | { void: Bill } | { yes: Bill } | { no: Bill } | { undo: [Bill, SupplierPayment] } | { release: Bill };

/** Bills with the step each one waits for. The database decides again who may take it. */
export function BillRows({ rows, today, me, project = true }: { rows: Bill[]; today: string; me: Me; project?: boolean }) {
  const [dlg, setDlg] = useState<Dlg>(null), close = () => setDlg(null), [, start] = useTransition(), report = useReport(), at = <T,>(k: string) => (dlg && k in dlg ? (dlg as Record<string, unknown>)[k] as T : null);
  const pay = at<Bill>("pay"), gone = at<Bill>("void"), yes = at<Bill>("yes"), no = at<Bill>("no"), undo = at<[Bill, SupplierPayment]>("undo"), free = at<Bill>("release");
  return <><ul className="list bills">{rows.map((b) => { const st = billState(b, today), [label, tone] = BILL_STATES[st], keep = held(b), closed = st === "void"; return <li key={b.id} className={`li${closed ? " void" : ""}`}><div className="txt"><p><b>{b.no}</b>, {b.supplier}</p>
      <p className="cap num">{project && <>{b.projectName}, </>}<Link className="link" href={`/procurement/${b.poId}`}>{b.poNo}</Link>, billed {day(b.billedOn, false)}, due {day(b.dueOn, false)}</p>
      {b.paid > 0 && st !== "paid" && <p className="cap num">{rm(b.paid)} paid, {rm(b.balance)} left</p>}{keep > 0 && <p className="cap num">{rm(keep)} held back as retention</p>}{b.releasedOn && b.retention > 0 && <p className="cap num">Retention of {rm(b.retention)} released {day(b.releasedOn, false)}</p>}
      {b.mismatch && !closed && <p className={st === "waiting" ? "note t-pending" : "cap"}>{b.mismatch}. {b.reason && `${b.by}: ${b.reason}. `}{b.approvedBy && `Approved by ${b.approvedBy}${b.approvedFor ? ` for ${b.approvedFor}` : ""}.`}</p>}{b.note && <p className="cap">{b.note}</p>}{closed && <p className="cap">Voided by {b.voidedBy}: {b.voidReason}</p>}
      {b.payments.length > 0 && <ul className="pays">{b.payments.map((p) => <li key={p.id} className={p.voidedBy ? "void" : ""}><span className="cap num">Paid {rm(p.amount)} on {day(p.on, false)}, {METHODS[p.method].toLowerCase()}{p.reference && `, ref ${p.reference}`}{p.voidedBy && `. Voided by ${p.voidedBy}: ${p.voidReason}`}</span>{me.bill && !p.voidedBy && <button className="btn sm ghost" aria-label={`Void the payment of ${rm(p.amount)} for ${b.no}`} onClick={() => setDlg({ undo: [b, p] })}>Void</button>}</li>)}</ul>}</div>
      <div className="amt"><b className="num">{rm(b.total)}</b><Badge tone={tone}>{label}</Badge></div>
      <div className="row wrap acts">{b.waits && <><button className="btn sm pri" onClick={() => setDlg({ yes: b })}>Approve</button><button className="btn sm" onClick={() => setDlg({ no: b })}>Refuse</button></>}{me.bill && b.balance > 0 && <button className="btn sm gold" aria-label={`Pay ${b.no}`} onClick={() => setDlg({ pay: b })}>Record payment</button>}{me.bill && keep > 0 && <button className="btn sm" onClick={() => setDlg({ release: b })}>Release retention</button>}{me.bill && !closed && b.paid === 0 && <button className="btn sm ghost" aria-label={`Void the bill ${b.no}`} onClick={() => setDlg({ void: b })}>Void</button>}</div></li>; })}</ul>
    <Dialog open={!!pay} onClose={close} title="Record payment to supplier">{pay && <PayBillForm b={pay} today={today} onDone={close} />}</Dialog>
    <Dialog open={!!gone} onClose={close} title="Void this bill?">{gone && <Why action={voidBill.bind(null, gone.id)} text={`${gone.no} from ${gone.supplier}, ${rm(gone.total)}. It stops counting as actual cost and stays in the list marked void.`} hint="For example wrong order" yes="Void bill" onDone={close} />}</Dialog>
    <Dialog open={!!no} onClose={close} title="Refuse this bill?">{no && <Why action={decideBill.bind(null, no.id, false)} text={`${no.no} from ${no.supplier}, ${rm(no.total)}. ${no.mismatch}.`} hint={`${no.by} reads this`} yes="Refuse bill" onDone={close} />}</Dialog>
    <Dialog open={!!yes} onClose={close} title="Approve this bill?">{yes && <YesForm b={yes} onDone={close} />}</Dialog>
    <Dialog open={!!undo} onClose={close} title="Void this payment?">{undo && <Why action={voidSupplierPayment.bind(null, undo[0].id, undo[1].id)} text={`${rm(undo[1].amount)} paid on ${day(undo[1].on)} for ${undo[0].no}. The bill becomes unpaid by that much.`} hint="For example the cheque bounced" yes="Void payment" onDone={close} />}</Dialog>
    <Confirm open={!!free} title="Release the retention?" body={free ? `${rm(free.retention)} on ${free.no} from ${free.supplier} becomes payable. Do this after the work is handed over or the defect period ends.` : ""} action="Release" tone="pri" onClose={close} onYes={() => free && start(async () => report(await safely(() => releaseRetention(free.id))))} /></>;
}
function Why({ action, text, hint, yes, onDone }: { action: (s: FormState, f: FormData) => Promise<FormState>; text: string; hint: string; yes: string; onDone: () => void }) {
  const [s, act, busy] = useAction(action, onDone); return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p>{text}</p><Field label="Reason" name="reason" maxLength={300} hint={hint} error={s?.fields?.reason} autoFocus /><Buttons onDone={onDone}>{yes}</Buttons></ActionForm>;
}
function YesForm({ b, onDone }: { b: Bill; onDone: () => void }) {
  const [s, act, busy] = useAction(decideBill.bind(null, b.id, true), onDone); return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p><b className="num">{rm(b.total)}</b>, {b.no} from {b.supplier}. This is {b.mismatch}.</p><p className="note t-pending">{b.by}: {b.reason}</p><Buttons onDone={onDone}>Approve bill</Buttons></ActionForm>;
}
function PayBillForm({ b, today, onDone }: { b: Bill; today: string; onDone: () => void }) {
  const [s, act, busy] = useAction(payBill.bind(null, b.id), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} /><p className="full">{b.no} from {b.supplier}. To pay: <b className="num">{rm(b.balance)}</b></p><Field label="Amount paid (RM)" name="amount" inputMode="decimal" defaultValue={b.balance.toFixed(2)} error={e.amount} autoFocus /><Field label="Date paid" name="on" type="date" max={today} defaultValue={today} error={e.on} />
    <Field label="Paid by" name="method" as="select" error={e.method}>{options(METHODS)}</Field><Field label="Reference" name="reference" hint="Bank reference or cheque number" maxLength={80} /><p className="cap full">This records a payment you already made. It does not move money.</p><Buttons onDone={onDone}>Record payment</Buttons></ActionForm>;
}

/** The bills of one order, and the form to record the next one. */
export function OrderBills({ o, lines, rows, today, me, retention }: { o: PurchaseRow; lines: PoLine[]; rows: Bill[]; today: string; me: Me; retention: number }) {
  const [open, setOpen] = useState(false), order = sen(lines.reduce((a, l) => a + l.total, 0)), billed = sen(rows.filter((b) => b.status !== "void").reduce((a, b) => a + b.total, 0)), left = sen(order - billed);
  return <div className="noprint"><Card id="bills" title="Supplier bills" action={me.bill && <button className="btn sm gold" onClick={() => setOpen(true)}><Icon n="plus" s={16} />Record bill</button>}>
    <p className="cap num" style={{ marginBottom: ".5rem" }}>{billed ? `${rm(billed)} billed of ${rm(order)}. ${left > 0 ? `${rm(left)} still to come.` : left < 0 ? `${rm(-left)} more than the order.` : "Billed in full."}` : `Nothing billed yet. The order is ${rm(order)}.`}</p>
    {rows.length > 0 && <BillRows rows={rows} today={today} me={me} project={false} />}<Dialog open={open} onClose={() => setOpen(false)} title="Record supplier bill">{open && <BillForm o={o} lines={lines} rows={rows} today={today} retention={o.kind === "subcontract" ? retention : 0} onDone={() => setOpen(false)} />}</Dialog></Card></div>;
}
function BillForm({ o, lines, rows, today, retention, onDone }: { o: PurchaseRow; lines: PoLine[]; rows: Bill[]; today: string; retention: number; onDone: () => void }) {
  const [s, act, busy] = useAction(recordBill.bind(null, o.id), onDone), e = s?.fields ?? {}, waiting = rows.some((b) => b.status === "waiting");
  // What has arrived and is not billed yet: the usual bill.
  const next = (l: PoLine) => sen((l.adjustment || o.kind !== "supply" ? l.total : sen((l.total * l.accepted) / l.qty)) - l.billed), [vals, setVals] = useState(() => lines.map((l) => { const n = next(l); return n && (n > 0 || l.total < 0) ? n.toFixed(2) : ""; })), num = (t: string) => { const n = Number(money(t.replace(/^[-−]/, "")) ?? 0); return /^[-−]/.test(t.trim()) ? -n : n; }, total = sen(vals.reduce((a, v) => a + num(v), 0));
  const [on, setOn] = useState(today), [due, setDue] = useState(new Date(Date.parse(today) + 30 * 864e5).toISOString().slice(0, 10)), [keep, setKeep] = useState<string | null>(null), auto = retention && total > 0 ? sen((total * retention) / 100).toFixed(2) : "";
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} />{waiting && <p className="note t-pending full">A bill on this order still waits for approval. Check that this is not the same one.</p>}
    <Field label="Bill number" name="no" maxLength={60} full hint={`As printed by ${o.supplier}`} error={e.no} autoFocus /><Field label="Bill date" name="on" type="date" max={today} value={on} onChange={(x: Change) => setOn(x.target.value)} error={e.on} /><Field label="Pay by" name="due" type="date" value={due} onChange={(x: Change) => setDue(x.target.value)} error={e.due} />
    <fieldset className="full lines"><legend>Billed for each item (RM), SST included</legend>{lines.map((l, i) => <div key={l.id}><span>{l.description}<br /><span className="cap num">{rm(l.total)} ordered{l.billed ? `, ${rm(l.billed)} billed` : ""}{o.kind === "supply" && !l.adjustment && `, ${l.accepted} of ${l.qty} ${l.unit} arrived`}</span></span><Field label="Amount" name={`line:${l.id}`} inputMode="decimal" value={vals[i]} onChange={(x: Change) => setVals(vals.map((v, k) => (k === i ? x.target.value : v)))} error={e[`line:${l.id}`]} aria-label={`Billed for ${l.description}`} /></div>)}</fieldset>
    <Field label="Retention held back (RM)" name="retention" inputMode="decimal" value={keep ?? auto} onChange={(x: Change) => setKeep(x.target.value)} hint={retention ? `Company setting ${retention}%. Paid when you release it` : "Optional. Paid when you release it"} error={e.retention} /><Field label="Note" name="note" maxLength={500} />
    <dl className="sums full"><div className="tot"><dt>Bill total</dt><dd className="num">{rm(total)}</dd></div></dl>{e.reason && <Field label="Why does it differ?" name="reason" full maxLength={300} error={e.reason} autoFocus />}<Buttons onDone={onDone}>{e.reason ? "Send to the Boss" : "Record bill"}</Buttons></ActionForm>;
}

const NONE = { project: "", supplier: "", state: "" };
export function BillsPage({ rows, open, today, me }: { rows: Bill[]; open: Unbilled[]; today: string; me: Me }) {
  const [f, setF] = useUrlFilters(NONE), state = (b: Bill) => billState(b, today), shown = rows.filter((b) => (!f.project || b.projectCode === f.project) && (!f.supplier || b.supplier === f.supplier) && (f.state ? state(b) === f.state : true)), sum = (list: Bill[], v: (b: Bill) => number) => sen(list.reduce((a, b) => a + v(b), 0)), late = rows.filter((b) => state(b) === "overdue"), week = new Date(Date.parse(today) + 7 * 864e5).toISOString().slice(0, 10), soon = rows.filter((b) => state(b) === "due" && b.dueOn <= week), [all, setAll] = useState(false), first = shown.slice(0, all ? undefined : 60);
  return <div className="stack"><section className="card"><div className="figs"><div><span className="cap">To pay</span><b className="stat num">{rm(sum(rows, (b) => b.balance))}</b></div><div className={late.length ? "bad" : ""}><span className="cap">Overdue</span><b className="stat num">{rm(sum(late, (b) => b.balance))}</b></div><div><span className="cap">Due in 7 days</span><b className="stat num">{rm(sum(soon, (b) => b.balance))}</b></div><div><span className="cap">Retention held</span><b className="stat num">{rm(sum(rows, held))}</b></div></div></section>
    <Card title="Bills">{rows.length ? <><div className="row wrap filters tools"><Pick label="Any project" value={f.project} options={distinct(rows, (r) => [r.projectCode, r.projectName])} onChange={(project) => setF({ ...f, project })} /><Pick label="Any supplier" value={f.supplier} options={distinct(rows, (r) => [r.supplier, r.supplier])} onChange={(supplier) => setF({ ...f, supplier })} /><Pick label="Any status" value={f.state} options={Object.entries(BILL_STATES).map(([k, [l]]) => [k, l])} onChange={(s) => setF({ ...f, state: s })} /><span className="cap" role="status">{shown.length} of {rows.length}</span></div>
      {shown.length ? <><BillRows rows={first} today={today} me={me} />{first.length < shown.length && <button className="btn" onClick={() => setAll(true)}>Show all {shown.length}</button>}</> : <Empty title="Nothing matches these filters"><button type="button" className="btn" onClick={() => setF(NONE)}>Clear filters</button></Empty>}</> : <Empty icon="docs" title="No supplier bills yet"><p>Open an order below to record the bill for it.</p></Empty>}</Card>
    <Card title="Orders not billed in full">{open.length ? <table className="table"><thead><tr><th>Order</th><th>Supplier</th><th>Project</th><th className="r">Still to bill</th></tr></thead><tbody>{open.map((o) => <tr key={o.id}><td><Link className="t num" href={`/procurement/${o.id}#bills`}>{o.no}</Link></td><td data-l="Supplier:">{o.supplier}</td><td>{o.projectName}<div className="cap num">{o.projectCode}</div></td><td className="r" data-l="Still to bill:">{rm(o.left)}</td></tr>)}</tbody></table> : <Empty title="Every order is billed in full" />}</Card></div>;
}
