"use client";
import Link from "next/link";
import { useState } from "react";
import { switchWorkspace } from "@/lib/actions";
import { LAYERS, PRIORITIES, rmShort, when, type DashboardData, type Stage } from "@/lib/domain";
import { pastTarget } from "./project-card";
import { ProjectsExplorer } from "./projects-explorer";
import { Avatar, Badge, Due, Empty, Icon, Progress, WorkBadge } from "./ui";
import { Axo } from "./ui/axo";
import { Marquee, useParallax } from "./ui/client";

const pts = (n: number) => `${n} point${n === 1 ? "" : "s"}`;
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function Dashboard({ data, name, canEdit }: { data: DashboardData; name: string; canEdit: boolean }) {
  const { stats: s, projects, today } = data;
  const [hot, setHot] = useState<number | null>(null), [all, setAll] = useState(false);
  const stage = useParallax<HTMLDivElement>(true);
  const active = projects.filter((p) => p.status === "active");
  const perLayer = LAYERS.map((l) => active.filter((p) => (l.stages as readonly Stage[]).includes(p.stage)).length);
  // A project without dates cannot be compared with its programme, so it stays out of the average.
  const measured = active.filter((p) => p.progress !== null && p.planned !== null);
  const avg = (k: "progress" | "planned") => (measured.length ? Math.round(measured.reduce((a, p) => a + (p[k] ?? 0), 0) / measured.length) : null);
  const done = avg("progress"), planned = avg("planned"), onTrack = active.length - s.delayed - s.undated - active.filter(pastTarget).length;
  const longDate = new Date(`${today}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const collected = s.paymentScheduled ? Math.round((s.paymentReceived / s.paymentScheduled) * 100) : 0;

  return (
    <div className="dash">
      <div className="hero">
        <div className="stage" ref={stage}>
          <div className="paper" />
          <div className="copy"><p className="mute">{longDate}</p><h1>Project Control Dashboard</h1><p className="mute">{active.length ? `${name.split(" ")[0]}, ${onTrack} of ${active.length} active projects are on programme.${s.undated ? ` ${s.undated} ${s.undated === 1 ? "has" : "have"} no dates yet.` : ""}` : `Welcome, ${name.split(" ")[0]}.`}</p></div>
          <Axo spread={1} hot={hot} label="Exploded view of a unit. Each layer is a delivery stage, from drawings at the bottom to furnishing at the top." />
          <div className="layers glass" onPointerLeave={() => setHot(null)}>
            <p>Active projects by stage</p>
            {LAYERS.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => <Link key={l.key} href={`/projects?state=layer:${l.key}`} className={`${hot === i ? "hot" : ""}${perLayer[i] ? "" : " zero"}`} onPointerEnter={() => setHot(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)}>{l.label}<b>{perLayer[i]}</b></Link>)}
          </div>
          <div className="acts">{canEdit && <Link href="/projects/new" className="btn pri"><Icon n="plus" s={18} />New project</Link>}<Link href="/my" className="btn">My work</Link></div>
        </div>
        <div className="goldcard">
          <div className="between"><h2>Average progress</h2><Icon n="projects" /></div>
          <p className="stat">{done ?? "–"}{done !== null && <small>%</small>}</p>
          <p style={{ marginBottom: "1rem" }}>{done === null ? "Set every milestone date on a project to measure progress." : planned! > done ? `Programme expects ${planned}% by today. Behind by ${pts(planned! - done)}.` : planned === done ? `Programme expects ${planned}% by today. Exactly on pace.` : `Programme expects ${planned}% by today. Ahead by ${pts(done - planned!)}.`}</p>
          <Progress big value={done} planned={planned} label="Average progress of active projects" />
          <div className="foot"><Link href="/projects?state=active"><b>{onTrack}</b>On programme</Link><Link href="/projects?state=delayed"><b>{s.delayed}</b>Delayed</Link>{s.undated > 0 ? <Link href="/projects?state=undated"><b>{s.undated}</b>Dates not set</Link> : <Link href="/projects?state=on_hold"><b>{projects.filter((p) => p.status === "on_hold").length}</b>On hold</Link>}</div>
        </div>
      </div>

      {data.alerts.length > 0 && <Marquee label={`${data.alerts.length} alerts`} seconds={Math.max(30, data.alerts.length * 7)}>{data.alerts.map((a) => <li key={a.key}><Link href={a.href}><span className={`dot t-${a.tone}`} /><b>{a.kind}</b>{a.text}</Link></li>)}</Marquee>}

      <div className="bento">
        <Link href="/projects?state=active" className="tile dark w2"><span className="ic"><Icon n="projects" />Active projects</span><span className="go"><Icon n="go" s={18} /></span>
          <div className="side2"><span className="stat">{s.active}</span><span className="cap" style={{ textAlign: "right" }}>{projects.length} on record</span></div>
          <div className="split" style={{ marginTop: ".9rem" }} aria-hidden="true">{perLayer.map((n, i) => n > 0 && <i key={i} style={{ "--n": n, "--k": ["#fffdf6", "#d9c29f", "#b58e60", "#e3c64c", "#f4df76"][i] } as React.CSSProperties} />)}</div></Link>
        <Tile href="/projects?state=active" icon="clock" label="In progress" n={s.started} cap={s.active > s.started ? `${s.active - s.started} not started yet` : "All have started"} />
        <Tile href="/projects?state=delayed" icon="alert" label="Delayed" n={s.delayed} cap={s.delayed ? <b>Needs a recovery plan</b> : s.undated ? `${s.undated} without dates` : "All on programme"} red={s.delayed > 0} />
        <Link href="/work" className="tile w2"><span className="ic"><Icon n="calendar" />Upcoming deadlines</span><span className="go"><Icon n="go" s={18} /></span>
          <div className="side2"><div><span className="stat">{s.dueSoon}</span><p className="cap" style={{ marginTop: ".5rem" }}>next 7 days{s.overdue > 0 && <>, <b>{s.overdue} overdue</b></>}</p></div>
            <div className="week" role="img" aria-label={`Due per day from today: ${s.dueByDay.join(", ")}`}>{s.dueByDay.map((n, i) => <span key={i} className={n ? "has" : ""}><i style={{ "--n": Math.min(n, 4) } as React.CSSProperties} />{WEEK[(new Date(`${today}T00:00:00Z`).getUTCDay() + i) % 7][0]}</span>)}</div></div></Link>
        <Tile href="/design" icon="design" label="Design items" n={s.design} cap={s.designLate ? <b>{s.designLate} past due date</b> : "None late"} beige />
        <Tile href="/site" icon="site" label="Site issues" n={s.siteIssues} cap={s.siteUrgent ? <b>{s.siteUrgent} urgent or late</b> : "None urgent"} />
        <Tile href="/procurement" icon="box" label="Procurement" n={s.procurement} cap={s.procurementLate ? <b>{s.procurementLate} past due date</b> : "None late"} />
        <Link href="/payments" className="tile w3"><span className="ic"><Icon n="payment" />Outstanding client payments</span><span className="go"><Icon n="go" s={18} /></span>
          <div className="side2"><div><span className="stat">{rmShort(s.paymentDue)}</span><p className="cap" style={{ marginTop: ".5rem" }}>{s.paymentOverdue > 0 ? <b>{rmShort(s.paymentOverdue)} overdue</b> : s.paymentUndated ? <b>{s.paymentUndated} stage{s.paymentUndated > 1 ? "s" : ""} without a due date</b> : "Nothing overdue"}</p></div>
            <div style={{ width: "50%", minWidth: "9rem" }}><p className="cap" style={{ marginBottom: ".5rem" }}>{collected}% collected of {rmShort(s.paymentScheduled)}</p><Progress value={collected} label="Client payments collected" /></div></div></Link>
      </div>

      {projects.length === 0 && <div className="card"><Empty icon="projects" title="No projects yet"><p>Create the first project, or look around with demo data. Demo records are fictional and never mix with live ones.</p><div className="row wrap">{canEdit && <Link href="/projects/new" className="btn pri">Create a project</Link>}<form action={switchWorkspace}><button name="to" value="demo" className="btn">Open demo data</button></form></div></Empty></div>}

      <div className="cols">
        <section className="card"><header><h2>Upcoming deadlines</h2><Link href="/work" className="link">All work items</Link></header>
          {data.deadlines.length === 0 ? <Empty icon="calendar" title="No open deadlines" /> : <ul className="list">{data.deadlines.map((w) => <li key={w.id}><Link className="li" href={`/projects/${w.projectCode}#work`}><Avatar name={w.assignee} /><span className="txt"><span className="ttl">{w.title}</span><br /><span className="cap">{w.projectName}, {w.assignee ?? "unassigned"}{w.priority === "high" || w.priority === "urgent" ? `, ${PRIORITIES[w.priority].toLowerCase()} priority` : ""}</span></span><span style={{ textAlign: "right", display: "grid", gap: ".25rem", justifyItems: "end" }}><Due due={w.due} today={today} /><WorkBadge w={w} today={today} /></span></Link></li>)}</ul>}</section>
        <section className="card"><header><h2>Project alerts</h2><span className="cap">{data.alertsTotal}</span></header>
          {data.alerts.length === 0 ? <Empty title="Nothing needs attention" /> : <ul className="list">{(all ? data.alerts : data.alerts.slice(0, 8)).map((a) => <li key={a.key}><Link className="li" href={a.href}><span className="txt"><Badge tone={a.tone}>{a.kind}</Badge><span className="ttl" style={{ display: "block", marginTop: ".35rem", fontWeight: 500 }}>{a.text}</span></span></Link></li>)}</ul>}
          {data.alerts.length > 8 && <button type="button" className="btn sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : data.alertsTotal > data.alerts.length ? `Show the first ${data.alerts.length}` : `Show all ${data.alerts.length}`}</button>}</section>
        <section className="card"><header><h2>Recent activity</h2></header>
          {data.activity.length === 0 ? <Empty icon="clock" title="No activity yet" /> : <ul className="list">{data.activity.map((a) => <li key={a.id}><Link className="li" href={a.projectCode ? `/projects/${a.projectCode}#activity` : "/"} style={{ alignItems: "flex-start" }}><Avatar name={a.actor} /><span className="txt"><b>{a.actor}</b> {a.summary}<br /><span className="cap num">{a.projectCode}, {when(a.at)}</span></span></Link></li>)}</ul>}</section>
      </div>

      {projects.length > 0 && <ProjectsExplorer projects={projects} today={today} start="rail" pinned />}
    </div>
  );
}
const Tile = ({ href, icon, label, n, cap, red, beige }: { href: string; icon: Parameters<typeof Icon>[0]["n"]; label: string; n: number; cap: React.ReactNode; red?: boolean; beige?: boolean }) => (
  <Link href={href} className={`tile w1x${beige ? " beige" : ""}`}><span className="ic"><Icon n={icon} />{label}</span><span className="go"><Icon n="go" s={18} /></span><span className="stat" style={red ? { color: "var(--critical)" } : undefined}>{n}</span><span className="cap">{cap}</span></Link>
);
