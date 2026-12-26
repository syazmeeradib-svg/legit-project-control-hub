import Link from "next/link";
import { notFound } from "next/navigation";
import { ProjectTable } from "@/components/projects-explorer";
import { Card, Due, Empty, PageHead } from "@/components/ui";
import { WorkTable } from "@/components/work-table";
import { day, rm } from "@/lib/domain";
import { getPayments, getProjects, getToday, getWork } from "@/lib/queries";

// Later phases replace each of these pages with the full module. Until then they show only what the database really holds.
const M: Record<string, { title: string; phase: number; now: string; next: string }> = {
  design: { title: "Design Management", phase: 2, now: "Open design items", next: "Drawing register with revisions, client approvals, material selections and issue to site." },
  site: { title: "Site Management", phase: 3, now: "Open site issues", next: "Daily site reports, inspections, issue photos from the phone and variation orders." },
  procurement: { title: "Procurement", phase: 4, now: "Open procurement items", next: "BOQ quantities, suppliers, purchase orders and delivery tracking." },
  payments: { title: "Client Payments", phase: 5, now: "Outstanding payment stages", next: "Invoices, printed receipts and cash flow forecast." },
  documents: { title: "Documents", phase: 6, now: "Project files", next: "Upload, preview, versions and search across 12 project folders." },
  handover: { title: "Handover & Defects", phase: 6, now: "Projects in rectification or handover", next: "Defect register, handover checklist, client sign-off and warranty tracking." },
  reports: { title: "Reports", phase: 7, now: "Delayed projects", next: "Progress, procurement, payment and defect reports with PDF and Excel export." },
};
export async function generateMetadata({ params }: { params: Promise<{ module: string }> }) { return { title: M[(await params).module]?.title ?? "Not found" }; }
export default async function Module({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params; if (!Object.hasOwn(M, module)) notFound();
  const m = M[module], today = await getToday();
  let body; const type = ({ site: "site_issue", procurement: "procurement", design: "design" } as const)[module as "site"];
  if (type) body = <WorkTable rows={await getWork(type)} today={today} />;
  else if (module === "payments") { const rows = await getPayments(); body = rows.length ? <table className="table"><thead><tr><th>Stage</th><th>Project</th><th>Due</th><th className="r">Amount</th><th className="r">Received</th><th className="r">Outstanding</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td><Link className="t" href={`/projects/${r.projectCode}#payments`}>{r.title}</Link></td><td>{r.projectName}<div className="cap num">{r.projectCode}</div></td><td>{day(r.due, false)}<div className="cap"><Due due={r.due} today={today} /></div></td><td className="r" data-l="Amount:">{rm(r.amount)}</td><td className="r" data-l="Received:">{rm(r.received)}</td><td className="r" data-l="Outstanding:"><b>{rm(Math.round((r.amount - r.received) * 100) / 100)}</b></td></tr>)}</tbody></table> : <Empty title="No outstanding payment stages" />; }
  else if (module === "documents") body = <Empty icon="docs" title="No file storage connected yet"><p>The database is ready to index files. Choosing where files live (Supabase Storage or Google Drive) is part of Phase 6.</p></Empty>;
  else { const rows = (await getProjects()).filter((p) => module === "reports" ? p.delayDays > 0 : p.status === "active" && (p.stage === "handover" || p.stage === "rectification")); body = rows.length ? <ProjectTable projects={rows} today={today} /> : <Empty title={module === "reports" ? "No delayed projects" : "No project is at handover"} />; }
  return <><PageHead title={m.title} /><p className="note t-gold" style={{ marginBottom: "1rem" }}><b>Full module: Phase {m.phase}.</b> {m.next}</p><div className="stack"><Card title={m.now}>{body}</Card>{module === "reports" && <Card title="Download as CSV"><p className="mute" style={{ marginBottom: "1rem" }}>Opens in Excel. Each file holds the workspace you are viewing now.</p><div className="row wrap">{[["projects", "Projects"], ["programme", "Milestones and payment stages"], ["work", "Work items"], ["receipts", "Receipts"]].map(([k, l]) => <a key={k} className="btn" href={`/api/export?what=${k}`} download>{l}</a>)}</div></Card>}</div></>;
}
