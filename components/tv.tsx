"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { isDated, type DashboardData } from "@/lib/domain";
import { delayText } from "./project-card";
import { Progress, ProjectBadge } from "./ui";
import { Marquee } from "./ui/client";
/** Read from across the room. Refreshes itself every minute. No money: visitors can see this screen. */
export function TvBoard({ data, company }: { data: DashboardData; company: string }) {
  const router = useRouter(), s = data.stats, alerts = data.alerts.filter((a) => !a.kind.startsWith("Payment"));
  useEffect(() => { const t = setInterval(() => router.refresh(), 60000); return () => clearInterval(t); }, [router]);
  const active = data.projects.filter((p) => p.status === "active"), n: [string, string | number, string][] = [["Active", s.active, "au"], ["In progress", s.started, ""], ["Delayed", s.delayed, s.delayed ? "hot" : ""], ["Due in 7 days", s.dueSoon, ""], ["Open design items", s.design, ""], ["Site issues", s.siteIssues, ""], ["Procurement", s.procurement, ""], ["Overdue items", s.overdue, s.overdue ? "hot" : ""]];
  return <main className="tv dark"><header><Link href="/" aria-label="Back to dashboard"><img src="/logo.png" alt={company} /></Link><h1>Project Dashboard</h1><span>{data.projects[0]?.isDemo ? "DEMO DATA, " : ""}{new Date(`${data.today}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</span></header>
    <div className="nums">{n.map(([l, v, c]) => <div key={l} className={c}><b>{v}</b>{l}</div>)}</div>
    <div className="rows">{active.slice(0, 10).map((p) => <div key={p.id}><span className="num">{p.code}</span><b className="clip">{p.name}</b><span className="clip">{p.managerName}</span><span className="clip" style={p.delayDays > 0 ? { color: "#ff9c92" } : undefined}>{p.delayDays > 0 || !isDated(p) ? delayText(p, data.today) : "On programme"}</span><Progress value={p.progress} planned={p.planned} /><span className="pct">{p.progress ?? "–"}{p.progress !== null && "%"}</span><ProjectBadge p={p} /></div>)}{active.length > 10 && <p>+{active.length - 10} more active project{active.length > 11 ? "s" : ""}</p>}</div>
    {alerts.length > 0 && <Marquee label={`${alerts.length} alerts`} seconds={alerts.length * 9}>{alerts.map((a) => <li key={a.key}><Link href={a.href}><span className={`dot t-${a.tone}`} /><b>{a.kind}</b>{a.text}</Link></li>)}</Marquee>}</main>;
}
