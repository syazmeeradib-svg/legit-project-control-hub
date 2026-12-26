"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, day, isDated, LAYERS, projectLabel, REGIONS, STAGES, STATUSES, type ProjectRow, type Stage } from "@/lib/domain";
import { delayText, ProjectCard } from "./project-card";
import { Empty, Icon, Progress, ProjectBadge } from "./ui";
import { distinct, Pick, useUrlFilters } from "./ui/filters";

type View = "rail" | "grid" | "table";
export type Filters = { q: string; state: string; pm: string; cat: string; region: string };
const NONE: Filters = { q: "", state: "", pm: "", cat: "", region: "" };

export function matches(p: ProjectRow, f: Filters) {
  const s = f.state;
  const okState = !s || (s === "delayed" ? p.delayDays > 0 : s === "undated" ? p.status === "active" && p.delayDays === 0 && !isDated(p) : s === "started" ? p.status === "active" && p.progress !== null && p.start !== null
    : s.startsWith("layer:") ? p.status === "active" && (LAYERS.find((l) => l.key === s.slice(6))?.stages as readonly Stage[] | undefined)?.includes(p.stage)
    : s in STATUSES ? p.status === s : p.status === "active" && p.stage === s);
  const q = f.q.trim().toLowerCase();
  return okState && (!f.pm || p.managerId === f.pm) && (!f.cat || p.category === f.cat) && (!f.region || p.region === f.region)
    && (!q || `${p.code} ${p.name} ${p.clientName} ${p.location}`.toLowerCase().includes(q));
}

