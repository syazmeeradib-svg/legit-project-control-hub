"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { lockProgramme, removeMilestone, setMilestoneDone, setMilestoneDue, type FormState } from "@/lib/actions";
import { CATEGORIES, CAUSES, CHANGE_STATES, day, daysBetween, health, HEALTH, isDated, pastTarget, PHASES, PRIORITIES, rm, when, WORK_CATEGORIES, contractorState, type ActivityRow, type Contractor, type ProjectCost, type ProjectRow, type PurchaseRow, type Tone, type WorkRow } from "@/lib/domain";
import type { ProjectBilling } from "@/lib/finance";
import type { AuditRow, Milestone, Move, Receipt } from "@/lib/queries";
import { OrderTable } from "./costs-orders";
import { CostCard } from "./costs-summary";
import { MilestoneForm, PaymentsCard } from "./payments-card";
import { delayText } from "./project-card";
import { Meter } from "./ui/charts";
import { Avatar, Badge, Card, Due, Empty, Icon, Progress, ProjectBadge, WorkBadge } from "./ui";
import { Axo, layersFor } from "./ui/axo";
import { SectionBar } from "./section-bar";
import { Confirm, Dialog, safely, Tabs, useReport } from "./ui/client";
import { AddFiles, Photos } from "./ui/files";
import { ReverseForm, waLink, WorkForm } from "./work-form";
import { StatusPick, useWorkStatus } from "./work-status";

type Props = { data: { project: ProjectRow & { scope: string | null; sqft: number | null; clientPhone: string | null; clientBudget: number | null; quoted: boolean }; today: string; milestones: Milestone[]; receipts: Receipt[]; moves: Move[]; work: WorkRow[]; members: { id: string; name: string; responsibility: string }[]; activity: ActivityRow[]; audit: AuditRow[] }; people: { id: string; name: string }[]; canEdit: boolean; orders: PurchaseRow[]; cost?: ProjectCost | null; contractors: Contractor[]; files: TaskFile[]; me: string; sales: boolean; billing: ProjectBilling | null };
type TaskFile = { taskId: string; id: string; name: string; byId: string; mime: string };

const SECTIONS: [string, string][] = [["#programme", "Programme"], ["#work", "Work"], ["#payments", "Payments"], ["#activity", "History"]];

