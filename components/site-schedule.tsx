"use client";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, useTransition } from "react";
import type { FormState } from "@/lib/actions";
import { contractorState, day, daysBetween, STEPS, TRADES, type Contractor } from "@/lib/domain";
import { removeContractor, saveContractor, saveSteps, tickStep } from "@/lib/site-actions";
import { Badge, Card, Empty, Icon } from "./ui";
import { ActionForm, Confirm, Dialog, Field, FormNote, safely, useAction, useReport } from "./ui/client";
import { Buttons } from "./work-form";

const add = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const cls = (s: Contractor["steps"][number], today: string) => s.done ? "ok" : s.due && s.due < today ? "late" : s.start && s.start <= today ? "now" : "";
/** Every contractor on one calendar, one bar per step. Wide screens show it whole; a phone scrolls sideways. */
export function Schedule({ rows, today, single = false }: { rows: Contractor[]; today: string; single?: boolean }) {
  const box = useRef<HTMLDivElement>(null); useEffect(() => { const b = box.current, t = b?.querySelector<HTMLElement>(".today"); if (b && t && b.scrollWidth > b.clientWidth) b.scrollLeft = t.offsetLeft - b.clientWidth / 2 - 40; }, []); // a phone opens on today
  const dated = rows.filter((c) => contractorState(c, today).to); if (!dated.length) return <Empty icon="calendar" title="No contractor dates yet"><p>Add the contractors of a project and their dates on its site page.</p></Empty>;
  const all = dated.map((c) => contractorState(c, today)), first = all.map((x) => x.from!).sort()[0], last = all.map((x) => x.to!).sort().at(-1)!;
  // Old finished work would squeeze the weeks that matter, so the company view starts two weeks back.
  const from = single ? [first, today].sort()[0] : [add(today, -14), first].sort().at(-1)!, start = add(from, -((new Date(from).getUTCDay() + 6) % 7)), to = [last, add(today, 14)].sort().at(-1)!, end = single ? to : [to, add(today, 98)].sort()[0], span = Math.max(7, daysBetween(start, end) + 1), pc = (d: string) => (Math.min(span, Math.max(0, daysBetween(start, d))) / span) * 100;
  const every = Math.ceil(span / 7 / 10), weeks = Array.from({ length: Math.ceil(span / 7 / every) }, (_, i) => add(start, i * 7 * every)).filter((w) => pc(w) < 95), groups = [...new Map(dated.map((c) => [c.projectCode, c.projectName]))];
  return <div className="stack"><div ref={box} className="sched" role="region" aria-label="Contractor schedule" tabIndex={0}><div className="in7"><div className="weeks" aria-hidden="true"><span className="cap">Week of</span><div>{weeks.map((w) => <i key={w} style={{ "--a": pc(w) } as React.CSSProperties}>{day(w, false)}</i>)}</div></div>
    {groups.map(([code, name]) => <Fragment key={code}>{!single && <h4><Link href={`/projects/${code}/site`}>{name}</Link></h4>}{dated.filter((c) => c.projectCode === code).map((c) => { const st = contractorState(c, today); return <div key={c.id} className="srow"><Link href={single ? `#${c.id}` : `/projects/${code}/site#${c.id}`}><span className="clip" style={{ display: "block", fontWeight: 600, fontSize: ".85rem" }}>{c.trade}</span></Link>
      <div className="track7" style={{ "--wk": (7 / span) * 100 } as React.CSSProperties} title={`${c.trade}: ${st.label}`}><span className="sr">{st.label}, {day(st.from)} to {day(st.to)}</span>{c.steps.filter((s) => s.inScope && s.due).map((s) => { const a = pc(s.start ?? s.due!), b = pc(add(s.due!, 1)); return b <= 0 || a >= 100 ? null : <span key={s.id} className={cls(s, today)} title={`${STEPS[s.step]}, ${day(s.start ?? s.due, false)} to ${day(s.due, false)}`} style={{ "--a": a, "--w": b - a } as React.CSSProperties} />; })}</div></div>; })}</Fragment>)}
    <div className="today" style={{ "--t": pc(today) } as React.CSSProperties} aria-hidden="true" /></div></div>
    <p className="key"><span><i style={{ background: "var(--done)" }} />Finished</span><span><i style={{ background: "var(--gold)" }} />Now</span><span><i style={{ background: "var(--critical)" }} />Late</span><span><i style={{ background: "var(--line-2)" }} />Coming</span><span><i style={{ background: "var(--charcoal)", width: 2 }} />Today</span></p></div>;
}

