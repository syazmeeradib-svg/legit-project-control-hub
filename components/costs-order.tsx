"use client";
import Link from "next/link";
import { useContext, useState, useTransition } from "react";
import type { FormState } from "@/lib/actions";
import { adjustOrder, cancelOrder, closeOrder, deleteDraft, moveDelivery, receiveGoods, voidDelivery } from "@/lib/cost-actions";
import { day, PO_KINDS, PO_STATES, poState, qty, rm, sen, type DeliveryRow, type PoLine, type PurchaseRow, type RequestRow, type ReturnRow, type Supplier } from "@/lib/domain";
import { reportDamage } from "@/lib/purchase-actions";
import type { Bill } from "@/lib/finance";
import { OrderBills } from "./bills";
import { Workspace } from "./costs-budget";
import { Badge, Card, Empty, Icon } from "./ui";
import { ActionForm, Confirm, Dialog, Field, FormNote, safely, Session, useAction, useToast } from "./ui/client";
import { ReturnList } from "./purchase-board";
import { Buttons } from "./work-form";

type Props = { data: { order: PurchaseRow; today: string; lines: PoLine[]; deliveries: DeliveryRow[]; supplier: Pick<Supplier, "name" | "contact" | "phone" | "email" | "terms">; location: string }; approval: { first: (RequestRow & { how: string | null; reviewedBy: string | null }) | null; increases: RequestRow[] }; returns: ReturnRow[]; bills: { rows: Bill[]; retention: number } | null; canBill: boolean; boss: boolean; see: boolean; buy: boolean; edit: boolean; me: string; workspace: string };
export function OrderDetail({ data, approval, returns, bills, canBill, boss, see, buy, edit, me, workspace }: Props) {
  const { order: o, today, lines, deliveries, supplier: s, location } = data, st = poState(o, today), [label, tone] = PO_STATES[st];
  const [dlg, setDlg] = useState<null | "receive" | "cancel" | "close" | "adjust" | "move" | "delete" | { undo: DeliveryRow } | { broken: DeliveryRow }>(null), close = () => setDlg(null), undo = dlg && typeof dlg === "object" && "undo" in dlg ? dlg.undo : null, broken = dlg && typeof dlg === "object" && "broken" in dlg ? dlg.broken : null, first = approval.first, rising = approval.increases.filter((r) => ["review", "approval", "approved"].includes(r.status));
  const { company } = useContext(Session), [msg, setMsg] = useState<FormState>(null), [busy, start] = useTransition(), toast = useToast(), run = (f: () => Promise<FormState>) => start(async () => { const r = await safely(f); setMsg(r?.error ? r : null); if (r?.ok) toast(r.ok); });
  const items = lines.filter((l) => !l.adjustment), total = sen(lines.reduce((a, l) => a + l.total, 0)), committed = sen(lines.reduce((a, l) => a + l.committed, 0)), live = deliveries.some((d) => !d.voidedBy);
  // What a short close would leave out, worked out the same way the database does it.
  const kept = sen(lines.reduce((a, l) => a + (l.adjustment || o.kind !== "supply" ? l.total : sen((l.total * l.accepted) / l.qty)), 0)), open = o.status === "issued", more = open && o.kind === "supply" && st !== "delivered";
  return <div className="stack">
    <section className="card po" data-company={company}><div className="stack">
      <div className="row wrap"><span className="num mute">{o.no ?? "Draft order"}</span><Badge tone={tone}>{label}</Badge><span className="cap">{PO_KINDS[o.kind]}</span>{(o.status === "cancelled" || workspace === "demo") && <b className="onlyprint">{o.status === "cancelled" ? "CANCELLED" : "DEMO, NOT A REAL ORDER"}</b>}</div>
      <div className="between wrap"><h1>{s.name}</h1><div className="row wrap noprint">
        {more && edit && <button className="btn pri" onClick={() => setDlg("receive")}>Record delivery</button>}
        {see && o.status !== "draft" && o.kind !== "direct" && <button className="btn" onClick={() => print()}>Print or save PDF</button>}</div></div>
      <dl className="facts">{([["Project", o.projectName], ["Deliver to", location], [o.kind === "subcontract" ? "Finish by" : "Expected", o.kind === "direct" ? "Already bought" : day(o.expected)], ["Issued", o.issuedOn ? `${day(o.issuedOn)} by ${o.issuedBy ?? "a former member"}` : "Not yet"], ...(o.receiptRef ? [["Receipt", o.receiptRef]] : []), ...(s.contact || s.phone ? [["Contact", [s.contact, s.phone].filter(Boolean).join(", ")]] : []), ...(s.terms ? [["Terms", s.terms]] : [])] as [string, string][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {o.notes && <p style={{ whiteSpace: "pre-wrap", maxWidth: "75ch" }}>{o.notes}</p>}
      <div className="noprint stack" style={{ gap: ".5rem" }}>{first ? <p className="cap">From <Link className="link" href={`/procurement/requests/${first.id}`}>{first.no}</Link>, asked by {first.requestedBy}{first.reviewedBy && `, reviewed by ${first.reviewedBy}`}{first.how === "limit" ? ", within the small purchase limit" : first.approvedBy && `, approved by ${first.approvedBy}${first.approvedFor ? ` for ${first.approvedFor}` : ""}`}.</p> : o.status === "draft" ? <p className="note t-pending">This draft is from before purchases needed approval, so it cannot be issued. Delete it and make a request.</p> : <p className="cap">Issued before purchases needed approval.</p>}
        {rising.map((r) => <p key={r.id} className="note t-progress">A price increase{r.amount !== null && ` of ${rm(r.amount)}`} is on its way: <Link className="link" href={`/procurement/requests/${r.id}`}>{r.no}</Link></p>)}
        {o.overReason && <p className="note t-pending">Issued over budget: {o.overReason}</p>}{o.cancelReason && <p className="note t-idle">Cancelled: {o.cancelReason}</p>}
        {o.expected && o.milestoneDue && o.expected > o.milestoneDue && open && st !== "delivered" && <p className="note t-pending">Expected after the milestone {o.milestone}, due {day(o.milestoneDue)}.</p>}
        <p className="cap"><Link className="link" href={see ? `/projects/${o.projectCode}/costs` : `/projects/${o.projectCode}`}>Open project</Link>{o.task && <> Covers the work item {o.task}.</>}</p></div>
    </div></section>
    <div aria-live="polite" className="live"><FormNote s={msg} /></div>
    <Card title="Items">{see ? <table className="table"><thead><tr><th>Item</th><th className="r">Quantity</th>{o.kind === "supply" && o.status !== "draft" && <th className="r noprint">Arrived</th>}<th className="r">Unit price</th><th className="r">SST</th><th className="r">Total</th></tr></thead><tbody>
      {lines.map((l) => <tr key={l.id}><td><b>{l.description}</b>{l.adjustment && <div className="cap">{l.reason}</div>}<div className="cap noprint">Charged to {l.budgetLine}</div></td><td className="r" data-l="Quantity:">{l.adjustment ? "" : `${qty(l.qty)} ${l.unit}`}</td>{o.kind === "supply" && o.status !== "draft" && <td className="r noprint" data-l="Arrived:">{l.adjustment ? "" : qty(l.accepted)}</td>}<td className="r" data-l="Unit price:">{l.adjustment ? "" : rm(l.unitPrice)}</td><td className="r" data-l="SST:">{l.tax ? rm(l.tax) : ""}</td><td className="r" data-l="Total:"><b>{rm(l.total)}</b></td></tr>)}
      </tbody><tfoot><tr>{o.kind === "supply" && o.status !== "draft" && <td className="noprint pad" />}<th colSpan={4} className="r">Order total</th><td className="r"><b>{rm(total)}</b></td></tr></tfoot></table>
      : <ul className="list">{o.items.map((i) => <li key={i.id} className="li"><span className="txt"><b>{i.description}</b><br /><span className="cap num">{qty(i.qty)} {i.unit} ordered</span></span>{o.kind === "supply" && <span className="num">{qty(i.accepted)} arrived</span>}</li>)}</ul>}
      {see && o.status === "closed" && committed !== total && <p className="note t-idle noprint" style={{ marginTop: ".75rem" }}>Closed short. {rm(committed)} counts against the budget, and {rm(sen(total - committed))} was released.</p>}
      {o.kind === "subcontract" && see && <p className="cap noprint" style={{ marginTop: ".75rem" }}>This is what you have committed. Record each progress claim of the subcontractor as a bill below.</p>}
      {buy && o.status !== "draft" && o.status !== "cancelled" && <div className="row wrap noprint" style={{ marginTop: "1rem" }}><button className="btn sm" onClick={() => setDlg("adjust")}>Adjust price</button>{open && <><button className="btn sm" onClick={() => setDlg("move")}>Move date</button><button className="btn sm" onClick={() => setDlg("close")}>Close order</button>{!live && <button className="btn sm danger" onClick={() => setDlg("cancel")}>Cancel order</button>}</>}</div>}
      {buy && o.status === "draft" && <button className="btn sm danger noprint" style={{ marginTop: "1rem" }} onClick={() => setDlg("delete")}>Delete draft</button>}</Card>
    {o.kind === "supply" && o.status !== "draft" && <div className="noprint"><Card title="Deliveries" id="deliveries">{deliveries.length ? <ul className="list">{deliveries.map((d) => <li key={d.id + d.lineId} className={`li ret${d.voidedBy ? " void" : ""}`}><span className="txt"><span className="ttl num">{qty(d.accepted)} {d.unit}</span> {d.item}{d.rejected > 0 && <span style={{ color: "var(--critical)", fontWeight: 600 }}>, {qty(d.rejected)} rejected</span>}<br /><span className="cap num">{day(d.on)}{d.doNo && `, DO ${d.doNo}`}, by {d.by}{d.remark && `. ${d.remark}`}</span>{d.voidedBy && <><br /><span className="cap">Undone by {d.voidedBy}: {d.voidReason}</span></>}</span>{d.voidedBy ? <Badge tone="idle">Undone</Badge> : open && edit && (buy || d.byId === me) && <button className="btn sm ghost" aria-label={`Undo ${qty(d.accepted)} ${d.unit} of ${d.item}`} onClick={() => setDlg({ undo: d })}>Undo</button>}{!d.voidedBy && open && edit && d.accepted > 0 && <button className="btn sm ghost" aria-label={`Report damage on ${qty(d.accepted)} ${d.unit} of ${d.item}`} onClick={() => setDlg({ broken: d })}>Report damage</button>}</li>)}</ul> : <Empty icon="box" title="Nothing has arrived yet" />}</Card></div>}
    {bills && o.kind !== "direct" && (o.status === "issued" || o.status === "closed" || bills.rows.length > 0) && <OrderBills o={o} lines={lines} rows={bills.rows} today={today} me={{ bill: canBill, approve: boss }} retention={bills.retention} />}
    {returns.length > 0 && <div className="noprint"><Card title="Returns" id="returns"><ReturnList rows={returns} today={today} me={{ buy, edit }} showOrder={false} /></Card></div>}

    <Dialog open={!!broken} onClose={close} title="Report damaged goods">{broken && <DamageForm o={o} d={broken} onDone={close} />}</Dialog>
    <Dialog open={dlg === "receive"} onClose={close} title="Record delivery">{dlg === "receive" && <ReceiveForm o={o} today={today} workspace={workspace} onDone={close} />}</Dialog>
    <Dialog open={dlg === "adjust"} onClose={close} title="Adjust the price">{dlg === "adjust" && <AdjustForm o={o} items={items} workspace={workspace} onDone={close} />}</Dialog>
    <Dialog open={dlg === "move"} onClose={close} title="Move the date">{dlg === "move" && <MoveForm o={o} onDone={close} />}</Dialog>
    <Dialog open={dlg === "cancel"} onClose={close} title="Cancel this order?">{dlg === "cancel" && <ReasonForm action={cancelOrder.bind(null, o.id)} text="The order stays in the list, marked cancelled, and stops counting against the budget. Tell the supplier yourself." hint="For example the supplier has no stock. Everyone on the project can read this." yes="Cancel order" onDone={close} />}</Dialog>
    <Dialog open={!!undo} onClose={close} title="Undo this delivery?">{undo && <ReasonForm action={voidDelivery.bind(null, o.id, undo.id, undo.lineId)} text={`${qty(undo.accepted)} ${undo.unit} of ${undo.item} goes back to outstanding. The record stays in the list.`} hint="For example wrong quantity typed" yes="Undo delivery" onDone={close} />}</Dialog>
    <Confirm open={dlg === "close"} title="Close this order?" tone="pri" action="Close order" onClose={close} onYes={() => run(() => closeOrder(o.id, [deliveries.filter((d) => !d.voidedBy).length, deliveries.reduce((a, d) => a + (d.voidedBy ? 0 : d.accepted), 0).toFixed(2), lines.length].join(":")))} body={o.kind === "subcontract" ? "Do this when the work is finished. The full amount keeps counting against the budget." : kept !== total ? `Not everything has arrived. ${rm(kept)} will count against the budget and ${rm(sen(total - kept))} will be released. No more deliveries can be recorded.` : "Everything has arrived. No more deliveries can be recorded."} />
    <Confirm open={dlg === "delete"} title="Delete this draft?" body="It was never issued, so nothing else changes. This cannot be undone." action="Delete draft" onClose={close} onYes={() => run(() => deleteDraft(o.id))} />
  </div>;
}

function DamageForm({ o, d, onDone }: { o: PurchaseRow; d: DeliveryRow; onDone: () => void }) {
  const [s, act, busy] = useAction(reportDamage.bind(null, o.id, d.id, d.lineId), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p>{qty(d.accepted)} {d.unit} of {d.item} were accepted on {day(d.on)}. The damaged part goes back to outstanding until it is replaced.</p><Field label={`Damaged (${d.unit})`} name="qty" inputMode="decimal" error={e.qty} autoFocus /><Field label="What is wrong" name="problem" maxLength={300} hint="For example cracked after unpacking" error={e.problem} /><Buttons onDone={onDone}>Report damage</Buttons></ActionForm>;
}
function ReceiveForm({ o, today, workspace, onDone }: { o: PurchaseRow; today: string; workspace: string; onDone: () => void }) {
  const [s, act, busy] = useAction(receiveGoods.bind(null, o.id), onDone), e = s?.fields ?? {}, due = o.items.filter((i) => i.accepted < i.qty);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><Workspace name={workspace} />
    <div className="form"><Field label="Date it arrived" name="on" type="date" max={today} defaultValue={today} error={e.on} /><Field label="Delivery order number" name="doNo" maxLength={80} hint="Printed on the supplier's DO" /></div>
    <ul className="list">{due.map((i) => { const rest = sen(i.qty - i.accepted); return <li key={i.id} style={{ padding: ".75rem 0" }}><p><b>{i.description}</b> <span className="cap num">{qty(rest)} {i.unit} still to come</span></p><div className="form" style={{ marginTop: ".5rem", gridTemplateColumns: "1fr 1fr" }}><Field label="Accepted" name={`ok:${i.id}`} inputMode="decimal" placeholder={qty(rest)} error={e[`ok:${i.id}`]} aria-label={`Accepted, ${i.description}`} /><Field label="Rejected" name={`no:${i.id}`} inputMode="decimal" placeholder="0" error={e[`no:${i.id}`]} aria-label={`Rejected, ${i.description}`} /></div></li>; })}</ul>
    <Field label="Remark" name="remark" maxLength={300} hint="Optional, for example two boxes damaged. Rejected goods stay outstanding." />
    <Buttons onDone={onDone}>Record delivery</Buttons></ActionForm>;
}
function AdjustForm({ o, items, workspace, onDone }: { o: PurchaseRow; items: PoLine[]; workspace: string; onDone: () => void }) {
  const [s, act, busy] = useAction(adjustOrder.bind(null, o.id), onDone), e = s?.fields ?? {}, budgets = [...new Map(items.map((l) => [l.budgetLineId, l.budgetLine]))];
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} /><Workspace name={workspace} /><p className="full">Use this when the bill differs from the order. The original prices stay as they were.</p>
    <Field label="The order costs" name="direction" as="select"><option value="more">More, needs approval</option><option value="less">Less</option></Field><Field label="By how much (RM)" name="amount" inputMode="decimal" error={e.amount} />
    <Field label="Charge to budget line" name="budget" as="select" full error={e.budget}>{budgets.map(([id, l]) => <option key={id} value={id}>{l}</option>)}</Field><Field label="Reason" name="reason" full maxLength={300} hint="For example transport added on the invoice" error={e.reason} />{e.overReason && <Field label="Why go over budget?" name="overReason" full maxLength={300} error={e.overReason} autoFocus />}<Buttons onDone={onDone}>Record adjustment</Buttons></ActionForm>;
}
function MoveForm({ o, onDone }: { o: PurchaseRow; onDone: () => void }) {
  const [s, act, busy] = useAction(moveDelivery.bind(null, o.id), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><Field label={o.kind === "subcontract" ? "Finish by" : "New expected date"} name="expected" type="date" defaultValue={o.expected ?? ""} error={s?.fields?.expected} hint={o.task ? `Also moves the work item ${o.task}` : undefined} /><Buttons onDone={onDone}>Move date</Buttons></ActionForm>;
}
function ReasonForm({ action, text, hint, yes, onDone }: { action: (s: FormState, f: FormData) => Promise<FormState>; text: string; hint: string; yes: string; onDone: () => void }) {
  const [s, act, busy] = useAction(action, onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p>{text}</p><Field label="Reason" name="reason" hint={hint} maxLength={300} error={s?.fields?.reason} autoFocus /><Buttons onDone={onDone}>{yes}</Buttons></ActionForm>;
}
