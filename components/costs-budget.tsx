"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { FormState } from "@/lib/actions";
import { lockBudget, pasteBudget, removeBudgetLine, saveBudgetLine, saveCostBasis, setBuyingDone } from "@/lib/cost-actions";
import { day, parseBudget, qty, rm, sen, TRADES, UNITS, type BudgetLine, type ProjectCost, type PurchaseRow } from "@/lib/domain";
import { CostFigures, costWarnings } from "./costs-summary";
import { OrderTable } from "./costs-orders";
import { Badge, Card, Empty, Icon } from "./ui";
import { ActionForm, Confirm, Dialog, Field, FormNote, safely, useAction, useToast } from "./ui/client";
import type { CashMonth } from "@/lib/finance";
import { CashChart } from "./cash-chart";
import { Buttons } from "./work-form";

type Change = { id: string; title: string };
export function ProjectCosts({ cost: c, lines, orders, changes, cash, today, canBuy, workspace }: { cash: CashMonth[]; cost: ProjectCost; lines: BudgetLine[]; orders: PurchaseRow[]; changes: Change[]; today: string; canBuy: boolean; workspace: string }) {
  const [dlg, setDlg] = useState<null | "add" | "paste" | "lock" | "basis" | { edit: BudgetLine } | { drop: BudgetLine }>(null), close = () => setDlg(null);
  const [msg, setMsg] = useState<FormState>(null), [busy, start] = useTransition(), toast = useToast();
  const run = (f: () => Promise<FormState>) => start(async () => { const r = await safely(f); setMsg(r?.error ? r : null); if (r?.ok) toast(r.ok); });
  const edit = dlg && typeof dlg === "object" && "edit" in dlg ? dlg.edit : null, drop = dlg && typeof dlg === "object" && "drop" in dlg ? dlg.drop : null;
  const trades = [...new Set(lines.map((l) => l.trade))], notes = costWarnings(c);
  return <div className="stack">
    <Card title="Margin" action={canBuy && <button className="btn sm" onClick={() => setDlg("basis")}>{c.sstSet ? "Quotation" : "Quotation and SST"}</button>}>
      <CostFigures c={c} />
      {c.quotationRef && <p className="cap" style={{ marginTop: ".35rem" }}>From quotation {c.quotationRef}{c.quotationDate && `, ${day(c.quotationDate)}`}.</p>}
      {notes.length > 0 && <ul className={`note ${c.overLines > 0 ? "t-critical" : "t-pending"}`} style={{ marginTop: ".9rem", display: "grid", gap: ".3rem" }}>{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </Card>
    <Card id="cash" title="Money in and out"><CashChart rows={cash} /></Card>
    <div aria-live="polite" className="live"><FormNote s={msg} /></div>
    <Card id="budget" title="Budget" action={canBuy && <div className="row wrap">{lines.length > 0 && !c.locked && <button className="btn sm" disabled={busy} onClick={() => setDlg("lock")}>Lock budget</button>}<button className="btn sm" onClick={() => setDlg("paste")}>Paste from Excel</button><button className="btn sm gold" onClick={() => setDlg("add")}><Icon n="plus" s={16} />Add line</button></div>}>
      {!lines.length ? <Empty icon="box" title="No budget yet"><p>Paste 10 to 30 lines from your costing sheet: what you plan to spend, by trade. Orders are then checked against it.</p></Empty> : <>
        <p className="cap" style={{ marginBottom: ".5rem" }}>{c.locked ? `Budget locked at ${rm(c.original ?? 0)}. Every later change keeps its reason.` : "Budget not locked. Lock it once it is agreed, so later changes keep their reason."}</p>
        <table className="table"><thead><tr><th>Line</th><th className="r">Budget</th><th className="r">Committed</th><th className="r">Left to buy</th><th><span className="sr">Actions</span></th></tr></thead>
          {trades.map((t) => { const rows = lines.filter((l) => l.trade === t); return <tbody key={t}>{rows.length > 1 && <tr className="grp"><th scope="rowgroup">{t}</th><td className="r num">{rm(sen(rows.reduce((a, l) => a + l.budget, 0)))}</td><td className="r num">{rm(sen(rows.reduce((a, l) => a + l.committed, 0)))}</td><td /><td /></tr>}
            {rows.map((l) => { const over = l.committed > l.budget, left = sen(l.budget - l.committed); return <tr key={l.id}>
              <td><b>{l.description}</b><div className="cap num">{rows.length === 1 && `${t}. `}{qty(l.qty)} {l.unit} at {rm(l.unitCost)}{l.provisional && ", provisional"}</div>{l.change && <div className="cap">Client change: {l.change}{!l.changeApproved && ". Not approved yet, so it counts as zero"}</div>}{c.locked && !l.changeId && l.original !== null && l.original !== l.amount && <div className="cap num">Agreed {rm(l.original)}{l.reason && `. ${l.reason}`}</div>}</td>
              <td className="r" data-l="Budget:">{rm(l.budget)}</td><td className="r" data-l="Committed:">{rm(l.committed)}</td>
              <td className="r" data-l="Left:">{over ? <Badge tone="critical">{`Over by ${rm(-left)}`}</Badge> : l.done ? <Badge tone="done">Bought</Badge> : rm(left)}</td>
              <td>{canBuy && <span className="row" style={{ justifyContent: "flex-end" }}><button className="btn sm ghost" aria-label={`Edit ${l.description}`} onClick={() => setDlg({ edit: l })}>Edit</button>{(l.committed > 0 || l.done) && <button className="btn sm ghost" disabled={busy} aria-label={`${l.done ? "Reopen" : "Finish"} buying for ${l.description}`} onClick={() => run(() => setBuyingDone(c.code, l.id, !l.done))}>{l.done ? "Reopen" : "Finish buying"}</button>}</span>}</td></tr>; })}</tbody>; })}
        </table></>}
    </Card>
    <Card id="orders" title="Orders" action={canBuy && lines.length > 0 && <Link className="btn sm gold" href={`/procurement/new?project=${c.code}`}><Icon n="plus" s={16} />New request</Link>}>
      {orders.length ? <OrderTable orders={orders} today={today} showProject={false} /> : <Empty icon="box" title="No orders yet"><p>{lines.length ? "Orders, subcontracts and things already bought all count here." : "Add the budget first. Each purchase is charged to a budget line."}</p></Empty>}
    </Card>
    <Dialog open={dlg === "add" || !!edit} onClose={close} title={edit ? "Edit budget line" : "Add budget line"}>{(dlg === "add" || edit) && <LineForm key={edit?.id ?? "add"} code={c.code} l={edit ?? undefined} locked={c.locked} changes={changes} workspace={workspace} onDone={close} onRemove={edit && !c.locked ? () => setDlg({ drop: edit }) : undefined} />}</Dialog>
    <Dialog open={dlg === "paste"} onClose={close} title="Paste from Excel">{dlg === "paste" && <PasteForm code={c.code} locked={c.locked} workspace={workspace} onDone={close} />}</Dialog>
    <Dialog open={dlg === "basis"} onClose={close} title={c.sstSet ? "Quotation" : "Quotation and SST"}>{dlg === "basis" && <BasisForm c={c} workspace={workspace} onDone={close} />}</Dialog>
    <Confirm open={dlg === "lock"} title="Lock this budget?" body="Today's amounts become the agreed budget for good. You can still change a line later, but each change needs a reason, and lines can no longer be removed." action="Lock budget" tone="pri" onClose={close} onYes={() => run(() => lockBudget(c.code))} />
    <Confirm open={!!drop} title={`Remove ${drop?.description}?`} body="A line that already has orders cannot be removed. The removal is recorded in the history." action="Remove line" onClose={close} onYes={() => drop && run(() => removeBudgetLine(c.code, drop.id))} />
  </div>;
}

export const Workspace = ({ name }: { name: string }) => <input type="hidden" name="workspace" value={name} />;
function LineForm({ code, l, locked, changes, workspace, onDone, onRemove }: { code: string; l?: BudgetLine; locked: boolean; changes: Change[]; workspace: string; onDone: () => void; onRemove?: () => void }) {
  const [s, act, busy] = useAction(saveBudgetLine.bind(null, code, l?.id ?? null), onDone), e = s?.fields ?? {}, trades = l && !(TRADES as readonly string[]).includes(l.trade) ? [l.trade, ...TRADES] : TRADES;
  const known = l?.changeId && !changes.some((x) => x.id === l.changeId) ? [...changes, { id: l.changeId, title: l.change ?? "Client change" }] : changes;
  return <ActionForm action={act} pending={busy} className="form" version={l?.version}><FormNote s={s} /><Workspace name={workspace} />
    <Field label="Trade" name="trade" as="select" defaultValue={l?.trade ?? ""} error={e.trade}><option value="">Choose</option>{trades.map((t) => <option key={t}>{t}</option>)}</Field>
    <Field label="What it is for" name="description" maxLength={200} defaultValue={l?.description} error={e.description} />
    <Field label="Quantity" name="qty" inputMode="decimal" defaultValue={l ? String(l.qty) : "1"} error={e.qty} /><Field label="Unit" name="unit" list="units" maxLength={20} defaultValue={l?.unit ?? "lot"} error={e.unit} />
    <Field label="Cost per unit (RM)" name="unitCost" inputMode="decimal" hint="What you expect to pay, SST included" defaultValue={l?.unitCost.toFixed(2)} error={e.unitCost} />
    <Field label="Client change" name="change" as="select" defaultValue={l?.changeId ?? ""} hint="Counts as zero until the client approves"><option value="">None</option>{known.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</Field>
    <label className="check full"><input type="checkbox" name="provisional" defaultChecked={l?.provisional} /><span><b>Provisional</b><br /><span className="cap">Still an estimate, not a confirmed price</span></span></label>
    {locked && <Field label="Why does the budget change?" name="reason" full maxLength={300} hint="Needed when the amount changes, because the budget is locked" error={e.reason} />}
    {onRemove && <div className="full"><button type="button" className="btn sm danger" onClick={onRemove}>Remove line</button></div>}
    <Units /><Buttons onDone={onDone}>{l ? "Save changes" : "Add line"}</Buttons></ActionForm>;
}
export const Units = () => <datalist id="units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>;

/** Copying cells in Excel gives tab-separated text, so the rows can be read and checked before they are sent. */
function PasteForm({ code, locked, workspace, onDone }: { code: string; locked: boolean; workspace: string; onDone: () => void }) {
  const [s, act, busy] = useAction(pasteBudget.bind(null, code), onDone), [text, setText] = useState(""), { rows, bad } = parseBudget(text), total = sen(rows.reduce((a, r) => a + sen(Number(r.qty) * Number(r.cost)), 0));
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><Workspace name={workspace} />
    <p>Copy five columns from Excel, in this order: <b>trade, description, quantity, unit, cost per unit</b>. Paste them below.</p>
    <Field label="Rows" name="rows" as="textarea" rows={8} value={text} onChange={(x: React.ChangeEvent<HTMLTextAreaElement>) => setText(x.target.value)} error={s?.fields?.rows} placeholder={"Carpentry\tKitchen cabinet\t28\tft run\t420\nElectrical\tDownlight points\t36\tpoint\t85"} style={{ whiteSpace: "pre", overflowX: "auto", fontVariantNumeric: "tabular-nums" }} />
    {(rows.length > 0 || bad.length > 0) && <div aria-live="polite" className={`note ${bad.length ? "t-critical" : "t-done"}`}>{bad.length ? <>{bad.slice(0, 5).map((b) => <p key={b}>{b}</p>)}{bad.length > 5 && <p>and {bad.length - 5} more</p>}</> : <span className="num">{rows.length} row{rows.length > 1 ? "s" : ""} ready, {rm(total)} in total.</span>}</div>}
    {locked && <Field label="Why are lines added?" name="reason" maxLength={300} hint="Needed because the budget is locked" error={s?.fields?.reason} />}
    <Buttons onDone={onDone}>Add these lines</Buttons></ActionForm>;
}
function BasisForm({ c, workspace, onDone }: { c: ProjectCost; workspace: string; onDone: () => void }) {
  const [s, act, busy] = useAction(saveCostBasis.bind(null, c.code), onDone), e = s?.fields ?? {}, [was] = useState([c.quotationRef ?? "", c.quotationDate ?? "", c.sstSet ? "" : c.sst?.toFixed(2) ?? ""].join("|"));
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} /><Workspace name={workspace} /><input type="hidden" name="was" value={was} />
    <Field label="Quotation number" name="quotationRef" maxLength={80} defaultValue={c.quotationRef ?? ""} /><Field label="Quotation date" name="quotationDate" type="date" defaultValue={c.quotationDate ?? ""} error={e.quotationDate} />
    {c.sstSet ? <p className="cap full">SST follows the invoice terms of this project: {rm(c.sst ?? 0)} of the contract.</p> : <Field label="SST inside the contract value (RM)" name="sst" full inputMode="decimal" hint="This part is not your income. Enter 0 if there is none. Ask your accountant if you are not sure." defaultValue={c.sst?.toFixed(2) ?? ""} error={e.sst} />}
    <Buttons onDone={onDone}>Save</Buttons></ActionForm>;
}