export function ProjectDetail({ data, people, canEdit, orders, cost, contractors, files, me, sales, billing }: Props) {
  const h = health(data.project), { project: p, today, milestones, receipts, moves, work, members, activity, audit } = data;
  const programme = milestones.filter((m) => m.kind === "programme"), payments = milestones.filter((m) => m.kind === "payment");
  const report = useReport(), status = useWorkStatus(), [saving, start] = useTransition(), busy = saving || status.busy, [finished, setFinished] = useState(false);
  const [dlg, setDlg] = useState<null | "work" | "milestone" | "lock" | { item: WorkRow } | { verify: Milestone } | { undo: WorkRow } | { pics: WorkRow } | { mile: Milestone } | { drop: Milestone } | { reopen: Milestone }>(null);
  const on = (k: string) => (dlg && typeof dlg === "object" && k in dlg ? (dlg as Record<string, unknown>)[k] : null);
  const item = on("item") as WorkRow | null, verify = on("verify") as Milestone | null, undo = on("undo") as WorkRow | null, pics = on("pics") as WorkRow | null, mile = on("mile") as Milestone | null, drop = on("drop") as Milestone | null, reopen = on("reopen") as Milestone | null;
  const run = (f: () => Promise<FormState>, msg?: string, undo?: () => void) => start(async () => report(await safely(f), msg, undo));
  const sign = (m: Milestone) => run(() => setMilestoneDone(p.code, m.id, true), `${m.title} is verified.`, () => run(() => setMilestoneDone(p.code, m.id, false), `${m.title} is open again.`));
  const next = programme.find((m) => !m.completedOn)?.id, early = (m: Milestone) => m.tasks === 0 || (!!m.due && m.due > today);
  const isOpen = (w: WorkRow) => w.status !== "completed" && w.status !== "cancelled", closed = work.filter((w) => !isOpen(w)).length, listed = finished ? work : work.filter(isOpen);
  const close = () => setDlg(null);
  return (
    <>
      <section className="card phead">
        <div className="stack">
          <div className="row wrap"><span className="num mute">{p.code}</span><ProjectBadge p={p} /><Badge tone={p.delayDays > 0 ? "critical" : p.status === "completed" ? "done" : p.status !== "active" ? "idle" : isDated(p) && !pastTarget(p) ? "done" : "pending"}>{delayText(p, today)}</Badge>{h.key === "at_risk" && <><Badge tone="pending">{HEALTH.at_risk}</Badge><span className="cap">{h.why.join(", ")}</span></>}</div>
          <div className="between wrap"><h1>{p.name}</h1><div className="row wrap">{sales && (p.quoted || p.lost || p.status === "proposal") && <Link href={`/sales/${p.code}`} className="btn">Quotation</Link>}{p.drawingsUrl && <a href={p.drawingsUrl} target="_blank" rel="noreferrer" className="btn gold"><Icon n="docs" s={18} />Current drawings</a>}{canEdit && <Link href={`/projects/${p.code}/edit`} className="btn">Edit project</Link>}</div></div>
          {p.status === "proposal" && <p className="note t-idle">This is an enquiry. It is not counted as a running project until the client accepts a quotation.</p>}
          {p.status === "on_hold" && p.holdCause && <p className="note t-pending">On hold, waiting for {CAUSES[p.holdCause].toLowerCase()}.{p.holdNote && ` ${p.holdNote}`}</p>}
          <div><div className="between" style={{ marginBottom: ".4rem" }}><span className="cap">{p.verified ?? 0}% verified{(p.progress ?? 0) > (p.verified ?? 0) && `, ${p.progress! - (p.verified ?? 0)}% from finished work items not yet verified`}{p.planned !== null ? `. Programme expects ${p.planned}% by today.` : "."}</span><b className="num" style={{ fontSize: "1.25rem" }}>{p.progress === null ? "No milestones" : `${p.progress}%`}</b></div><Progress value={p.progress} planned={p.status === "active" ? p.planned : null} /></div>
          <dl className="facts">{([["Client", p.clientName], ["Category", p.category ? CATEGORIES[p.category] : "Not set"], ["Property", p.propertyType ?? "Not set"], ["Site", p.location], ["Manager", p.managerName ?? "Not assigned"], ["Sales", p.salesName ?? "Not assigned"], ["Start", day(p.start)], ["Target", day(p.target)], ...(p.status === "proposal" ? p.clientBudget !== null ? [["Client's budget", rm(p.clientBudget)] as const] : [] : [["Contract value", p.contractValue === null ? "Not set" : rm(p.contractValue)] as const])] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <div className="kpis" style={{ marginBottom: 0 }}>{([["Design", p.design, p.designTracked ? "from the design stages" : "from the programme", `/design/${p.code}`], ["Procurement", p.procurement, p.procurementTracked ? "from budget lines and orders" : "from the programme", "/procurement"], ["Site", p.site, "from the programme", `/projects/${p.code}/site`]] as const).map(([l, v, from, href]) => <Link key={l} href={href} className="kpi"><span className="grow"><span className="between"><span style={{ fontWeight: 600, color: "var(--ink)" }}>{l}</span><b style={{ fontSize: "1.25rem" }}>{v === null ? "–" : `${v}%`}</b></span><Meter value={v ?? 0} /><span className="cap">{v === null ? "nothing to measure yet" : from}</span></span></Link>)}</div>
          {p.scope && <p className="mute" style={{ maxWidth: "75ch" }}>{p.scope}</p>}
        </div>
        <Axo show={layersFor(p.progress)} label={`Unit drawn to ${p.progress ?? 0}% complete`} />
      </section>
      <SectionBar title={p.name} links={[...SECTIONS.slice(0, -1), [`/projects/${p.code}/site`, "Site"], ...(cost ? [["#costs", "Costs"]] : []) as [string, string][], ...(orders.length ? [["#orders", "Orders"]] : []) as [string, string][], ...SECTIONS.slice(-1)]} />
      <div className="stack">
      <Card title="Programme" id="programme" action={canEdit && <div className="row wrap">{programme.length > 0 && !p.locked && <button className="btn sm" disabled={busy || p.undated > 0} onClick={() => setDlg("lock")}>Lock programme</button>}<button className="btn sm gold" onClick={() => setDlg("milestone")}><Icon n="plus" s={16} />Add milestone</button></div>}>
        {programme.length > 0 && <p className="cap" style={{ marginBottom: ".5rem" }}>{p.locked ? p.movedDays > 0 ? `Programme locked. The furthest date is now ${p.movedDays} day${p.movedDays > 1 ? "s" : ""} later than agreed.` : "Programme locked. Every date is as agreed, or earlier." : p.undated > 0 ? `Programme not locked. ${p.undated} of ${programme.length} milestones still need a date.` : "Programme not locked. Lock it once the client agrees, so later moves keep their reason."}</p>}
        {programme.length === 0 ? <Empty icon="calendar" title="No milestones yet"><p>Milestones drive the progress figure. New projects can start from the standard programme.</p></Empty> : <><Gantt list={programme} contractors={contractors} code={p.code} today={today} />
          <div style={{ marginTop: "1rem" }}>{programme.map((m) => { const slip = m.baseline && m.due ? daysBetween(m.baseline, m.due) : 0; return <div key={m.id} className="mil">
            <div><b>{m.title}</b> <span className="cap num">{m.phase && `${PHASES[m.phase]}, `}{m.weight}% weight{m.tasks > 0 && `, ${m.tasksDone} of ${m.tasks} items done`}</span>{slip !== 0 && <p className="cap num">Agreed {day(m.baseline)}, now {Math.abs(slip)} day{Math.abs(slip) > 1 ? "s" : ""} {slip > 0 ? "later" : "earlier"}</p>}{m.completedOn && <p className="cap">Verified by {m.verifiedBy} on {day(m.completedOn)}{m.selfVerified && ". Self-verified: this person also did the work"}</p>}</div>
            {canEdit && !m.completedOn && !p.locked ? <input type="date" className="in" style={{ width: "10rem" }} aria-label={`Due date for ${m.title}`} defaultValue={m.due ?? ""} key={m.due} disabled={busy} onBlur={(e) => { const v = e.target.value; if (v && v !== m.due) run(() => setMilestoneDue(p.code, m.id, v), `${m.title} is due ${day(v)}.`); }} /> : <span className="num">{day(m.due)}</span>}
            <span className="row">{canEdit && !m.completedOn && <button className="btn sm ghost" disabled={busy} aria-label={`${p.locked ? "Move" : "Edit"} ${m.title}`} onClick={() => setDlg({ mile: m })}>{p.locked ? "Move date" : "Edit"}</button>}
            {m.completedOn ? canEdit ? <button className="btn sm" disabled={busy} onClick={() => setDlg({ reopen: m })}>Reopen</button> : <Badge tone="done">Verified</Badge> : canEdit ? <button className={`btn sm${m.id === next ? " pri" : ""}`} disabled={busy} onClick={() => early(m) ? setDlg({ verify: m }) : sign(m)}>Verify done</button> : <Badge tone="idle">Open</Badge>}</span>
          </div>; })}</div></>}
      </Card>

      <div className="cols2">
        <div className="stack"><Card id="work" title="Work items" action={canEdit && <button className="btn sm gold" onClick={() => setDlg("work")}><Icon n="plus" s={16} />Add item</button>}>
          {work.length === 0 ? <Empty icon="work" title="No work items yet" /> : <>{listed.length === 0 && <p className="mute">Nothing open.</p>}{listed.length > 0 && <table className="table"><thead><tr><th>Item</th><th>Assigned to</th><th>Due</th><th>Status</th></tr></thead><tbody>{listed.map((w) => { const open = isOpen(w); return <tr key={w.id}>
            <td><b>{w.title}</b><div className="cap">{WORK_CATEGORIES[w.category]}, {PRIORITIES[w.priority].toLowerCase()} priority{w.milestone && `, ${w.milestone}`}</div>{w.changeState && <div className="cap num">{CHANGE_STATES[w.changeState]}{w.changeAmount !== null && `, ${rm(w.changeAmount)}`}{w.approvedBy && `, ${w.approvedBy} on ${day(w.approvedOn, false)}`}</div>}{w.reversedOn && <div className="cap">Reversed {day(w.reversedOn, false)}: {w.reverseReason}</div>}{open && w.waitingFor && <div className="cap" style={{ color: "var(--pending)", fontWeight: 600 }}>Waiting for {CAUSES[w.waitingFor].toLowerCase()}</div>}{w.description && <div className="cap notes">{w.description}</div>}
              <div className="row">{canEdit && <button className="link" aria-label={`Edit ${w.title}`} onClick={() => setDlg({ item: w })}>Edit</button>}{canEdit && payments.some((m) => m.changeId === w.id) && <button className="link" aria-label={`Reverse ${w.title}`} onClick={() => setDlg({ undo: w })}>Reverse change</button>}<a className="link" href={waLink(w)} target="_blank" rel="noreferrer" aria-label={`Send ${w.title} by WhatsApp`}>WhatsApp</a>{(canEdit || files.some((x) => x.taskId === w.id)) && <button className="link" aria-label={`Photos and files of ${w.title}`} onClick={() => setDlg({ pics: w })}>Photos{files.some((x) => x.taskId === w.id) && ` (${files.filter((x) => x.taskId === w.id).length})`}</button>}</div></td><td data-l="">{w.assignee ?? "Unassigned"}{w.outside && <div className="cap">{w.outside}</div>}</td><td>{open ? <Due due={w.due} today={today} /> : <span className="num">{day(w.due, false)}</span>}</td>
            <td>{canEdit ? <StatusPick w={w} busy={busy} set={status.set} /> : <WorkBadge w={w} today={today} />}</td></tr>; })}</tbody></table>}
          {closed > 0 && <button type="button" className="btn sm" style={{ marginTop: ".75rem" }} aria-expanded={finished} onClick={() => setFinished(!finished)}>{finished ? "Hide" : "Show"} {closed} finished item{closed > 1 ? "s" : ""}</button>}</>}
        </Card>
          <Card title="Team">{members.length === 0 ? <p className="mute">No members yet.</p> : <ul className="list">{members.map((m) => <li key={m.id} className="li"><Avatar name={m.name} /><span className="txt"><b>{m.name}</b><br /><span className="cap">{m.responsibility}</span></span></li>)}</ul>}</Card></div>
        <div className="stack">
          <PaymentsCard p={p} today={today} stages={payments} receipts={receipts} canEdit={canEdit} run={run} billing={billing} />
          {cost && <CostCard c={cost} />}
        </div>
      </div>

      {orders.length > 0 && <Card id="orders" title="Orders" action={<Link className="btn sm" href="/procurement">All orders</Link>}><OrderTable orders={orders} today={today} showProject={false} /></Card>}

      <Card id="activity" title="History"><Tabs tabs={[
        { id: "a", label: "Activity", body: activity.length ? <ul className="list">{activity.map((a) => <li key={a.id} className="li"><Avatar name={a.actor} /><span className="txt"><b>{a.actor}</b> {a.summary}</span><span className="cap num">{when(a.at)}</span></li>)}</ul> : <p className="mute">No activity yet.</p> },
        ...(p.locked ? [{ id: "m", label: "Date moves", body: moves.length ? <ul className="list">{moves.map((m) => <li key={m.id} className="li"><span className="txt"><b>{m.title}</b> moved from {day(m.from)} to {day(m.to)}<br /><span className="cap">{CAUSES[m.cause]}{m.note && `: ${m.note}`}, by {m.by ?? "System"}</span></span><span className="cap num">{when(m.at)}</span></li>)}</ul> : <p className="mute">No date has moved since the programme was locked.</p> }] : []),
        { id: "c", label: "Field changes", body: audit.length ? <ul className="list">{audit.map((a) => <li key={a.id} className="li"><span className="txt"><b>{a.actor ?? "System"}</b> changed {a.record.replace("project_", "").replace(/s$/, "")}: {a.changes.map((c) => `${c.field} from ${c.from} to ${c.to}`).join("; ")}</span><span className="cap num">{when(a.at)}</span></li>)}</ul> : <p className="mute">No field changes recorded yet.</p> }]} /></Card>

      <Dialog open={dlg === "work" || !!item} onClose={close} title={item ? "Edit work item" : "Add work item"}>{(dlg === "work" || item) && <WorkForm key={item?.id ?? "add"} code={p.code} item={item ?? undefined} people={people} milestones={programme.filter((m) => !m.completedOn)} onDone={close} />}</Dialog>
      {status.dialog}
      <Dialog open={!!pics} onClose={close} title="Photos and files">{pics && <div className="stack"><p><b>{pics.title}</b></p><Photos code={p.code} photos={files.filter((x) => x.taskId === pics.id && x.mime.startsWith("image/")).map((x) => ({ ...x, phase: null }))} canRemove={(x) => canEdit && x.byId === me} />{files.filter((x) => x.taskId === pics.id && !x.mime.startsWith("image/")).map((x) => <a key={x.id} className="link" href={`/api/files/${x.id}`} target="_blank" rel="noreferrer"><Icon n="docs" s={16} />&nbsp;{x.name}</a>)}{!files.some((x) => x.taskId === pics.id) && <p className="cap">Nothing here yet. For example a photo from site, or the client's signed form.</p>}{canEdit && <AddFiles to={{ code: p.code, folder: pics.category === "change_request" ? "variation_orders" : "site_reports", task: pics.id }}>Add photos or files</AddFiles>}</div>}</Dialog>
      <Dialog open={!!undo} onClose={close} title="Reverse this change?">{undo && <ReverseForm w={undo} onDone={close} />}</Dialog>
      <Confirm open={!!verify} title={`Verify ${verify?.title}?`} body={`${verify?.tasks === 0 ? "No work item is linked to it" : `It is not due until ${day(verify?.due ?? null)}`}. Verify only what you have checked on site or on the drawing. Your name and today's date are recorded.`} action="Verify done" tone="pri" onClose={close} onYes={() => verify && sign(verify)} />
      <Dialog open={dlg === "milestone" || !!mile} onClose={close} title={mile ? p.locked ? "Move or edit milestone" : "Edit milestone" : "Add milestone"}>{(dlg === "milestone" || mile) && <MilestoneForm key={mile?.id ?? "add"} code={p.code} kind="programme" m={mile ?? undefined} locked={p.locked} onDone={close} onRemove={mile && !p.locked && mile.tasks === 0 ? () => setDlg({ drop: mile }) : undefined} />}</Dialog>
      <Confirm open={dlg === "lock"} title="Lock the programme dates?" body="Do this when the client has agreed the dates. They become the agreed dates for good. You can still move a milestone later, but each move needs a reason." action="Lock dates" tone="pri" onClose={close} onYes={() => run(() => lockProgramme(p.code), "Programme dates are locked.")} />
      <Confirm open={!!drop} title={`Remove ${drop?.title}?`} body="The remaining milestones share its weight. The removal is recorded in the history." action="Remove milestone" onClose={close} onYes={() => drop && run(() => removeMilestone(p.code, drop.id), `${drop.title} is removed.`)} />
      <Confirm open={!!reopen} title="Reopen this milestone?" body="Project progress will drop and the verification will be removed. The change is recorded in the history." action="Reopen milestone" onClose={close} onYes={() => reopen && run(() => setMilestoneDone(p.code, reopen.id, false), `${reopen.title} is open again.`)} />
      </div>
    </>
  );
}

function Gantt({ list, contractors, code, today }: { list: Milestone[]; contractors: Contractor[]; code: string; today: string }) {
  const trades = contractors.map((c) => ({ c, s: contractorState(c, today) })).filter((x) => x.s.from && x.s.to);
  const dated = list.filter((m) => m.due); if (dated.length < 2) return <p className="cap">Set due dates to see the timeline.</p>;
  const from = [...dated.map((m) => m.start ?? m.due!), ...trades.map((x) => x.s.from!)].sort()[0], to = [...dated.map((m) => m.due!), ...trades.map((x) => x.s.to!)].sort().at(-1)!, span = Math.max(1, daysBetween(from, to)), pc = (d: string) => (daysBetween(from, d) / span) * 100, t = pc(today);
  return <div className="gantt" style={{ marginTop: "1.25rem" }}>{dated.map((m) => { const a = m.start ?? m.due!, tone: Tone = m.completedOn ? "done" : m.due! < today ? "critical" : a <= today ? "progress" : "idle"; return <div key={m.id} className="g"><span className="clip">{m.title}</span><div className={`lane t-${tone}`} title={`${day(a)} to ${day(m.due)}`}><i style={{ "--a": pc(a), "--w": pc(m.due!) - pc(a) } as React.CSSProperties} /></div></div>; })}{trades.length > 0 && <p className="cap" style={{ fontWeight: 700, paddingTop: ".4rem" }}>Contractors</p>}{trades.map(({ c, s }) => <Link key={c.id} href={`/projects/${code}/site#${c.id}`} className="g"><span className="clip">{c.trade}</span><div className={`lane t-${s.tone}`} title={`${s.label}, ${day(s.from)} to ${day(s.to)}`}><i style={{ "--a": pc(s.from!), "--w": pc(s.to!) - pc(s.from!) } as React.CSSProperties} /></div></Link>)}{t >= 0 && t <= 100 && <div className="now" style={{ "--t": t } as React.CSSProperties}><span>Today</span></div>}</div>;
}
