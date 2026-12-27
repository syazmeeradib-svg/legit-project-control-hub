"use client";
import { useRouter } from "next/navigation";
import { memo, useCallback, useState } from "react";
import { money, rm, sen, TRADES } from "@/lib/domain";
import { MAX_LINES, parseBoq, type QuoteHead, type QuoteLine } from "@/lib/sales";
import { saveClientQuote } from "@/lib/sales-actions";
import { Units } from "./costs-budget";
import { Card, Icon } from "./ui";
import { ActionForm, Dialog, Field, FormNote, Submit, useAction } from "./ui/client";

type Row = { id: string; area: string; trade: string; description: string; qty: string; unit: string; rate: string; cost: string };
type Change = React.ChangeEvent<HTMLInputElement>;
const blank = (last?: Row): Row => ({ id: crypto.randomUUID(), area: last?.area ?? "", trade: last?.trade ?? "", description: "", qty: "1", unit: last?.unit ?? "lot", rate: "", cost: "" });
const num = (s: string) => Number(money(s) ?? 0), amount = (r: Row) => sen(num(r.qty) * num(r.rate));

/** One BOQ line. Memo, because typing in one line must stay quick when there are two hundred. */
const Line = memo(function Line({ r, i, n, see, errors, set, drop, move }: { r: Row; i: number; n: number; see: boolean; errors: string; set: (id: string, v: Partial<Row>) => void; drop: (id: string) => void; move: (i: number) => void }) {
  const e: Record<string, string> = JSON.parse(errors), on = (k: keyof Row) => (x: Change) => set(r.id, { [k]: x.target.value }), f = (k: keyof Row, label: string, p: Record<string, unknown> = {}) => <Field label={label} name="" value={r[k]} onChange={on(k)} error={e[k]} {...p} />;
  return <li className={`poline boq${see ? " see" : ""}`}>{f("area", "Room or area", { maxLength: 80, list: "areas" })}{f("trade", "Trade", { maxLength: 40, list: "trades" })}{f("description", "Description", { maxLength: 500 })}{f("qty", "Qty", { inputMode: "decimal" })}{f("unit", "Unit", { maxLength: 20, list: "units" })}{f("rate", "Rate (RM)", { inputMode: "decimal" })}{see && f("cost", "Our cost (RM)", { inputMode: "decimal" })}
    <div className="end"><b className="num" aria-label={`Amount of line ${i + 1}`}>{rm(amount(r))}</b><button type="button" className="icon" disabled={i === 0} aria-label={`Move line ${i + 1} up`} onClick={() => move(i)}><span style={{ transform: "rotate(-45deg)", display: "inline-flex" }}><Icon n="go" s={16} /></span></button>{n > 1 && <button type="button" className="icon" aria-label={`Remove line ${i + 1}`} onClick={() => drop(r.id)}><Icon n="close" s={18} /></button>}</div></li>;
});

