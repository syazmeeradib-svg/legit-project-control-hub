"use client";
import Link from "next/link";
import { CAUSES, PRIORITIES, WORK_CATEGORIES, type WorkCategory, type WorkRow } from "@/lib/domain";
import { AddWork, useQuickAdd } from "./quick-add";
import { Due, Empty, WorkBadge } from "./ui";
import { distinct, Pick, useUrlFilters } from "./ui/filters";
import { StatusPick, useWorkStatus } from "./work-status";
const NONE = { who: "", project: "", late: "" }, NOBODY = "nobody";
/** Open work items across projects. Editors can move the status here, without opening each project. */
export function WorkTable({ rows, today, type }: { rows: WorkRow[]; today: string; type?: WorkCategory }) {
  const [f, setF] = useUrlFilters(NONE), { set, busy, dialog } = useWorkStatus(), canEdit = !!useQuickAdd();
  const isLate = (w: WorkRow) => !!w.due && w.due < today, late = rows.filter(isLate).length;
  const shown = rows.filter((w) => (!f.who || (w.assigneeId ?? NOBODY) === f.who) && (!f.project || w.projectCode === f.project) && (!f.late || isLate(w)));
  return <>
    <div className="row wrap filters tools">{rows.length > 0 && <>
      <Pick label="Anyone" value={f.who} options={distinct(rows, (w) => [w.assigneeId ?? NOBODY, w.assignee ?? "Unassigned"])} onChange={(who) => setF({ ...f, who })} />
      <Pick label="Any project" value={f.project} options={distinct(rows, (w) => [w.projectCode, w.projectName])} onChange={(project) => setF({ ...f, project })} />
      <button type="button" className={`btn sm${f.late ? " pri" : ""}`} aria-pressed={!!f.late} onClick={() => setF({ ...f, late: f.late ? "" : "1" })}>Late {late}</button>
      <span className="cap" role="status">{shown.length} of {rows.length}</span></>}<AddWork type={type}>{type === "site_issue" ? "Add site issue" : "Add item"}</AddWork></div>
    {shown.length === 0 ? <Empty title={rows.length ? "Nothing matches these filters" : "Nothing open here"}>{rows.length > 0 && <button type="button" className="btn" onClick={() => setF(NONE)}>Clear filters</button>}</Empty> :
    <table className="table"><thead><tr><th>Item</th><th>Project</th><th>Assigned to</th><th>Priority</th><th>Due</th><th>Status</th></tr></thead><tbody>{shown.map((w) => <tr key={w.id}>
      <td><Link className="t" href={`/projects/${w.projectCode}#work`}>{w.title}</Link><div className="cap">{WORK_CATEGORIES[w.category]}{w.waitingFor && `, waiting for ${CAUSES[w.waitingFor].toLowerCase()}`}</div></td><td>{w.projectName}<div className="cap num">{w.projectCode}</div></td><td style={{ overflowWrap: "anywhere", minWidth: "6.5rem" }}>{w.assignee ?? "Unassigned"}{w.outside && <div className="cap">{w.outside}</div>}</td><td data-l="Priority:">{PRIORITIES[w.priority]}</td><td><Due due={w.due} today={today} /></td><td>{canEdit ? <StatusPick w={w} busy={busy} set={set} /> : <WorkBadge w={w} today={today} />}</td></tr>)}</tbody></table>}
    {dialog}</>;
}