export function ProjectsExplorer({ projects, today, start = "grid", pinned = false }: { projects: ProjectRow[]; today: string; start?: View; pinned?: boolean }) {
  const [f, setF] = useUrlFilters<Filters & { view: string }>({ ...NONE, view: start });
  // Enquiries belong to Sales. They stay out of this list until someone searches or picks their status.
  const asked = !!(f.state || f.q.trim()), listed = useMemo(() => projects.filter((p) => asked || (p.status !== "proposal" && !p.lost)), [projects, asked]), enquiries = projects.filter((p) => p.status === "proposal").length;
  const shown = useMemo(() => listed.filter((p) => matches(p, f)), [listed, f]);
  const clear = () => setF({ ...NONE, view: f.view });
  const views: [View, string, "rail" | "grid" | "list"][] = pinned ? [["grid", "Cards", "grid"], ["rail", "Scroll", "rail"], ["table", "Table", "list"]] : [["grid", "Cards", "grid"], ["table", "Table", "list"]];
  const view = views.some(([v]) => v === f.view) ? f.view : start;
  const { box, rail, bar, on } = usePin(pinned && view === "rail" && shown.length > 0, shown.length);
  return (
    <section className={`pin${on ? " on" : ""}`} ref={box} aria-label="Project progress">
      <div className="hold">
        <div className="between wrap">
          <h2>{`${shown.length} project${shown.length === 1 ? "" : "s"}`}</h2>
          <div className="seg" role="group" aria-label="View">{views.map(([v, l, i]) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setF({ ...f, view: v })}><Icon n={i} s={16} />{l}</button>)}</div>
        </div>
        <div className="row wrap filters">
          <input className="pick" style={{ background: "var(--card)", paddingRight: ".85rem", width: "12rem", cursor: "text" }} type="search" placeholder="Filter by name or code" aria-label="Filter by name or code" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <select className={`pick${f.state ? " on" : ""}`} aria-label="Any status" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>
            <option value="">Any status</option><option value="delayed">Delayed</option><option value="undated">Dates not set</option>
            <optgroup label="Status">{Object.entries(STATUSES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>
            <optgroup label="Stage group">{LAYERS.map((l) => <option key={l.key} value={`layer:${l.key}`}>{l.label}</option>)}</optgroup>
            <optgroup label="Stage">{Object.entries(STAGES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>
          </select>
          <Pick label="Any manager" value={f.pm} options={distinct(projects, (p) => [p.managerId, p.managerName])} onChange={(pm) => setF({ ...f, pm })} /><Pick label="Any category" value={f.cat} options={Object.entries(CATEGORIES)} onChange={(cat) => setF({ ...f, cat })} /><Pick label="Any location" value={f.region} options={Object.entries(REGIONS)} onChange={(region) => setF({ ...f, region })} />
          {(f.q || f.state || f.pm || f.cat || f.region) && <button type="button" className="btn ghost sm" onClick={clear}>Clear filters</button>}
          <span className="cap" role="status">{shown.length} of {listed.length}</span>{!asked && enquiries > 0 && <button type="button" className="link" onClick={() => setF({ ...f, state: "proposal" })}>{enquiries} enquir{enquiries > 1 ? "ies" : "y"} not listed</button>}
        </div>
        {shown.length === 0 ? <div className="card"><Empty icon="search" title="No project matches these filters"><button type="button" className="btn" onClick={clear}>Clear filters</button></Empty></div>
          : view === "table" ? <div className="card" style={{ paddingBlock: ".5rem" }}><ProjectTable projects={shown} today={today} /></div>
          : view === "grid" ? <div className="grid3">{shown.map((p) => <ProjectCard key={p.id} p={p} today={today} />)}</div>
          : <><div className="railbox"><div className="rail" ref={rail}>{shown.map((p) => <ProjectCard key={p.id} p={p} today={today} />)}</div></div>{on && <div className="pinbar" ref={bar} aria-hidden="true"><i /></div>}</>}
      </div>
    </section>
  );
}

export const ProjectTable = ({ projects, today }: { projects: ProjectRow[]; today: string }) => (
  <table className="table"><thead><tr><th>Project</th><th>Manager</th><th>Status</th><th style={{ minWidth: "10rem" }}>Progress</th><th>Target</th><th>Programme</th></tr></thead>
    <tbody>{projects.map((p) => <tr key={p.id}>
      <td><Link className="t" href={`/projects/${p.code}`}>{p.name}</Link><div className="cap num">{p.code}, {p.clientName}</div></td><td data-l="Manager:">{p.managerName ?? "Not set"}</td><td title={projectLabel(p)}><ProjectBadge p={p} /></td>
      <td><div className="row"><div className="grow" style={{ minWidth: "6rem" }}><Progress value={p.progress} planned={p.status === "active" ? p.planned : null} /></div><b className="num">{p.progress ?? "–"}{p.progress !== null && "%"}</b></div></td>
      <td className="num" data-l="Target:">{day(p.target)}</td><td style={p.delayDays > 0 ? { color: "var(--critical)", fontWeight: 600 } : undefined}>{delayText(p, today)}</td></tr>)}</tbody></table>
);

/** Pins the section and turns vertical scroll into horizontal travel. Phones, tablets and reduced motion get a normal swipe rail. */
function usePin(want: boolean, count: number) {
  const box = useRef<HTMLElement>(null), rail = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!want) { setOn(false); return; }
    const mq = matchMedia("(min-width: 1024px) and (min-height: 720px) and (hover: hover) and (prefers-reduced-motion: no-preference)");
    const check = () => setOn(mq.matches && (rail.current?.scrollWidth ?? 0) > (box.current?.clientWidth ?? 0));
    check(); mq.addEventListener("change", check); addEventListener("resize", check);
    return () => { mq.removeEventListener("change", check); removeEventListener("resize", check); };
  }, [want, count]);
  useEffect(() => {
    const b = box.current, r = rail.current; if (!on || !b || !r) return;
    let dist = 0;
    const top = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--top")) * parseFloat(getComputedStyle(document.documentElement).fontSize);
    const place = () => { const x = Math.min(dist, Math.max(0, top() - b.getBoundingClientRect().top)); r.style.setProperty("--x", x.toFixed(1)); bar.current?.style.setProperty("--f", dist ? (x / dist).toFixed(3) : "0"); };
    const size = () => { dist = Math.max(0, r.scrollWidth - b.clientWidth); b.style.setProperty("--dist", `${dist}px`); place(); };
    // Tabbing to an off-screen card moves the page to where that card is visible.
    const focus = (e: FocusEvent) => { const c = (e.target as HTMLElement).closest<HTMLElement>(".pcard"); if (!c || !(e.target as HTMLElement).matches(":focus-visible")) return; b.querySelector(".railbox")!.scrollLeft = 0; const x = Math.min(dist, Math.max(0, c.offsetLeft - r.offsetLeft - 80)); scrollTo({ top: scrollY + b.getBoundingClientRect().top - top() + x }); };
    const ro = new ResizeObserver(size); ro.observe(r); ro.observe(b); addEventListener("scroll", place, { passive: true }); r.addEventListener("focusin", focus); size();
    return () => { ro.disconnect(); removeEventListener("scroll", place); r.removeEventListener("focusin", focus); b.style.removeProperty("--dist"); };
  }, [on, count]);
  return { box, rail, bar, on };
}
