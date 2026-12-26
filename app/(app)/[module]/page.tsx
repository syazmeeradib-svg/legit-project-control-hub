import Link from "next/link";
import { notFound } from "next/navigation";
import { PaymentsTable } from "@/components/payments-table";
import { ProjectTable } from "@/components/projects-explorer";
import { AddWork } from "@/components/quick-add";
import { Card, Empty, Icon, PageHead } from "@/components/ui";
import type { IconName } from "@/components/ui/icons";
import { WorkTable } from "@/components/work-table";
import { projectLabel } from "@/lib/domain";
import { getPayments, getProjects, getToday, getWork } from "@/lib/queries";

// Each page shows only what the database really holds. `note` says in plain words what is not here yet.
const M: Record<string, { title: string; icon: IconName; now: string; note?: string }> = {
  site: { title: "Site Management", icon: "site", now: "Open site issues" },
  payments: { title: "Client Payments", icon: "payment", now: "Outstanding payment stages" },
  documents: { title: "Documents", icon: "docs", now: "Current drawings by project", note: "Files stay in Google Drive for now. This page opens each project's drawings folder; uploading here is not possible yet." },
  handover: { title: "Handover & Defects", icon: "handover", now: "Projects in rectification or handover", note: "Client sign-off and warranty records are not here yet. Record each defect as a site issue." },
  reports: { title: "Reports", icon: "reports", now: "Delayed projects" },
};
export async function generateMetadata({ params }: { params: Promise<{ module: string }> }) { return { title: M[(await params).module]?.title ?? "Not found" }; }
export default async function Module({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params; if (!Object.hasOwn(M, module)) notFound();
  const m = M[module], today = await getToday();
  let body, more; const type = ({ site: "site_issue" } as const)[module as "site"];
  if (type) body = <WorkTable rows={await getWork(type)} today={today} type={type} />;
  else if (module === "payments") body = <PaymentsTable rows={[...(await getPayments())]} today={today} />;
  else if (module === "documents") { const rows = (await getProjects()).filter((p) => p.status === "active" || p.status === "on_hold"); body = rows.length ? <ul className="list">{rows.map((p) => <li key={p.id} className="li"><span className="txt"><Link className="ttl" href={`/projects/${p.code}`}>{p.name}</Link><br /><span className="cap num">{p.code}, {projectLabel(p).toLowerCase()}</span></span>{p.drawingsUrl ? <a className="btn sm" href={p.drawingsUrl} target="_blank" rel="noreferrer"><Icon n="docs" s={16} />Open drawings</a> : <span className="cap">No link. Add it under Edit project</span>}</li>)}</ul> : <Empty icon="docs" title="No open project" />; }
  else {
    const rows = (await getProjects()).filter((p) => module === "reports" ? p.delayDays > 0 : p.status === "active" && (p.stage === "handover" || p.stage === "rectification"));
    body = rows.length ? <ProjectTable projects={rows} today={today} /> : <Empty title={module === "reports" ? "No delayed projects" : "No project is at handover"} />;
    if (module === "handover") { const codes = new Set(rows.map((p) => p.code)), open = rows.length ? (await getWork("site_issue")).filter((w) => codes.has(w.projectCode)) : []; more = <Card title="Open site issues on these projects">{open.length ? <WorkTable rows={open} today={today} type="site_issue" /> : <div className="between wrap"><p className="mute">No open issue.</p><AddWork type="site_issue">Add site issue</AddWork></div>}</Card>; }
  }
  return <><PageHead title={m.title} icon={m.icon} sub={m.note} /><div className="stack"><Card title={m.now}>{body}</Card>{more}{module === "reports" && <Card title="Download as CSV"><p className="mute" style={{ marginBottom: "1rem" }}>Opens in Excel. Each file holds the workspace you are viewing now.</p><div className="row wrap">{[["projects", "Projects"], ["programme", "Milestones and payment stages"], ["work", "Work items"], ["receipts", "Receipts"]].map(([k, l]) => <a key={k} className="btn" href={`/api/export?what=${k}`} download>{l}</a>)}</div></Card>}</div></>;
}
