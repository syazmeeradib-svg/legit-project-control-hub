"use client";
import Link from "next/link";
import { useState } from "react";
import { recordPayment, removeMilestone, saveMilestone, voidReceipt, type FormState } from "@/lib/actions";
import { CAUSES, day, METHODS, PHASES, rm, sen, type ProjectRow, type Tone } from "@/lib/domain";
import type { Milestone, Receipt } from "@/lib/queries";
import type { ProjectBilling } from "@/lib/finance";
import { InvoiceForm, PlanForm, TermsForm, termsText } from "./invoices";
import { Badge, Card, Empty, Icon, Progress } from "./ui";
import { ActionForm, Confirm, Dialog, Field, FormNote, useAction } from "./ui/client";
import { Buttons, options } from "./work-form";

type Run = (f: () => Promise<FormState>, msg?: string) => void;
export function PaymentsCard({ p, today, stages, receipts, canEdit, run, billing }: { billing: ProjectBilling | null; p: ProjectRow; today: string; stages: Milestone[]; receipts: Receipt[]; canEdit: boolean; run: Run }) {
  const [dlg, setDlg] = useState<null | "add" | "plan" | "terms" | { bill: Milestone } | { pay: Milestone } | { edit: Milestone } | { undo: Receipt } | { remove: Milestone }>(null), close = () => setDlg(null);
  const on = <K extends string>(k: K) => (dlg && typeof dlg === "object" && k in dlg ? (dlg as unknown as Record<K, never>)[k] : null);
  const pay = on("pay") as Milestone | null, edit = on("edit") as Milestone | null, undo = on("undo") as Receipt | null, gone = on("remove") as Milestone | null, bill = on("bill") as Milestone | null, canBill = !!billing?.canBill && p.status !== "proposal" && p.status !== "cancelled", sent = new Map(billing?.invoices.filter((i) => i.status === "issued" && i.stageId).map((i) => [i.stageId!, i])), old = billing?.invoices.filter((i) => i.status === "void") ?? [];
  const base = sen(p.paymentsScheduled - p.paymentsChanges), gap = p.contractValue === null ? 0 : sen(p.contractValue - base);
  // Retention gets its date from the handover, so it is not a stage somebody forgot.
  const undated = stages.filter((m) => !m.due && !m.retention && m.received! < m.amount!).length;
  return <Card id="payments" title="Client payments" action={canEdit && <div className="row wrap">{billing && p.contractValue !== null && <button className="btn sm" onClick={() => setDlg("plan")}>Payment plan</button>}<button className="btn sm gold" onClick={() => setDlg("add")}><Icon n="plus" s={16} />Add stage</button></div>}>
    {stages.length === 0 ? <Empty icon="payment" title="No payment stages"><p>Add the stages from the signed quotation, each with its due date.</p></Empty> : <>
      <p className="num"><span className="stat" style={{ fontSize: "2rem" }}>{rm(p.paymentsReceived)}</span> <span className="mute">of {rm(p.paymentsScheduled)}</span></p><div style={{ margin: ".6rem 0" }}><Progress value={p.paymentsScheduled ? Math.round((p.paymentsReceived / p.paymentsScheduled) * 100) : 0} label="Payments collected" /></div>
      {p.paymentsChanges > 0 && <p className="cap num">Includes {rm(p.paymentsChanges)} in approved client changes.</p>}
      {p.contractValue !== null && gap !== 0 && <p className="note t-pending">{gap > 0 ? `${rm(gap)} of the contract value is not in any stage.` : `The stages are ${rm(-gap)} more than the contract value.`}</p>}
      {undated > 0 && <p className="note t-pending" style={{ marginTop: ".5rem" }}>{undated === 1 ? "1 stage has" : `${undated} stages have`} no due date, so nobody is reminded to collect.</p>}
      {billing && p.contractValue !== null && <p className="between wrap cap" style={{ marginTop: ".5rem" }}><span>{termsText(billing.terms)}</span>{billing.canBill && <button className="btn sm ghost" onClick={() => setDlg("terms")}>Invoice terms</button>}</p>}
      <ul className="list">{stages.map((m) => { const inv = sent.get(m.id), left = sen(m.amount! - m.received!), late = left > 0 && !!m.due && m.due < today, tone: Tone = left <= 0 ? "done" : late ? "critical" : m.received! > 0 || (!m.due && !m.retention) ? "pending" : "idle"; return <li key={m.id} className="li pay"><span className="txt"><span className="ttl">{m.title}</span><br /><span className="cap num">{rm(m.amount!)}{m.due ? `, due ${day(m.due, false)}` : ""}{left > 0 && m.received! > 0 && `, ${rm(left)} left`}{inv && <>, <Link className="link" href={`/invoices/${inv.id}`}>{inv.no}</Link></>}</span></span>
        <Badge tone={tone}>{left <= 0 ? "Paid" : late ? "Overdue" : m.received! > 0 ? "Part paid" : m.due ? "Not due" : m.retention ? "Held back" : "No date"}</Badge>{(canEdit || canBill) && <span className="row">{canEdit && !inv && <button className="btn sm ghost" aria-label={`Edit ${m.title}`} onClick={() => setDlg({ edit: m })}>Edit</button>}{canBill && !inv && <button className="btn sm" aria-label={`Invoice ${m.title}`} onClick={() => setDlg({ bill: m })}>Invoice</button>}{canEdit && left > 0 && <button className="btn sm" aria-label={`Record payment for ${m.title}`} onClick={() => setDlg({ pay: m })}>Record</button>}</span>}</li>; })}</ul>
      {receipts.length > 0 && <><h3 style={{ marginTop: "1.25rem" }}>Receipts</h3><ul className="list">{receipts.map((r) => <li key={r.id} className={`li${r.voidedBy ? " void" : ""}`}><span className="txt"><span className="ttl num">{rm(r.amount)}</span> <span className="cap">{r.stage}</span><br /><span className="cap num">{day(r.on)}, {METHODS[r.method as keyof typeof METHODS].toLowerCase()}{r.reference && `, ref ${r.reference}`}, by {r.by}</span>{r.voidedBy && <><br /><span className="cap">Voided by {r.voidedBy}: {r.voidReason}</span></>}</span>{r.voidedBy ? <Badge tone="idle">Void</Badge> : canEdit && <button className="btn sm ghost" aria-label={`Void ${rm(r.amount)} for ${r.stage}`} onClick={() => setDlg({ undo: r })}>Void</button>}</li>)}</ul></>}</>}
    {old.length > 0 && <p className="cap" style={{ marginTop: ".75rem" }}>Voided: {old.map((i, k) => <span key={i.id}>{k > 0 && ", "}<Link className="link num" href={`/invoices/${i.id}`}>{i.no}</Link></span>)}</p>}
    <Dialog open={!!bill} onClose={close} title="Issue invoice">{bill && billing && <InvoiceForm key={bill.id} code={p.code} m={bill} b={billing} today={today} onDone={close} />}</Dialog>
    <Dialog open={dlg === "plan"} onClose={close} title="Payment plan">{dlg === "plan" && billing && <PlanForm code={p.code} b={billing} stages={stages} receipts={receipts} onDone={close} />}</Dialog>
    <Dialog open={dlg === "terms"} onClose={close} title="Invoice terms">{dlg === "terms" && billing && <TermsForm code={p.code} b={billing} onDone={close} />}</Dialog>
    <Dialog open={!!pay} onClose={close} title="Record client payment">{pay && <PayForm code={p.code} m={pay} today={today} onDone={close} />}</Dialog>
    <Dialog open={dlg === "add" || !!edit} onClose={close} title={edit ? "Edit payment stage" : "Add payment stage"}>{(dlg === "add" || edit) && <MilestoneForm key={edit?.id ?? "add"} code={p.code} kind="payment" m={edit ?? undefined} locked={false} onDone={close} onRemove={edit && !edit.changeId && !edit.retention && !receipts.some((r) => r.stageId === edit.id) ? () => setDlg({ remove: edit }) : undefined} />}</Dialog>
    <Dialog open={!!undo} onClose={close} title="Void this receipt?">{undo && <VoidForm code={p.code} r={undo} onDone={close} />}</Dialog>
    <Confirm open={!!gone} title={`Remove ${gone?.title}?`} body="The stage disappears from this project. The removal is recorded in the history." action="Remove stage" onClose={close} onYes={() => gone && run(() => removeMilestone(p.code, gone.id), `${gone.title} is removed.`)} />
  </Card>;
}

