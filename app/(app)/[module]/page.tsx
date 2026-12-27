import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { PaymentsTable } from "@/components/payments-table";
import { ProjectTable } from "@/components/projects-explorer";
import { Card, Empty, PageHead } from "@/components/ui";
import type { IconName } from "@/components/ui/icons";
import { InvoiceList } from "@/components/invoices";
import { getInvoices } from "@/lib/finance-queries";
import { getPayments, getProjects, getToday } from "@/lib/queries";

// Each page shows only what the database really holds. `note` says in plain words what is not here yet.
const M: Record<string, { title: string; icon: IconName; now: string; note?: string }> = {
  payments: { title: "Client Payments", icon: "payment", now: "Outstanding payment stages" },
  reports: { title: "Reports", icon: "reports", now: "Delayed projects" },
};
export async function generateMetadata({ params }: { params: Promise<{ module: string }> }) { return { title: M[(await params).module]?.title ?? "Not found" }; }
export default async function Module({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params; if (!Object.hasOwn(M, module)) notFound();
  const m = M[module], user = await requireUser(), today = await getToday();
  let body;
  if (module === "payments") body = <PaymentsTable rows={[...(await getPayments())]} today={today} />;
  else { const rows = (await getProjects()).filter((p) => p.delayDays > 0); body = rows.length ? <ProjectTable projects={rows} today={today} /> : <Empty title="No delayed projects" />; }
  const sent = module === "payments" ? await getInvoices() : null;
  return <><PageHead title={m.title} icon={m.icon} sub={m.note} /><div className="stack"><Card title={m.now}>{body}</Card>{sent && <Card title="Invoices" id="invoices" action={sent.length > 0 && <a className="btn sm" href="/api/export?what=invoices" download>Download CSV</a>}><InvoiceList rows={sent} today={today} /></Card>}{module === "reports" && <Card title="Download as CSV"><p className="mute" style={{ marginBottom: "1rem" }}>Opens in Excel. Each file holds the workspace you are viewing now.</p><div className="row wrap">{[["projects", "Projects"], ["programme", "Milestones and payment stages"], ["work", "Work items"], ["receipts", "Receipts"], ["invoices", "Invoices"], ...(user.canSeeQuotes ? [["quotations", "Quotations with BOQ"]] : [])].map(([k, l]) => <a key={k} className="btn" href={`/api/export?what=${k}`} download>{l}</a>)}</div></Card>}</div></>;
}
