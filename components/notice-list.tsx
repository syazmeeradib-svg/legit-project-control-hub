"use client";
import Link from "next/link";
import { useState } from "react";
import { markRead } from "@/lib/actions";
import { when, type NoticeRow } from "@/lib/domain";
import { Empty } from "./ui";
export function NoticeList({ rows }: { rows: NoticeRow[] }) {
  const [only, setOnly] = useState(false), list = only ? rows.filter((n) => !n.read) : rows, unread = rows.some((n) => !n.read);
  return <><div className="between wrap" style={{ marginBottom: ".5rem" }}><div className="seg" role="group" aria-label="Show"><button aria-pressed={!only} onClick={() => setOnly(false)}>All</button><button aria-pressed={only} onClick={() => setOnly(true)}>Unread</button></div>{unread && <button className="btn sm" onClick={() => markRead(null)}>Mark all read</button>}</div>
    {list.length === 0 ? <Empty icon="bell" title="No notifications" /> : <ul className="list">{list.map((n) => <li key={n.id}><Link className="li" href={n.projectCode ? `/projects/${n.projectCode}` : "/notifications"} onClick={() => { if (!n.read) markRead(n.id); }}><span className={`dot ${n.kind.includes("overdue") ? "t-critical" : ""}`} style={{ visibility: n.read ? "hidden" : undefined }} /><span className="txt" style={{ fontWeight: n.read ? 400 : 600 }}>{n.title}{!n.read && <span className="sr"> (unread)</span>}</span><span className="cap num">{n.projectCode}</span><span className="cap num">{when(n.at)}</span></Link></li>)}</ul>}</>;
}