/** One form for programme milestones and payment stages. A locked programme also asks why a date moved. */
export function MilestoneForm({ code, kind, m, locked, onDone, onRemove }: { code: string; kind: "programme" | "payment"; m?: Milestone; locked: boolean; onDone: () => void; onRemove?: () => void }) {
  const [s, act, busy] = useAction(saveMilestone.bind(null, code, kind, m?.id ?? null), onDone), e = s?.fields ?? {}, [due, setDue] = useState(m?.due ?? "");
  const pay = kind === "payment", why = !pay && locked && !!m && due !== (m.due ?? "");
  return <ActionForm action={act} pending={busy} className="form" version={m?.version}><FormNote s={s} />
    <Field label={pay ? "Stage" : "Milestone"} name="title" full defaultValue={m?.title} hint={pay ? "For example 30% before installation" : undefined} error={e.title} />
    {pay ? <Field label="Amount (RM)" name="amount" inputMode="decimal" readOnly={!!m?.changeId || !!m?.retention} hint={m?.changeId ? "Set by the client's approval" : m?.retention ? "Held back from earlier claims" : undefined} defaultValue={m?.amount?.toFixed(2) ?? ""} error={e.amount} /> : <Field label="Weight (%)" name="weight" inputMode="numeric" hint="Its share of the progress figure" defaultValue={m?.weight ?? 10} error={e.weight} />}
    {!pay && <Field label="Department" name="phase" as="select" hint="Whose progress this counts towards" defaultValue={m?.phase ?? "site"} error={e.phase}>{options(PHASES)}</Field>}
    <Field label="Due date" name="due" type="date" value={due} onChange={(x: React.ChangeEvent<HTMLInputElement>) => setDue(x.target.value)} error={e.due} />
    {why && <><Field label="Why did it move?" name="cause" as="select" error={e.cause}><option value="">Choose</option>{options(CAUSES)}</Field><Field label="Details" name="note" hint="Optional, for example tile discontinued" maxLength={500} /></>}
    {onRemove && <div className="full"><button type="button" className="btn sm danger" onClick={onRemove}>Remove</button></div>}
    <Buttons onDone={onDone}>{m ? "Save changes" : pay ? "Add stage" : "Add milestone"}</Buttons></ActionForm>;
}
export function PayForm({ code, m, today, onDone }: { code: string; m: Pick<Milestone, "id" | "title" | "amount" | "received">; today: string; onDone: () => void }) {
  const [s, act, busy] = useAction(recordPayment.bind(null, code, m.id), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} /><p className="full">{m.title}. Outstanding: <b className="num">{rm(sen(m.amount! - m.received!))}</b></p>
    <Field label="Amount received (RM)" name="amount" inputMode="decimal" error={e.amount} autoFocus /><Field label="Date received" name="on" type="date" max={today} defaultValue={today} error={e.on} />
    <Field label="Paid by" name="method" as="select" error={e.method}>{options(METHODS)}</Field><Field label="Reference" name="reference" hint="Bank reference or receipt number" maxLength={80} /><Buttons onDone={onDone}>Record payment</Buttons></ActionForm>;
}
function VoidForm({ code, r, onDone }: { code: string; r: Receipt; onDone: () => void }) {
  const [s, act, busy] = useAction(voidReceipt.bind(null, code, r.id), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p><b className="num">{rm(r.amount)}</b> for {r.stage}, received {day(r.on)}. The receipt stays in the list marked void, and the balance goes back up.</p><Field label="Reason" name="reason" hint="For example recorded on the wrong project" maxLength={300} error={s?.fields?.reason} autoFocus /><Buttons onDone={onDone}>Void receipt</Buttons></ActionForm>;
}
