"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { FormState } from "@/lib/actions";
import { day, DEFECT_STATES, isOpenDefect, type Defect } from "@/lib/domain";
import { moveDefect, saveDefect } from "@/lib/site-actions";
import { Badge, Card, Due, Empty, Icon } from "./ui";
import { ActionForm, Dialog, Field, FormNote, safely, useAction, useLeave, useReport } from "./ui/client";
import { AddFiles, Photos, PickFiles, saveThenSend, useUpload } from "./ui/files";
import { Buttons } from "./work-form";

const SHOW: [string, (d: Defect) => boolean][] = [["Open", isOpenDefect], ["To check", (d) => d.status === "fixed"], ["Closed", (d) => !isOpenDefect(d)], ["All", () => true]];
type Opt = { id: string; label: string };
/** Cards with a photo, so a defect is recognised at a glance on site. Without `add` the list is for reading across projects. */
export function Defects({ rows, today, add, me, canEdit, showProject, open: first }: { rows: Defect[]; today: string; me: string; canEdit: boolean; add?: { code: string; contractors: Opt[]; issues: Opt[] }; showProject?: boolean; open?: string }) {
  const [show, setShow] = useState(0), [id, setId] = useState(first ?? ""), [form, setForm] = useState(false), [n, setN] = useState(24), list = rows.filter(SHOW[show][1]), d = rows.find((x) => x.id === id);
  return <Card id="defects" title="Defects" action={add && canEdit && <button type="button" className="btn sm gold" onClick={() => setForm(true)}><Icon n="plus" s={16} />Add defect</button>}>
    {rows.length === 0 ? <Empty icon="check" title="No defects recorded">{add && <p>Record what is wrong with a photo, and who has to fix it by when.</p>}</Empty> : <div className="stack"><div className="seg scrollx" role="group" aria-label="Show defects" style={{ justifySelf: "start" }}>{SHOW.map(([l, is], i) => <button key={l} type="button" aria-pressed={show === i} onClick={() => { setShow(i); setN(24); }}>{l} <span className="num">{rows.filter(is).length}</span></button>)}</div>
      {list.length === 0 ? <p className="mute">Nothing here.</p> : <div className="dfs">{list.slice(0, n).map((x) => { const pic = x.photos.find((p) => p.phase === (isOpenDefect(x) && x.status !== "fixed" ? "before" : "after")) ?? x.photos[0]; return <button key={x.id} type="button" className="df" onClick={() => setId(x.id)}><span className="pic">{pic ? <img src={`/api/files/${pic.id}?p=1`} alt="" loading="lazy" /> : <Icon n="camera" s={22} />}</span><span className="stack" style={{ gap: ".35rem" }}><span className="row wrap"><Badge tone={DEFECT_STATES[x.status][1]}>{DEFECT_STATES[x.status][0]}</Badge>{x.major && isOpenDefect(x) && <Badge tone="critical">Major</Badge>}</span><b>{x.title}</b><span className="cap">{showProject ? x.projectName : [x.place, x.contractor].filter(Boolean).join(", ") || `Defect ${x.no}`}</span>{x.status === "open" && x.due && <span className="cap"><Due due={x.due} today={today} /></span>}</span></button>; })}</div>}
      {list.length > n && <button type="button" className="btn" onClick={() => setN(n + 24)}>Show 24 more of {list.length}</button>}</div>}
    <Dialog open={!!d} onClose={() => setId("")} title={d ? `Defect ${d.no}` : ""}>{d && <View key={d.id} d={d} today={today} me={me} canEdit={canEdit} showProject={showProject} add={add} />}</Dialog>
    <Dialog open={form} onClose={() => setForm(false)} title="Add defect">{form && add && <DefectForm add={add} onDone={() => setForm(false)} />}</Dialog></Card>;
}

