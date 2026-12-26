import Link from "next/link";
import { CAUSES, PRIORITIES, WORK_CATEGORIES, type WorkRow } from "@/lib/domain";
import { Due, Empty, WorkBadge } from "./ui";
export const WorkTable = ({ rows, today }: { rows: WorkRow[]; today: string }) => rows.length === 0 ? <Empty title="Nothing open here" /> : (
  <table className="table"><thead><tr><th>Item</th><th>Project</th><th>Assigned to</th><th>Priority</th><th>Due</th><th>Status</th></tr></thead><tbody>{rows.map((w) => <tr key={w.id}>
    <td><Link className="t" href={`/projects/${w.projectCode}#work`}>{w.title}</Link><div className="cap">{WORK_CATEGORIES[w.category]}{w.waitingFor && `, waiting for ${CAUSES[w.waitingFor].toLowerCase()}`}</div></td><td>{w.projectName}<div className="cap num">{w.projectCode}</div></td><td>{w.assignee ?? "Unassigned"}{w.outside && <div className="cap">{w.outside}</div>}</td><td data-l="Priority:">{PRIORITIES[w.priority]}</td><td><Due due={w.due} today={today} /></td><td><WorkBadge w={w} today={today} /></td></tr>)}</tbody></table>
);
