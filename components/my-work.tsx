"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { setWorkStatus, type FormState } from "@/lib/actions";
import { CAUSES, day, daysBetween, WORK_CATEGORIES, type WorkRow } from "@/lib/domain";
import { Due, Empty, WorkBadge } from "./ui";
import { Dialog, FormNote, safely } from "./ui/client";
import { BlockForm, waLink } from "./work-form";

/** The page for site and office staff: what is mine, soonest first, one tap to move it on. */
export function MyWork({ rows, today, canEdit }: { rows: WorkRow[]; today: string; canEdit: boolean }) {
  const [msg, setMsg] = useState<FormState>(null), [busy, start] = useTransition(), [block, setBlock] = useState<WorkRow | null>(null), [last, setLast] = useState<WorkRow | null>(null);
  const set = (w: WorkRow, status: string) => start(async () => { const r = await safely(() => setWorkStatus(w.projectCode, w.id, status)); setMsg(r); setLast(!r?.error && status === "completed" ? w : null); });
  const groups: [string, WorkRow[]][] = [["Late", rows.filter((w) => w.due && w.due < today)], ["Next 7 days", rows.filter((w) => w.due && w.due >= today && daysBetween(today, w.due) <= 7)], ["Later", rows.filter((w) => !w.due || daysBetween(today, w.due) > 7)]];
  return <div className="stack">
    <div aria-live="polite" className="live">{msg?.error && <FormNote s={msg} />}{last && <p className="note t-done between">{last.title} is done.<button className="btn sm" disabled={busy} onClick={() => set(last, "in_progress")}>Undo</button></p>}</div>
    {rows.length === 0 && <div className="card"><Empty title="Nothing assigned to you"><p>Work items appear here as soon as someone assigns them to you.</p><Link href="/work" className="btn">See all work items</Link></Empty></div>}
    {groups.filter(([, g]) => g.length).map(([name, g]) => <section key={name} className="stack"><h2>{name} <span className="mute num">{g.length}</span></h2><div className="mine">{g.map((w) => <article key={w.id} className="card">
      <div className="between"><Link className="cap" href={`/projects/${w.projectCode}#work`}>{w.projectName}</Link><WorkBadge w={w} today={today} /></div>
      <h3>{w.title}</h3>
      <p className="cap">{WORK_CATEGORIES[w.category]}, <Due due={w.due} today={today} />{w.due && ` (${day(w.due, false)})`}<br />{w.location}{w.outside && `, ${w.outside}`}</p>
      {w.waitingFor && <p className="note t-pending">Waiting for {CAUSES[w.waitingFor].toLowerCase()}</p>}{w.description && <p className="notes">{w.description}</p>}
      {canEdit && <div className="acts3">{w.status === "in_progress" ? <button className="btn" disabled={busy} onClick={() => setBlock(w)}>Blocked</button> : <button className="btn" disabled={busy} onClick={() => set(w, "in_progress")}>{w.status === "on_hold" ? "Resume" : "Start"}</button>}<button className="btn pri" disabled={busy} onClick={() => set(w, "completed")}>Done</button></div>}
      <a className="link" href={waLink(w)} target="_blank" rel="noreferrer">Send by WhatsApp</a>
    </article>)}</div></section>)}
    <Dialog open={!!block} onClose={() => setBlock(null)} title="What is it waiting for?">{block && <BlockForm w={block} onDone={() => setBlock(null)} />}</Dialog>
  </div>;
}