function View({ d, today, me, canEdit, showProject, add }: { d: Defect; today: string; me: string; canEdit: boolean; showProject?: boolean; add?: { code: string; contractors: Opt[]; issues: Opt[] } }) {
  const [ask, setAsk] = useState<"" | "open" | "cancelled" | "edit">(""), report = useReport(), [busy, go] = useTransition(), run = (to: string) => go(async () => report(await safely(() => moveDefect(d.projectCode, d.id, to)))), live = isOpenDefect(d), after = d.photos.filter((p) => p.phase === "after"), before = d.photos.filter((p) => p.phase === "before");
  const wa = `https://wa.me/?text=${encodeURIComponent([`*${d.projectName}*`, `Defect ${d.no}: ${d.title}`, d.place && `Place: ${d.place}`, `Site: ${d.location}`, d.due && `Fix by: ${day(d.due)}`, d.detail].filter(Boolean).join("\n"))}`;
  if (ask === "edit" && add) return <DefectForm add={add} d={d} onDone={() => setAsk("")} />;
  if (ask === "open" || ask === "cancelled") return <Why d={d} to={ask} onDone={() => setAsk("")} />;
  return <div className="stack"><div className="row wrap"><Badge tone={DEFECT_STATES[d.status][1]}>{DEFECT_STATES[d.status][0]}</Badge>{d.major && <Badge tone="critical">Major</Badge>}{d.foundBy === "client" && <Badge tone="idle">Found by the client</Badge>}</div>
    <p style={{ fontWeight: 700, fontSize: "1.05rem" }}>{d.title}</p>{d.detail && <p className="notes">{d.detail}</p>}
    <dl className="facts">{([...(showProject ? [["Project", <Link key="p" className="link" href={`/projects/${d.projectCode}/site`}>{d.projectName}</Link>]] : []), ["Place", d.place ?? "Not given"], ["Contractor", d.contractor ?? "Not given"], ["Fix by", d.due ? <span key="d">{day(d.due)}{d.status === "open" && <span className="cap"> (<Due due={d.due} today={today} />)</span>}</span> : "No date"], ["Recorded", `${d.raisedBy}, ${day(d.raisedOn, false)}`], ...(d.task ? [["Site issue", d.task]] : []), ...(d.fixedOn ? [["Fixed", `${d.fixedBy}, ${day(d.fixedOn, false)}`]] : []), ...(d.closedOn ? [[d.status === "closed" ? "Checked" : "Closed", `${d.closedBy}, ${day(d.closedOn, false)}${d.status === "closed" && d.closedBy === d.fixedBy ? " (same person)" : ""}`]] : [])] as [string, React.ReactNode][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {d.note && <p className="note t-pending"><b>{d.noteBy}</b>: {d.note}</p>}
    <div className="pair">{([["Before", before, "before"], ["After the fix", after, "after"]] as const).map(([l, ps, phase]) => <div key={l}><h3>{l}</h3>{ps.length ? <Photos code={d.projectCode} photos={ps} label={`${l} photo`} canRemove={(p) => canEdit && live && p.byId === me} /> : <p className="cap">No photo yet.</p>}{canEdit && live && <AddFiles photos to={{ code: d.projectCode, folder: "site_reports", defect: d.id, phase }}>Add photos</AddFiles>}</div>)}</div>
    {canEdit && <div className="row wrap">{d.status === "open" && <button type="button" className="btn pri" disabled={busy} onClick={() => run("fixed")}>Mark as fixed</button>}
      {d.status === "fixed" && <><button type="button" className="btn pri" disabled={busy || !after.length} onClick={() => run("closed")}>Check and close</button><button type="button" className="btn" onClick={() => setAsk("open")}>Not fixed yet</button></>}{!live && <button type="button" className="btn" onClick={() => setAsk("open")}>Reopen</button>}
      <a className="btn" href={wa} target="_blank" rel="noreferrer">WhatsApp</a>{live && add && <button type="button" className="btn ghost" onClick={() => setAsk("edit")}>Edit</button>}{live && <button type="button" className="btn ghost" onClick={() => setAsk("cancelled")}>Not a defect</button>}</div>}
    {canEdit && d.status === "fixed" && !after.length && <p className="cap">Add a photo taken after the fix, then it can be closed.</p>}</div>;
}
function Why({ d, to, onDone }: { d: Defect; to: "open" | "cancelled"; onDone: () => void }) {
  const [s, act, busy] = useAction((_, f) => moveDefect(d.projectCode, d.id, to, String(f.get("note") ?? "")), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p><b>{d.title}</b></p><Field label={to === "open" ? "What is still wrong" : "Why this is not a defect"} name="note" maxLength={300} error={s?.fields?.note} autoFocus /><Buttons onDone={onDone}>{to === "open" ? "Send back to fix" : "Mark as not a defect"}</Buttons></ActionForm>;
}
function DefectForm({ add, d, onDone }: { add: { code: string; contractors: Opt[]; issues: Opt[] }; d?: Defect; onDone: () => void }) {
  const up = useUpload(), [files, setFiles] = useState<File[]>([]), [s, act, busy] = useAction((p: FormState, f) => saveThenSend(() => saveDefect(add.code, d?.id ?? null, p, f), up, files, { code: add.code, folder: "site_reports", defect: String(f.get("id")), phase: "before" }, setFiles), onDone), e = s?.fields ?? {}, leave = useLeave(onDone), [more, setMore] = useState(!!d);
  return <ActionForm action={act} pending={busy} className="form" version={d?.version}><FormNote s={s} />
    {!d && <div className="full"><PickFiles photos files={files} onPick={setFiles} disabled={busy} /></div>}
    <Field label="What is wrong" name="title" full maxLength={160} defaultValue={d?.title ?? ""} placeholder="For example door scratches the floor" error={e.title} />
    <Field label="Place" name="place" maxLength={120} defaultValue={d?.place ?? ""} placeholder="For example master bathroom" error={e.place} /><Field label="Fix by" name="due" type="date" defaultValue={d?.due ?? ""} error={e.due} />
    <Field label="Contractor" name="contractor" as="select" full defaultValue={d?.contractorId ?? ""} error={e.contractor}><option value="">Not decided</option>{add.contractors.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Field>
    <label className="check full"><input type="checkbox" name="major" defaultChecked={d?.major} /><span><b>Major</b><br /><span className="cap">Unsafe, leaking or not usable. It has to be closed before the handover.</span></span></label>
    <div className={`extra${more ? " on" : ""}`}><Field label="Found by" name="found" as="select" defaultValue={d?.foundBy ?? "us"}><option value="us">Our team</option><option value="client">The client</option></Field>{!d && add.issues.length > 0 && <Field label="From site issue" name="task" as="select" error={e.task}><option value="">None</option>{add.issues.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Field>}<Field label="Details" name="detail" as="textarea" rows={2} full maxLength={1000} defaultValue={d?.detail ?? ""} error={e.detail} /></div>
    {!more && <button type="button" className="btn sm full short" onClick={() => setMore(true)}>More details</button>}
    <div className="full row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={leave}>Cancel</button><button className="btn pri" disabled={busy}>{busy ? up.busy ? `Sending photos ${up.busy}` : "Saving…" : d ? "Save changes" : "Save defect"}</button></div></ActionForm>;
}
