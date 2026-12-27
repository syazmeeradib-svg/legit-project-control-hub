"use client";
import Link from "next/link";
import { useState } from "react";
import { markRead } from "@/lib/actions";
import { when, type NoticeRow } from "@/lib/domain";
import { Empty } from "./ui";
/** Opens the part of the project page that the notice is about. */
export const noticeHref = (n: NoticeRow) => !n.projectCode ? "/notifications" : n.ref ? `/procurement/requests/${n.ref}` : n.kind.startsWith("bill") ? "/bills" : n.kind.startsWith("quote") ? `/sales/${n.projectCode}` : n.kind === "drawing" ? `/design/${n.projectCode}#drawings` : n.kind.startsWith("defect") ? `/projects/${n.projectCode}/site#defects` : n.kind.startsWith("site_") ? `/projects/${n.projectCode}/site#contractors` : `/projects/${n.projectCode}${n.kind.startsWith("payment") ? "#payments" : n.kind.startsWith("milestone") ? "#programme" : n.kind.startsWith("task") ? "#work" : ""}`;
export function NoticeList({ rows }: { rows: NoticeRow[] }) {
  const [only, setOnly] = useState(false), list = only ? rows.filter((n) => !n.read) : rows, unread = rows.some((n) => !n.read);
  return <><div className="between wrap" style={{ marginBottom: ".5rem" }}><div className="seg" role="group" aria-label="Show"><button aria-pressed={!only} onClick={() => setOnly(false)}>All</button><button aria-pressed={only} onClick={() => setOnly(true)}>Unread</button></div>{unread && <button className="btn sm" onClick={() => markRead(null)}>Mark all read</button>}</div>
    {list.length === 0 ? <Empty icon="bell" title="No notifications" /> : <ul className="list">{list.map((n) => <li key={n.id}><Link className="li notice" href={noticeHref(n)} onClick={() => { if (!n.read) markRead(n.id); }}><span className={`dot ${n.kind.includes("overdue") ? "t-critical" : ""}`} style={{ visibility: n.read ? "hidden" : undefined }} /><span className="txt" style={{ fontWeight: n.read ? 400 : 600 }}>{n.title}{!n.read && <span className="sr"> (unread)</span>}</span><span className="cap num">{n.projectCode && !n.title.includes(n.projectCode) && `${n.projectCode}, `}{when(n.at)}</span></Link></li>)}</ul>}</>;
}
