import type { ReactNode } from "react";
import { dueText, initials, projectLabel, projectTone, workLabel, workTone, type ProjectRow, type Tone, type WorkRow } from "@/lib/domain";
import { Icon, type IconName } from "./icons";
export { Icon, type IconName };

export const Badge = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`badge t-${tone}${tone === "critical" ? " late" : ""}`}>{children}</span>;
export const ProjectBadge = ({ p }: { p: ProjectRow }) => <Badge tone={projectTone(p)}>{projectLabel(p)}</Badge>;
export const WorkBadge = ({ w, today }: { w: WorkRow; today: string }) => <Badge tone={workTone(w, today)}>{workLabel(w, today)}</Badge>;
export const Due = ({ due, today, open = true }: { due: string | null; today: string; open?: boolean }) =>
  <span className="num" style={{ whiteSpace: "nowrap", ...(open && due && due < today ? { color: "var(--critical)", fontWeight: 600 } : {}) }}>{dueText(due, today)}</span>;

/** Solid = verified work. Hatch = remaining. Red tick = where the programme says it should be today. */
export const Progress = ({ value, planned, big, label = "Progress" }: { value: number | null; planned?: number | null; big?: boolean; label?: string }) => (
  <div className={`bar${big ? " big" : ""}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? 0}
    aria-valuetext={value === null ? "No milestones yet" : `${value}% done${planned == null ? "" : `, ${planned}% planned by today`}`} style={{ "--v": value ?? 0, "--p": planned ?? 0 } as React.CSSProperties}>
    <i />{planned != null && planned > 0 && planned < 100 && <b />}
  </div>
);
export const Avatar = ({ name }: { name: string | null }) => <span className="avatar s" title={name ?? "Unassigned"} aria-hidden="true">{name ? initials(name) : "–"}</span>;
export const Empty = ({ icon = "check", title, children }: { icon?: IconName; title: string; children?: ReactNode }) => <div className="empty"><Icon n={icon} s={28} /><h3>{title}</h3>{children}</div>;
export const Skeleton = ({ h, w }: { h: string; w?: string }) => <div className="skel" style={{ height: h, width: w }} />;
export const Card = ({ title, action, children, id }: { title?: ReactNode; action?: ReactNode; children: ReactNode; id?: string }) =>
  <section className="card" id={id}>{title && <header><h2>{title}</h2>{action}</header>}{children}</section>;
export const PageHead = ({ title, sub, icon, children }: { title: string; sub?: ReactNode; icon?: IconName; children?: ReactNode }) =>
  <div className="phead2">{icon && <span className="tileic"><Icon n={icon} s={28} /></span>}<div className="txt"><h1>{title}</h1>{sub && <p className="mute">{sub}</p>}</div>{children && <div className="acts">{children}</div>}</div>;
