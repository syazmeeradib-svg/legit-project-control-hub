import Link from "next/link";
import { CATEGORIES, CAUSES, day, daysBetween, isDated, type ProjectRow } from "@/lib/domain";
import { Avatar, Progress, ProjectBadge } from "./ui";
import { Axo, layersFor } from "./ui/axo";

export const delayText = (p: ProjectRow, today: string) =>
  p.status === "completed" ? `Completed ${day(p.completedOn, false)}` : p.status !== "active" ? p.holdCause ? `On hold: ${CAUSES[p.holdCause].toLowerCase()}` : "Not running" : p.delayDays > 0 ? `${p.delayDays} day${p.delayDays > 1 ? "s" : ""} behind`
  : !isDated(p) ? "Dates not set" : p.target ? `On programme, ${daysBetween(today, p.target)} days left` : "On programme";

export const ProjectCard = ({ p, today }: { p: ProjectRow; today: string }) => (
  <Link href={`/projects/${p.code}`} className="pcard">
    <div className="pic"><ProjectBadge p={p} /><span className="code">{p.code}</span><Axo show={layersFor(p.progress)} /></div>
    <div className="body">
      <div><h3 className="clip">{p.name}</h3><p className="cap clip">{p.clientName}{p.category ? `, ${CATEGORIES[p.category].toLowerCase()}` : ""}</p></div>
      <div className="stack" style={{ gap: ".55rem" }}>
        <div className="between"><span className="pct">{p.progress === null ? "–" : `${p.progress}%`}</span><span className="cap" style={p.delayDays > 0 ? { color: "var(--critical)", fontWeight: 600 } : undefined}>{delayText(p, today)}</span></div>
        <Progress value={p.progress} planned={p.status === "active" ? p.planned : null} />
        <div className="foot num"><span>{day(p.start, false)}</span><span>{day(p.target)}</span></div>
      </div>
      <div className="row cap"><Avatar name={p.managerName} /><span className="clip">{p.managerName ?? "No project manager"}</span></div>
    </div>
  </Link>
);
