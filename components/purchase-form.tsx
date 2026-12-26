"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveRequest } from "@/lib/purchase-actions";
import { day, PO_KINDS, type RequestDetail, type RequestLine } from "@/lib/domain";
import { Units } from "./costs-budget";
import { Card, Icon } from "./ui";
import { ActionForm, Field, FormNote, Submit, useAction } from "./ui/client";
import { options } from "./work-form";

type Row = { key: string; id: string; description: string; qty: string; unit: string };
type Opt = { code: string; name: string; tasks: { id: string; title: string; due: string | null }[] };
type Change<T> = React.ChangeEvent<T>;
/** Asks for goods or work. There is no price here: purchasing collects the quotations next. */
export function RequestForm({ opt, request: r, lines }: { opt: Opt; request?: RequestDetail; lines?: RequestLine[] }) {
  const [s, act, busy] = useAction(saveRequest.bind(null, opt.code, r?.id ?? null)), e = s?.fields ?? {}, router = useRouter();
  const [kind, setKind] = useState<string>(r?.kind ?? "supply"), [due, setDue] = useState(r?.neededBy ?? ""), [title, setTitle] = useState(r?.title ?? "");
  const [rows, setRows] = useState<Row[]>(() => lines?.length ? lines.map((l) => ({ key: l.id, id: l.id, description: l.description, qty: String(l.qty), unit: l.unit })) : [{ key: "first", id: "", description: "", qty: "1", unit: "lot" }]);
  const set = (i: number, v: Partial<Row>) => setRows(rows.map((x, n) => (n === i ? { ...x, ...v } : x)));
  const tasks = r?.taskId && !opt.tasks.some((t) => t.id === r.taskId) ? [...opt.tasks, { id: r.taskId, title: r.task ?? "Work item", due: r.neededBy }] : opt.tasks;
  return <ActionForm action={act} pending={busy} className="stack" version={r?.version}><FormNote s={s} /><input type="hidden" name="items" value={JSON.stringify(rows.map(({ key: _, ...x }) => x))} />
    <Card title="What is needed"><div className="form">
      <Field label="Title" name="title" full maxLength={160} value={title} onChange={(x: Change<HTMLInputElement>) => setTitle(x.target.value)} placeholder="For example master bathroom tiles" error={e.title} />
      <Field label="Type" name="kind" as="select" value={kind} onChange={(x: Change<HTMLSelectElement>) => setKind(x.target.value)} error={e.kind} hint={kind === "direct" ? "Bought already by cash, card or bank. It is still reviewed and approved." : kind === "subcontract" ? "Work on site by an outside team." : "Goods that will be delivered and counted."}>{options(PO_KINDS)}</Field>
      {kind !== "direct" && <Field label="Needed on site by" name="needed" type="date" value={due} onChange={(x: Change<HTMLInputElement>) => setDue(x.target.value)} error={e.needed} />}
      <Field label="Work item it covers" name="task" as="select" defaultValue={r?.taskId ?? ""} hint="Optional. It moves with the order and finishes when everything has arrived." onChange={(x: Change<HTMLSelectElement>) => { const t = tasks.find((y) => y.id === x.target.value); if (t?.due && !due) setDue(t.due); if (t && !title) setTitle(t.title); }}><option value="">None</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.title}{t.due ? `, due ${day(t.due, false)}` : ""}</option>)}</Field>
      <Field label="Details for purchasing" name="note" as="textarea" rows={2} full maxLength={1000} hint="Brand, finish, drawing number or link. Everyone on the project can read this, so keep prices out." defaultValue={r?.note ?? ""} />
    </div></Card>
    <Card title="Items">{e.items && <p className="note t-critical">{e.items}</p>}
      <ol className="polines">{rows.map((x, i) => { const f = (k: string) => e[`${i}.${k}`]; return <li key={x.key} className="poline ask">
        <Field label="Item" name="" maxLength={200} value={x.description} onChange={(v: Change<HTMLInputElement>) => set(i, { description: v.target.value })} error={f("description")} />
        <Field label="Qty" name="" inputMode="decimal" value={x.qty} onChange={(v: Change<HTMLInputElement>) => set(i, { qty: v.target.value })} error={f("qty")} /><Field label="Unit" name="" list="units" maxLength={20} value={x.unit} onChange={(v: Change<HTMLInputElement>) => set(i, { unit: v.target.value })} error={f("unit")} />
        <div className="end">{rows.length > 1 && <button type="button" className="icon" aria-label={`Remove item ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}><Icon n="close" s={18} /></button>}</div></li>; })}</ol>
      <button type="button" className="btn" style={{ marginTop: "1rem" }} onClick={() => setRows([...rows, { key: crypto.randomUUID(), id: "", description: "", qty: "1", unit: rows.at(-1)?.unit ?? "lot" }])}><Icon n="plus" s={18} />Add item</button><Units /></Card>
    {r && r.quotes > 0 && <p className="note t-pending">There are quotations on this request. Check their prices again if a quantity changes. A new item needs a price on each quotation.</p>}
    <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => router.back()}>Cancel</button><Submit>{r ? "Save changes" : "Send request"}</Submit></div></ActionForm>;
}
export function PickProject({ projects }: { projects: { code: string; name: string }[] }) {
  const router = useRouter();
  return <Card title="Which project?"><label className="field"><span>Project</span><select className="in" defaultValue="" onChange={(e) => e.target.value && router.push(`/procurement/new?project=${e.target.value}`)}><option value="">Choose</option>{projects.map((p) => <option key={p.code} value={p.code}>{p.name}, {p.code}</option>)}</select></label></Card>;
}