type Supplier = { id: string; name: string; ordered: boolean };
/** The contractors of one project, step by step. The next step has the button. */
export function Contractors({ code, rows, suppliers, today, canEdit }: { code: string; rows: Contractor[]; suppliers: Supplier[]; today: string; canEdit: boolean }) {
  const [dlg, setDlg] = useState<null | "add" | { edit: Contractor } | { dates: Contractor } | { drop: Contractor }>(null), close = () => setDlg(null), report = useReport(), [busy, go] = useTransition();
  const at = (k: string) => (dlg && typeof dlg === "object" && k in dlg ? (dlg as Record<string, Contractor>)[k] : null), run = (f: () => Promise<FormState>, msg?: string, back?: () => void) => go(async () => report(await safely(f), msg, back));
  const tick = (c: Contractor, s: Contractor["steps"][number], done: boolean) => run(() => tickStep(code, c.id, s.step, done), `${STEPS[s.step]} of ${c.trade} is ${done ? "finished" : "open again"}.`, done ? () => run(() => tickStep(code, c.id, s.step, false)) : undefined);
  const plan = rows.find((c) => c.id === at("dates")?.id), edit = at("edit"), drop = at("drop");
  return <Card id="contractors" title="Contractors" action={canEdit && <button type="button" className="btn sm gold" onClick={() => setDlg("add")}><Icon n="plus" s={16} />Add contractor</button>}>
    {rows.length === 0 ? <Empty icon="site" title="No contractor yet"><p>Add one per trade. Each gets the same seven steps, from site walk to handover.</p></Empty> : <div className="stack"><Schedule rows={rows} today={today} single /><div className="trades">{rows.map((c) => { const st = contractorState(c, today); return <section key={c.id} id={c.id} className="trade" aria-label={c.trade} style={{ scrollMarginTop: "8rem" }}>
      <div className="between wrap"><div><h3>{c.trade}</h3><p className="cap">{c.supplier ?? "Own team"}{c.contact && `, ${c.contact}`}{c.phone && <>, <a className="link" style={{ minHeight: 0 }} href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}>{c.phone}</a></>}</p></div><span className="row wrap"><Badge tone={st.tone}>{st.label}</Badge>{c.defects > 0 && <Badge tone="critical">{c.defects} open defect{c.defects > 1 ? "s" : ""}</Badge>}</span></div>
      <ol className="steps7">{c.steps.map((s) => <li key={s.id} className={!s.inScope ? "off" : cls(s, today)}><b>{STEPS[s.step]}</b>{!s.inScope ? <span className="cap">Not needed</span> : s.done ? <span className="cap num" title={`Finished by ${s.by}`}>Done {day(s.done, false)}</span> : <span className="cap num when">{!s.due ? "No date" : s.start && s.start !== s.due ? `${day(s.start, false)} – ${day(s.due, false)}` : day(s.due, false)}</span>}</li>)}</ol>
      {c.note && <p className="cap notes">{c.note}</p>}
      {canEdit && <div className="row wrap">{st.next && <button type="button" className="btn sm pri" disabled={busy} onClick={() => tick(c, st.next!, true)}>Finish {STEPS[st.next.step].toLowerCase()}</button>}<button type="button" className="btn sm" onClick={() => setDlg({ dates: c })} aria-label={`Dates of ${c.trade}`}>Dates</button>{st.done > 0 && <button type="button" className="btn sm ghost" disabled={busy} aria-label={`Undo last step of ${c.trade}`} onClick={() => tick(c, c.steps.filter((s) => s.done).at(-1)!, false)}>Undo last step</button>}<button type="button" className="btn sm ghost" aria-label={`Edit ${c.trade}`} onClick={() => setDlg({ edit: c })}>Edit</button></div>}</section>; })}</div></div>}
    <Dialog open={dlg === "add" || !!edit} onClose={close} title={edit ? "Edit contractor" : "Add contractor"}>{(dlg === "add" || edit) && <ContractorForm code={code} c={edit ?? undefined} suppliers={suppliers} onDone={close} onDrop={edit && !edit.steps.some((s) => s.done) ? () => setDlg({ drop: edit }) : undefined} />}</Dialog>
    <Dialog open={!!plan} onClose={close} title={`Dates, ${plan?.trade ?? ""}`}>{plan && <StepsForm key={plan.id} code={code} c={plan} onDone={close} />}</Dialog>
    <Confirm open={!!drop} title={`Remove ${drop?.trade}?`} body="Its dates are removed from the schedule. The history keeps who removed it." action="Remove contractor" onClose={close} onYes={() => drop && run(() => removeContractor(code, drop.id))} /></Card>;
}
function ContractorForm({ code, c, suppliers, onDone, onDrop }: { code: string; c?: Contractor; suppliers: Supplier[]; onDone: () => void; onDrop?: () => void }) {
  const [s, act, busy] = useAction(saveContractor.bind(null, code, c?.id ?? null), onDone), e = s?.fields ?? {}, all = c?.supplierId && !suppliers.some((x) => x.id === c.supplierId) ? [{ id: c.supplierId, name: c.supplier ?? "", ordered: false }, ...suppliers] : suppliers, near = all.filter((x) => x.ordered), rest = all.filter((x) => !x.ordered);
  const list = (xs: Supplier[]) => xs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>);
  return <ActionForm action={act} pending={busy} className="form" version={c?.version}><FormNote s={s} />
    <Field label="Trade" name="trade" list="trades" maxLength={60} defaultValue={c?.trade ?? ""} placeholder="For example Carpentry" error={e.trade} /><datalist id="trades">{TRADES.map((t) => <option key={t} value={t} />)}</datalist>
    <Field label="Company" name="supplier" as="select" defaultValue={c?.supplierId ?? ""} error={e.supplier} hint="From the supplier list in Procurement"><option value="">Own team</option>{near.length ? <><optgroup label="Has an order on this project">{list(near)}</optgroup><optgroup label="Others">{list(rest)}</optgroup></> : list(rest)}</Field>
    <Field label="Person on site" name="contact" full maxLength={120} hint="Name and phone of the person in charge there" defaultValue={c?.contact ?? ""} error={e.contact} />
    {!c && <><Field label="First day" name="from" type="date" error={e.from} /><Field label="Last day" name="to" type="date" error={e.to} /><p className="cap full">Optional. The seven steps share these days as a first proposal, and each date can be changed after.</p></>}
    <Field label="Note" name="note" as="textarea" rows={2} full maxLength={500} defaultValue={c?.note ?? ""} error={e.note} />
    {onDrop && <button type="button" className="btn sm danger" style={{ justifySelf: "start" }} onClick={onDrop}>Remove from schedule</button>}<Buttons onDone={onDone}>{c ? "Save changes" : "Add contractor"}</Buttons></ActionForm>;
}
function StepsForm({ code, c, onDone }: { code: string; c: Contractor; onDone: () => void }) {
  const [s, act, busy] = useAction(saveSteps.bind(null, code, c.id), onDone), e = s?.fields ?? {}, [off, setOff] = useState<Record<string, boolean>>(() => Object.fromEntries(c.steps.map((x) => [x.step, !x.inScope])));
  return <ActionForm action={act} pending={busy} className="stack" version={c.stepsVersion}><FormNote s={s} /><ul className="stepform">{c.steps.map((x) => <li key={x.id}><b>{STEPS[x.step]}{x.done && <span className="cap"><br />Done {day(x.done, false)}</span>}</b>
    {(["start", "due"] as const).map((k) => <input key={k} type="date" className="in" name={`${k}:${x.step}`} defaultValue={x[k] ?? ""} disabled={off[x.step]} aria-label={`${STEPS[x.step]}, ${k === "start" ? "from" : "until"}`} aria-invalid={!!e[`${k}:${x.step}`]} />)}
    {x.done ? <span className="chk" /> : <label className="check chk cap"><input type="checkbox" name={`off:${x.step}`} checked={off[x.step]} onChange={(v) => setOff({ ...off, [x.step]: v.target.checked })} />Not needed</label>}{(e[`start:${x.step}`] || e[`due:${x.step}`]) && <span className="err">{e[`start:${x.step}`] ?? e[`due:${x.step}`]}</span>}</li>)}</ul><Buttons onDone={onDone}>Save dates</Buttons></ActionForm>;
}
