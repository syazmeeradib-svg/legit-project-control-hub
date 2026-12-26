"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { switchWorkspace } from "@/lib/actions";
import { day, health, HEALTH, PRIORITIES, rm, rmShort, when, type DashboardData, type ProjectRow } from "@/lib/domain";
import { Avatar, Badge, Due, Empty, Icon, WorkBadge } from "./ui";
import { Axo } from "./ui/axo";
import { Donut, Meter } from "./ui/charts";
import { Marquee, useParallax } from "./ui/client";
import { useUrlFilters } from "./ui/filters";
import { Person } from "./ui/person";

const isClosing = (p: ProjectRow) => p.status === "active" && (p.stage === "handover" || p.stage === "rectification");
const FILTERS: [key: string, label: string, test: (p: ProjectRow) => boolean][] = [
  ["", "All", () => true], ["active", "In progress", (p) => p.status === "active"], ["at_risk", "At risk", (p) => health(p).key === "at_risk"], ["delayed", "Delayed", (p) => health(p).key === "delayed"], ["handover", "Handover", isClosing], ["on_hold", "On hold", (p) => p.status === "on_hold"],
];
const KPI = { "": ["Total projects", "box"], active: ["In progress", "play"], at_risk: ["At risk", "alert"], delayed: ["Delayed", "clock"], handover: ["Handover", "handover"], on_hold: ["On hold", "pause"] } as const;

