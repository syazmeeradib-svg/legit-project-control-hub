"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveOrder } from "@/lib/cost-actions";
import { day, PO_KINDS, rm, sen, type BudgetLine, type PoLine, type PurchaseRow } from "@/lib/domain";
import { Units, Workspace } from "./costs-budget";
import { Card, Icon } from "./ui";
import { ActionForm, Field, FormNote, Submit, useAction } from "./ui/client";
import { options } from "./work-form";

type Row = { key: string; budget: string; description: string; qty: string; unit: string; price: string; tax: string };
type Options = { code: string; name: string; lines: BudgetLine[]; tasks: { id: string; title: string; due: string | null }[]; suppliers: { id: string; name: string }[] };
const blank = (budget = ""): Row => ({ key: crypto.randomUUID(), budget, description: "", qty: "1", unit: "lot", price: "", tax: "" });
const num = (s: string) => Number(s.replace(/[,\s]|^RM/gi, "")) || 0, total = (r: Row) => sen(sen(num(r.qty) * num(r.price)) + num(r.tax));

/** Each line is charged to a budget line, so the form shows what is left while the prices are typed. */
export function OrderForm({ opt, order, lines, workspace }: { opt: Options; order?: PurchaseRow; lines?: PoLine[]; workspace: string }) {
  const [s, act, busy] = useAction(saveOrder.bind(null, opt.code, order?.id ?? null)), e = s?.fields ?? {}, router = useRouter();
  const [kind, setKind] = useState<string>(order?.kind ?? "supply"), [supplier, setSupplier] = useState(order?.supplierId ?? (opt.suppliers.length ? "" : "new")), [due, setDue] = useState(order?.expected ?? "");
  const [rows, setRows] = useState<Row[]>(() => lines?.length ? lines.map((l) => ({ key: l.id, budget: l.budgetLineId, description: l.description, qty: String(l.qty), unit: l.unit, price: l.unitPrice.toFixed(2), tax: l.tax ? l.tax.toFixed(2) : "" })) : [{ key: "first", budget: "", description: "", qty: "1", unit: "lot", price: "", tax: "" }]);
  const set = (i: number, v: Partial<Row>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...v } : r)));
  const tasks = order?.taskId && !opt.tasks.some((t) => t.id === order.taskId) ? [...opt.tasks, { id: order.taskId, title: order.task ?? "Work item", due: order.expected }] : opt.tasks;
  const left = (id: string) => { const b = opt.lines.find((l) => l.id === id); return b ? sen(b.budget - b.committed - rows.filter((r) => r.budget === id).reduce((a, r) => a + total(r), 0)) : 0; };
  const suppliers = order && !opt.suppliers.some((x) => x.id === order.supplierId) ? [...opt.suppliers, { id: order.supplierId, name: order.supplier }] : opt.suppliers;
  return <ActionForm action={act} pending={busy} className="stack" version={order?.version}><FormNote s={s} /><Workspace name={workspace} /><input type="hidden" name="lines" value={JSON.stringify(rows.map(({ key: _, ...r }) => r))} />
    <Card title="Who and when"><div className="form">
      <Field label="Type" name="kind" as="select" value={kind} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setKind(x.target.value)} error={e.kind} hint={kind === "direct" ? "Paid by cash, card or bank. It counts straight away, with no delivery to record." : kind === "subcontract" ? "Work on site. Close it when the work is finished." : "Goods that will be delivered and counted."}>{options(PO_KINDS)}</Field>
      <Field label="Supplier" name="supplier" as="select" value={supplier} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setSupplier(x.target.value)} error={e.supplier}><option value="">Choose</option>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}<option value="new">Add a new supplier…</option></Field>
      {supplier === "new" && <Field label="New supplier name" name="supplierName" maxLength={160} full error={e.supplierName} />}
      {kind === "direct" ? <Field label="Receipt or invoice number" name="receiptRef" maxLength={80} defaultValue={order?.receiptRef ?? ""} error={e.receiptRef} /> : <Field label={kind === "supply" ? "Expected on site" : "Finish by"} name="expected" type="date" value={due} onChange={(x: React.ChangeEvent<HTMLInputElement>) => setDue(x.target.value)} error={e.expected} />}
      <Field label="Work item it covers" name="task" as="select" defaultValue={order?.taskId ?? ""} hint="Optional. It moves with the order and finishes when everything has arrived." onChange={(x: React.ChangeEvent<HTMLSelectElement>) => { const t = tasks.find((y) => y.id === x.target.value); if (t?.due && !due) setDue(t.due); }}><option value="">None</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.title}{t.due ? `, due ${day(t.due, false)}` : ""}</option>)}</Field>
      <Field label="Note to supplier" name="notes" as="textarea" rows={2} full maxLength={1000} hint="Printed on the order. Everyone on the project can read it, so keep prices out." defaultValue={order?.notes ?? ""} />
    </div></Card>
    <Card title="Items" action={<b className="num">{rm(sen(rows.reduce((a, r) => a + total(r), 0)))}</b>}>
      {e.lines && <p className="note t-critical">{e.lines}</p>}
      <ol className="polines">{rows.map((r, i) => { const f = (k: string) => e[`${i}.${k}`], b = opt.lines.find((l) => l.id === r.budget), rest = left(r.budget); return <li key={r.key} className="poline">
        <Field label="Item" name="" maxLength={200} value={r.description} onChange={(x: React.ChangeEvent<HTMLInputElement>) => set(i, { description: x.target.value })} error={f("description")} />
        <Field label="Charge to budget line" name="" as="select" value={r.budget} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => { const n = opt.lines.find((l) => l.id === x.target.value); set(i, { budget: x.target.value, ...(n && !r.description ? { description: n.description, unit: n.unit } : {}) }); }} error={b ? undefined : f("budget")} hint={b ? (rest < 0 ? `${rm(-rest)} over budget` : `${rm(rest)} left after this`) : undefined}><option value="">Choose</option>{opt.lines.map((l) => <option key={l.id} value={l.id}>{l.trade}: {l.description}</option>)}</Field>
        <Field label="Qty" name="" inputMode="decimal" value={r.qty} onChange={(x: React.ChangeEvent<HTMLInputElement>) => set(i, { qty: x.target.value })} error={f("qty")} /><Field label="Unit" name="" list="units" maxLength={20} value={r.unit} onChange={(x: React.ChangeEvent<HTMLInputElement>) => set(i, { unit: x.target.value })} error={f("unit")} />
        <Field label="Unit price (RM)" name="" inputMode="decimal" value={r.price} onChange={(x: React.ChangeEvent<HTMLInputElement>) => set(i, { price: x.target.value })} error={f("price")} /><Field label="SST (RM)" name="" inputMode="decimal" value={r.tax} onChange={(x: React.ChangeEvent<HTMLInputElement>) => set(i, { tax: x.target.value })} error={f("tax")} />
        <div className="end"><b className="num">{rm(total(r))}</b>{rows.length > 1 && <button type="button" className="icon" aria-label={`Remove item ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}><Icon n="close" s={18} /></button>}</div></li>; })}</ol>
      <button type="button" className="btn" style={{ marginTop: "1rem" }} onClick={() => setRows([...rows, blank(rows.at(-1)?.budget)])}><Icon n="plus" s={18} />Add item</button><Units /></Card>
    <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => router.back()}>Cancel</button><Submit>Save draft</Submit></div>
    <p className="cap" style={{ textAlign: "right" }}>Nothing counts against the budget until you issue the order.</p></ActionForm>;
}
export function PickProject({ projects }: { projects: { code: string; name: string; lines: number }[] }) {
  const router = useRouter(), ready = projects.filter((p) => p.lines > 0), without = projects.filter((p) => !p.lines);
  return <Card title="Which project?"><div className="stack"><label className="field"><span>Project</span><select className="in" defaultValue="" onChange={(e) => e.target.value && router.push(`/procurement/new?project=${e.target.value}`)}><option value="">Choose</option>{ready.map((p) => <option key={p.code} value={p.code}>{p.name}, {p.code}</option>)}</select></label>
    {without.length > 0 && <div><p className="mute">These need a budget first, because every order is charged to a budget line:</p><ul className="row wrap" style={{ marginTop: ".5rem" }}>{without.map((p) => <li key={p.code}><Link className="btn sm" href={`/projects/${p.code}/costs`}>{p.name}</Link></li>)}</ul></div>}</div></Card>;
}