type Props = { code: string; quote?: QuoteHead; lines: QuoteLine[]; costs: Record<string, number>; see: boolean; wording: { terms: string | null; exclusions: string | null }; until: string; sst: { on: boolean; rate: number } };
export function QuoteEditor({ code, quote: q, lines, costs, see, wording, until, sst: usual }: Props) {
  const [s, act, busy] = useAction(saveClientQuote.bind(null, code, q?.id ?? null)), e = s?.fields ?? {}, router = useRouter(), [paste, setPaste] = useState(false);
  const [rows, setRows] = useState<Row[]>(() => lines.length ? lines.map((l) => ({ id: l.id, area: l.area, trade: l.trade, description: l.description, qty: String(l.qty), unit: l.unit, rate: l.rate.toFixed(2), cost: costs[l.id]?.toFixed(2) ?? "" })) : [blank()]);
  const [discount, setDiscount] = useState(q?.discount ? q.discount.toFixed(2) : ""), was = q ? q.sstRate ?? (q.sst && q.total > q.sst ? sen((q.sst / (q.total - q.sst)) * 100) : 0) : usual.on ? usual.rate : 0, [sstOn, setSstOn] = useState(was > 0), [rate, setRate] = useState(was ? String(was) : usual.rate ? String(usual.rate) : "");
  const set = useCallback((id: string, v: Partial<Row>) => setRows((x) => x.map((r) => (r.id === id ? { ...r, ...v } : r))), []), drop = useCallback((id: string) => setRows((x) => x.filter((r) => r.id !== id)), []), move = useCallback((i: number) => setRows((x) => { const y = [...x]; [y[i - 1], y[i]] = [y[i], y[i - 1]]; return y; }), []);
  const sub = sen(rows.reduce((a, r) => a + amount(r), 0)), sst = sstOn ? sen((Math.max(0, sen(sub - num(discount))) * num(rate)) / 100) : 0, total = sen(sub - num(discount) + sst), cost = sen(rows.reduce((a, r) => a + sen(num(r.qty) * num(r.cost)), 0)), price = sen(sub - num(discount));
  const errors = (i: number) => JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => k.startsWith(`${i}.`)).map(([k, v]) => [k.slice(k.indexOf(".") + 1), v])));
  return <><ActionForm action={act} pending={busy} className="stack" version={q?.version}><FormNote s={s} /><input type="hidden" name="lines" value={JSON.stringify(rows)} />
    <Card title="Bill of quantities" action={<button type="button" className="btn sm" onClick={() => setPaste(true)}>Paste from Excel</button>}>{e.lines && <p className="note t-critical">{e.lines}</p>}
      <ol className="polines">{rows.map((r, i) => <Line key={r.id} r={r} i={i} n={rows.length} see={see} errors={errors(i)} set={set} drop={drop} move={move} />)}</ol>
      <datalist id="areas">{[...new Set([...rows.map((r) => r.area).filter(Boolean), "Living", "Dining", "Kitchen", "Master bedroom", "Bedroom", "Bathroom", "Whole unit"])].map((a) => <option key={a} value={a} />)}</datalist><datalist id="trades">{TRADES.map((t) => <option key={t} value={t} />)}</datalist><Units />
      <button type="button" className="btn" style={{ marginTop: "1rem" }} disabled={rows.length >= MAX_LINES} onClick={() => setRows([...rows, blank(rows.at(-1))])}><Icon n="plus" s={18} />Add line</button></Card>
    <div className="cols2"><Card title="Terms"><div className="form">
      <Field label="Payment terms" name="terms" as="textarea" rows={4} full maxLength={2000} hint={!q && wording.terms ? "Copied from the last quotation. Check that it fits this client." : "Printed on the quotation."} defaultValue={q ? q.terms ?? "" : wording.terms ?? ""} error={e.terms} />
      <Field label="Not included" name="exclusions" as="textarea" rows={4} full maxLength={2000} hint="For example appliances, permits, or work after office hours." defaultValue={q ? q.exclusions ?? "" : wording.exclusions ?? ""} error={e.exclusions} />
      <Field label="Note to the client" name="note" as="textarea" rows={2} full maxLength={1000} defaultValue={q?.note ?? ""} error={e.note} /></div></Card>
      <Card title="Total"><div className="stack">
        <Field label="Valid until" name="until" type="date" defaultValue={q ? q.until ?? "" : until} error={e.until} /><Field label="Discount (RM)" name="discount" inputMode="decimal" value={discount} onChange={(x: Change) => setDiscount(x.target.value)} error={e.discount} />
        <label className="check"><input type="checkbox" name="sstOn" checked={sstOn} onChange={(x) => setSstOn(x.target.checked)} /><span>Charge SST on this quotation</span></label>{sstOn && <Field label="SST rate (%)" name="sstRate" inputMode="decimal" value={rate} onChange={(x: Change) => setRate(x.target.value)} hint="Added on the price after discount. Ask your accountant which work carries it." error={e.sstRate} />}
        <dl className="sums"><div><dt>Lines</dt><dd className="num">{rm(sub)}</dd></div>{num(discount) > 0 && <div><dt>Discount</dt><dd className="num">−{rm(num(discount))}</dd></div>}{sst > 0 && <div><dt>SST {rate}%</dt><dd className="num">{rm(sst)}</dd></div>}<div className="tot"><dt>Total</dt><dd className="num">{rm(total)}</dd></div>
          {see && cost > 0 && <div><dt>Margin on costs typed so far</dt><dd className="num">{rm(sen(price - cost))}{price > 0 && `, ${Math.round(((price - cost) / price) * 1000) / 10}%`}</dd></div>}</dl></div></Card></div>
    <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => router.back()}>Cancel</button><Submit>Save draft</Submit></div></ActionForm>
    <Dialog open={paste} onClose={() => setPaste(false)} title="Paste lines from Excel">{paste && <Paste see={see} room={MAX_LINES - rows.filter((r) => r.description).length} onAdd={(x) => { setRows([...rows.filter((r) => r.description || r.rate), ...x]); setPaste(false); }} />}</Dialog></>;
}
/** Nothing is saved here: the rows go into the form first, to be read and corrected. */
function Paste({ see, room, onAdd }: { see: boolean; room: number; onAdd: (rows: Row[]) => void }) {
  const [text, setText] = useState(""), { rows, bad } = parseBoq(text), total = sen(rows.reduce((a, r) => a + sen(Number(r.qty) * Number(r.rate)), 0)), many = rows.length > room;
  return <div className="stack"><p>Copy these columns from Excel, in this order: <b>area, trade, description, quantity, unit, rate</b>{see && <>, and <b>our cost per unit</b> if you have it</>}. An empty area or trade repeats the one above it.</p>
    <Field label="Rows" name="" as="textarea" rows={8} full value={text} onChange={(x: React.ChangeEvent<HTMLTextAreaElement>) => setText(x.target.value)} />
    {bad.length > 0 && <div className="note t-critical" role="alert">{bad.slice(0, 4).map((b) => <p key={b}>{b}</p>)}{bad.length > 4 && <p>And {bad.length - 4} more.</p>}</div>}{many && <p className="note t-critical" role="alert">One quotation can hold {MAX_LINES} lines. Group the small ones.</p>}
    <div className="between wrap"><span className="cap num" role="status">{rows.length} line{rows.length === 1 ? "" : "s"}, {rm(total)}</span><button type="button" className="btn pri" disabled={!rows.length || bad.length > 0 || many} onClick={() => onAdd(rows.map((r) => ({ ...r, cost: see ? r.cost : "", id: crypto.randomUUID() })))}>Add to the quotation</button></div></div>;
}