export function Dashboard({ data, name, canEdit }: { data: DashboardData; name: string; canEdit: boolean }) {
  const { stats: s, projects, today } = data, [f, setF] = useUrlFilters({ show: "", q: "" }), [all, setAll] = useState(false), scene = useParallax<HTMLDivElement>(false);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([k, , t]) => [k, projects.filter(t).length])), [projects]);
  const test = FILTERS.find(([k]) => k === f.show)?.[2] ?? (() => true), q = f.q.trim().toLowerCase();
  const shown = projects.filter((p) => test(p) && (!q || `${p.code} ${p.name} ${p.clientName} ${p.location} ${p.salesName ?? ""}`.toLowerCase().includes(q)));
  const active = projects.filter((p) => p.status === "active"), measured = active.filter((p) => p.progress !== null && p.planned !== null);
  // A project without dates cannot be compared with its programme, so it stays out of the average.
  const avg = (k: "progress" | "planned") => (measured.length ? Math.round(measured.reduce((a, p) => a + (p[k] ?? 0), 0) / measured.length) : null), done = avg("progress"), planned = avg("planned");
  const band = (lo: number, hi: number) => active.filter((p) => (p.progress ?? 0) >= lo && (p.progress ?? 0) < hi).length;
  const collected = s.paymentScheduled ? Math.round((s.paymentReceived / s.paymentScheduled) * 100) : 0;
  const upcoming = active.filter((p) => p.nextMilestone && p.nextMilestoneDue).sort((a, b) => a.nextMilestoneDue!.localeCompare(b.nextMilestoneDue!)).slice(0, 5);
  const longDate = new Date(`${today}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

  return <>
    <div className="phead2"><span className="tileic"><Icon n="home" s={28} /></span><div className="txt"><h1>Project Dashboard</h1><p className="mute">{longDate}. {active.length ? counts.delayed || counts.at_risk ? `${counts.delayed} delayed and ${counts.at_risk} at risk.` : "Every active project is on track." : `Welcome, ${name.split(" ")[0]}.`}</p></div>
      <div className="acts"><div className="scene" ref={scene} aria-hidden="true"><Axo spread={0} /></div>{canEdit && <Link href="/projects/new" className="btn pri"><Icon n="plus" s={18} />New project</Link>}</div></div>

    <div className="kpis" role="group" aria-label="Show in the table">{FILTERS.map(([k]) => <button key={k} type="button" className={`kpi${k === "delayed" && counts[k] ? " hot" : k === "at_risk" && counts[k] ? " warn" : ""}`} aria-pressed={f.show === k} onClick={() => setF({ ...f, show: k })}><Icon n={KPI[k as ""][1]} /><span><b>{counts[k]}</b>{KPI[k as ""][0]}</span></button>)}</div>

    <div className="stack">
      {projects.length === 0 ? <div className="card"><Empty icon="projects" title="No projects yet"><p>Create the first project, or look around with demo data. Demo records are fictional and never mix with live ones.</p><div className="row wrap">{canEdit && <Link href="/projects/new" className="btn pri">Create a project</Link>}<form action={switchWorkspace}><button name="to" value="demo" className="btn">Open demo data</button></form></div></Empty></div>
        : <section className="card board" aria-label="Project overview"><header><h2>Project overview <span className="mute" role="status">({shown.length}{shown.length < projects.length && ` of ${projects.length}`})</span></h2>
          <div className="row wrap"><input className="pick" style={{ background: "var(--card)", paddingRight: ".85rem", width: "14rem", cursor: "text" }} type="search" placeholder="Search project" aria-label="Search project" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />{(f.q || f.show) && <button type="button" className="btn ghost sm" onClick={() => setF({ show: "", q: "" })}>Show all</button>}</div></header>
          {shown.length ? <Board rows={shown} today={today} /> : <Empty icon="search" title="No project matches"><button type="button" className="btn" onClick={() => setF({ show: "", q: "" })}>Show all</button></Empty>}</section>}

      {data.alerts.length > 0 && <Marquee label={`${data.alertsTotal} alerts`} seconds={Math.max(30, data.alerts.length * 7)}>{data.alerts.map((a) => <li key={a.key}><Link href={a.href}><span className={`dot t-${a.tone}`} /><b>{a.kind}</b>{a.text}</Link></li>)}</Marquee>}

      <div className="four">
        <section className="card"><header><h2>Project progress</h2></header><Donut label="Active projects by progress" parts={[{ label: "85% and above", n: band(85, 101), color: "var(--done)" }, { label: "50 to 84%", n: band(50, 85), color: "var(--gold)" }, { label: "Below 50%", n: band(0, 50), color: "var(--line-2)" }]} centre={<><b>{done ?? "–"}{done !== null && "%"}</b>average</>} />
          <p className="cap" style={{ marginTop: "1rem" }}>{done === null ? "Set every milestone date on a project to measure progress." : planned! > done ? `The programmes expect ${planned}% by today, so ${planned! - done} points behind.` : `The programmes expect ${planned}% by today.`}</p></section>
        <section className="card"><header><h2>Client payment</h2></header><p className="money">{rmShort(s.paymentReceived)}</p><p className="cap" style={{ marginBottom: ".75rem" }}>received of {rmShort(s.paymentScheduled)}, {collected}%</p><Meter value={collected} color="var(--done)" />
          <ul className="rows" style={{ marginTop: ".75rem" }}><li><Link href="/payments">Outstanding client payments<span className="pill">{rmShort(s.paymentDue)}</span></Link></li><li><Link href="/payments?late=1">Overdue<span className={`pill ${s.paymentOverdue ? "hot" : "zero"}`}>{rmShort(s.paymentOverdue)}</span></Link></li></ul></section>
        <section className="card"><header><h2>Needs attention</h2></header><ul className="rows">{data.attention.map((a) => <li key={a.label}><Link href={a.href}>{a.label}<span className={`pill ${a.n === 0 ? "zero" : a.hot ? "hot" : ""}`}>{a.n}</span></Link></li>)}</ul></section>
        <section className="card"><header><h2>Next milestones</h2></header>{upcoming.length === 0 ? <p className="mute">No dated milestone is open.</p> : <ul className="rows">{upcoming.map((p) => <li key={p.id}><Link href={`/projects/${p.code}#programme`} style={{ justifyContent: "flex-start", paddingBlock: ".35rem" }}><span className={`pill ${p.nextMilestoneDue! < today ? "hot" : ""}`}>{day(p.nextMilestoneDue, false)}</span><span className="grow" style={{ lineHeight: 1.3 }}>{p.nextMilestone}<br /><span className="cap">{p.name}</span></span></Link></li>)}</ul>}</section>
      </div>

      <div className="cols" style={{ marginTop: 0 }}>
        <section className="card"><header><h2>Upcoming deadlines</h2><Link href="/work" className="link">All work items</Link></header>
          {data.deadlines.length === 0 ? <Empty icon="calendar" title="No open deadlines" /> : <ul className="list">{data.deadlines.map((w) => <li key={w.id}><Link className="li" href={`/projects/${w.projectCode}#work`}><Avatar name={w.assignee} /><span className="txt"><span className="ttl">{w.title}</span><br /><span className="cap">{w.projectName}, {w.assignee ?? "unassigned"}{w.priority === "high" || w.priority === "urgent" ? `, ${PRIORITIES[w.priority].toLowerCase()} priority` : ""}</span></span><span style={{ textAlign: "right", display: "grid", gap: ".25rem", justifyItems: "end" }}><Due due={w.due} today={today} /><WorkBadge w={w} today={today} /></span></Link></li>)}</ul>}</section>
        <section className="card"><header><h2>Project alerts</h2><span className="cap">{data.alertsTotal}</span></header>
          {data.alerts.length === 0 ? <Empty title="Nothing needs attention" /> : <ul className="list">{(all ? data.alerts : data.alerts.slice(0, 8)).map((a) => <li key={a.key}><Link className="li" href={a.href}><span className="txt"><Badge tone={a.tone}>{a.kind}</Badge><span className="ttl" style={{ display: "block", marginTop: ".35rem", fontWeight: 500 }}>{a.text}</span></span></Link></li>)}</ul>}
          {data.alerts.length > 8 && <button type="button" className="btn sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : data.alertsTotal > data.alerts.length ? `Show the first ${data.alerts.length}` : `Show all ${data.alerts.length}`}</button>}</section>
        <section className="card"><header><h2>Recent activity</h2></header>
          {data.activity.length === 0 ? <Empty icon="clock" title="No activity yet" /> : <ul className="list">{data.activity.map((a) => <li key={a.id}><Link className="li" href={a.projectCode ? `/projects/${a.projectCode}#activity` : "/"} style={{ alignItems: "flex-start" }}><Avatar name={a.actor} /><span className="txt"><b>{a.actor}</b> {a.summary}<br /><span className="cap num">{a.projectCode}, {when(a.at)}</span></span></Link></li>)}</ul>}</section>
      </div>
    </div>
  </>;
}

const Dept = ({ v, late }: { v: number | null; late?: boolean }) => v === null ? <span className="dept"><b className="none">Not set</b><Meter value={0} /></span> : <span className="dept"><b>{v}%</b><Meter value={v} color={late ? "var(--critical)" : undefined} /></span>;
/** One project, one row: every department, the money, the next step and the health. The whole row opens the project. */
function Board({ rows, today }: { rows: ProjectRow[]; today: string }) {
  return <div className="scrollx"><table className="table"><thead><tr><th>Project</th><th>Sales</th><th>Design</th><th>Procurement</th><th>Site</th><th>Overall</th><th>Client payment</th><th>Next milestone</th><th>Health</th></tr></thead><tbody>{rows.map((p) => {
    const h = health(p), paid = p.paymentsScheduled ? Math.round((p.paymentsReceived / p.paymentsScheduled) * 100) : null, running = p.status === "active";
    return <tr key={p.id}><td><Link className="t" href={`/projects/${p.code}`}>{p.name}</Link><div className="cap">{p.clientName}</div><div className="cap">{p.location}</div></td>
      <td data-l="Sales"><span className="row saleswho" style={{ gap: ".5rem" }} title={p.salesName ?? "No sales person set"}><Person name={p.salesName} pic={p.salesPic} size={30} alt />{p.salesName && <span className="cap">{p.salesName.split(" ")[0]}</span>}</span></td>
      <td data-l="Design"><Dept v={p.design} /></td><td data-l="Procurement"><Dept v={p.procurement} late={p.lateDeliveries > 0} /></td><td data-l="Site"><Dept v={p.site} /></td>
      <td data-l="Overall"><span className="ovr">{p.progress === null ? "–" : `${p.progress}%`}</span>{running && p.planned !== null && <div className="cap num" style={{ whiteSpace: "nowrap" }}>plan {p.planned}%</div>}</td>
      <td data-l="Client payment" className="wide">{paid === null ? <span className="cap">No stages</span> : <span className="dept" style={{ minWidth: "7.5rem" }}><b style={{ whiteSpace: "nowrap" }}>{paid}% <span className="cap" style={{ fontWeight: 500 }}>of {rmShort(p.paymentsScheduled)}</span></b><Meter value={paid} color={p.paymentOverdue ? "var(--critical)" : undefined} />{p.paymentOverdue > 0 && <span className="cap" style={{ color: "var(--critical)", fontWeight: 600 }} title={rm(p.paymentOverdue)}>{rmShort(p.paymentOverdue)} overdue</span>}</span>}</td>
      <td data-l="Next milestone" className="wide">{p.nextMilestone && p.status !== "completed" ? <><b style={{ fontWeight: 600 }}>{p.nextMilestone}</b><div className="cap num" style={running && p.nextMilestoneDue && p.nextMilestoneDue < today ? { color: "var(--critical)", fontWeight: 600 } : undefined}>{day(p.nextMilestoneDue)}</div></> : <span className="cap">None open</span>}</td>
      <td className="wide"><Badge tone={h.tone}>{HEALTH[h.key]}</Badge>{h.why.length > 0 && <span className="why">{h.why[0]}{h.why.length > 1 && <span title={h.why.slice(1).join(", ")}>, +{h.why.length - 1} more</span>}</span>}</td></tr>; })}</tbody></table></div>;
}
