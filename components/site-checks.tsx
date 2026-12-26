"use client";
import { useState, useTransition } from "react";
import type { FormState } from "@/lib/actions";
import { day, isOpenDefect, when, type Check, type Defect, type FileRow, type Handover } from "@/lib/domain";
import { addCheck, planHandover, reopenHandover, setCheck, signHandover, startChecks } from "@/lib/site-actions";
import { Badge, Card, Due, Empty, Icon } from "./ui";
import { ActionForm, Dialog, Field, FormNote, safely, useAction, useReport } from "./ui/client";
import { AddFiles, RemoveFile } from "./ui/files";
import { Buttons } from "./work-form";

const useRun = () => { const report = useReport(), [busy, go] = useTransition(); return { busy, run: (f: () => Promise<FormState>, msg?: string) => go(async () => report(await safely(f), msg)) }; };
/** One tick per line, big enough for a thumb. Who ticked it and when is kept. */
export function CheckList({ code, list, items, canEdit, locked, empty }: { code: string; list: "start" | "handover"; items: Check[]; canEdit: boolean; locked?: boolean; empty: string }) {
  const { busy, run } = useRun(), can = canEdit && !locked, [more, setMore] = useState(false);
  if (!items.length) return <Empty icon="work" title="Checklist not started"><p>{empty}</p>{can && <button type="button" className="btn pri" disabled={busy} onClick={() => run(() => startChecks(code, list))}>Start checklist</button>}</Empty>;
  return <><ul className="checks">{items.map((c) => <li key={c.id} className={c.state === "not_needed" ? "skip" : ""}><button type="button" role="checkbox" aria-checked={c.state === "ready"} aria-label={c.label} className="box" disabled={!can || busy} onClick={() => run(() => setCheck(code, c.id, c.state === "ready" ? "open" : "ready"), c.state === "ready" ? "Open again." : "Ticked.")}>{c.state === "ready" && <Icon n="check" s={17} />}</button>
    <span className="txt"><b>{c.label}</b>{c.state !== "open" && <span className="cap"><br />{c.state === "not_needed" ? "Not needed, " : ""}{c.by}{c.at && `, ${when(c.at)}`}</span>}</span>{can && c.state !== "ready" && <button type="button" className="link" disabled={busy} aria-label={`${c.state === "not_needed" ? "Needed after all" : "Not needed"}: ${c.label}`} onClick={() => run(() => setCheck(code, c.id, c.state === "not_needed" ? "open" : "not_needed"), "Saved.")}>{c.state === "not_needed" ? "Needed" : "Not needed"}</button>}</li>)}</ul>
    {can && (more ? <AddCheck code={code} list={list} onDone={() => setMore(false)} /> : <button type="button" className="btn sm" style={{ marginTop: ".75rem" }} onClick={() => setMore(true)}>Add a line</button>)}</>;
}
function AddCheck({ code, list, onDone }: { code: string; list: string; onDone: () => void }) {
  const [s, act, busy] = useAction(addCheck.bind(null, code, list), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><Field label="What else has to be ready" name="label" maxLength={160} error={s?.fields?.label} autoFocus /><Buttons onDone={onDone}>Add line</Buttons></ActionForm>;
}
export const ticked = (items: Check[]) => items.filter((c) => c.state !== "open").length;

/** One handover record per project: what is still in the way, then the signature. */
export function HandoverCard({ code, handover: h, checks, defects, files, today, canEdit, me, target }: { code: string; handover: Handover | null; checks: Check[]; defects: Defect[]; files: FileRow[]; today: string; canEdit: boolean; me: string; target: string | null }) {
  const [dlg, setDlg] = useState<"" | "plan" | "sign" | "reopen">(""), close = () => setDlg(""), open = defects.filter(isOpenDefect), major = open.filter((d) => d.major).length, minor = open.length - major, left = checks.length - ticked(checks), signed = !!h?.signedOn;
  const stops = [!checks.length ? "The checklist is not started" : left > 0 && `${left} check${left > 1 ? "s" : ""} still open`, major > 0 && `${major} major defect${major > 1 ? "s" : ""} still open`].filter((x): x is string => !!x);
  return <Card id="handover" title="Handover" action={signed ? <Badge tone="done">Signed</Badge> : canEdit && <button type="button" className="btn sm" onClick={() => setDlg("plan")}>{h ? "Change plan" : "Plan handover"}</button>}><div className="stack">
    <dl className="facts">{(signed ? [["Handed over", day(h!.signedOn)], ["Received by", h!.receivedBy], ["Recorded by", h!.signedBy], ["Minor defects at handover", String(h!.minorOpen ?? 0)], ["Defect liability until", h!.until ? <span key="u">{day(h!.until)}{h!.until >= today && <span className="cap"> (<Due due={h!.until} today={today} open={false} />)</span>}</span> : "Not set"]] : [["Planned", h?.planned ? <span key="p">{day(h.planned)} <span className="cap">(<Due due={h.planned} today={today} />)</span></span> : "Not planned"], ["Project target", day(target)], ["Defect liability until", h?.until ? day(h.until) : "Not set"], ["Open defects", open.length ? `${major} major, ${minor} minor` : "None"]] as [string, React.ReactNode][]).map(([k, v]) => <div key={k as string}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {h?.note && <p className="notes">{h.note}</p>}
    <CheckList code={code} list="handover" items={checks} canEdit={canEdit} locked={signed} empty="What has to be ready before the keys go to the client." />
    <div className="stack" style={{ gap: ".5rem" }}><div className="between wrap"><h3>Handover documents</h3>{canEdit && !signed && <AddFiles to={{ code, folder: "handover" }}>Add files</AddFiles>}</div>{files.length ? <ul className="list">{files.map((f) => <li key={f.id} className="li"><Icon n="docs" /><span className="txt"><a className="ttl" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">{f.name}</a><br /><span className="cap">{f.by}, {when(f.at)}</span></span>{canEdit && !signed && f.byId === me && <RemoveFile code={code} id={f.id} name={f.name} />}</li>)}</ul> : <p className="cap">For example the signed handover form, warranty cards and as-built drawings.</p>}</div>
    {!signed && canEdit && (stops.length ? <p className="note t-idle">Before signing: {stops.map((s, i) => (i ? s.toLowerCase() : s)).join(", ")}.</p> : <div className="turn"><p className="grow">Everything is ready.{minor > 0 && ` ${minor} minor defect${minor > 1 ? "s stay" : " stays"} on the list and ${minor > 1 ? "are" : "is"} fixed after the handover.`}</p><button type="button" className="btn pri" onClick={() => setDlg("sign")}>Record the handover</button></div>)}
    {signed && canEdit && <div><button type="button" className="btn sm ghost" onClick={() => setDlg("reopen")}>Reopen handover</button></div>}</div>
    <Dialog open={dlg === "plan"} onClose={close} title="Handover plan">{dlg === "plan" && <PlanForm code={code} h={h} onDone={close} />}</Dialog><Dialog open={dlg === "sign"} onClose={close} title="Record the handover">{dlg === "sign" && <SignForm code={code} h={h} today={today} onDone={close} />}</Dialog><Dialog open={dlg === "reopen"} onClose={close} title="Reopen the handover?">{dlg === "reopen" && <Reopen code={code} onDone={close} />}</Dialog></Card>;
}
const UNTIL = "From the contract. The system does not assume a period.";
function PlanForm({ code, h, onDone }: { code: string; h: Handover | null; onDone: () => void }) {
  const [s, act, busy] = useAction(planHandover.bind(null, code), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} /><Field label="Planned day" name="planned" type="date" defaultValue={h?.planned ?? ""} error={e.planned} /><Field label="Defect liability until" name="until" type="date" hint={UNTIL} defaultValue={h?.until ?? ""} error={e.until} /><Field label="Note" name="note" as="textarea" rows={3} full maxLength={1000} hint="For example who attends, and what the client asked to see" defaultValue={h?.note ?? ""} error={e.note} /><Buttons onDone={onDone}>Save plan</Buttons></ActionForm>;
}
function SignForm({ code, h, today, onDone }: { code: string; h: Handover | null; today: string; onDone: () => void }) {
  const [s, act, busy] = useAction(signHandover.bind(null, code), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} /><Field label="Signed on" name="on" type="date" defaultValue={today} error={e.on} /><Field label="Received by" name="received" maxLength={160} hint="Name on the client's side" error={e.received} /><Field label="Defect liability until" name="until" type="date" full hint={UNTIL} defaultValue={h?.until ?? ""} error={e.until} /><p className="cap full">After this the checklist and the handover documents are locked. New defects can still be recorded.</p><Buttons onDone={onDone}>Record handover</Buttons></ActionForm>;
}
function Reopen({ code, onDone }: { code: string; onDone: () => void }) {
  const [s, act, busy] = useAction(reopenHandover.bind(null, code), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p>The signature is taken back and the checklist opens again. The reason stays in the history.</p><Field label="Reason" name="reason" maxLength={300} error={s?.fields?.reason} autoFocus /><Buttons onDone={onDone}>Reopen handover</Buttons></ActionForm>;
}
