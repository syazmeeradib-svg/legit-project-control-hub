import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { PaymentsTable } from "@/components/payments-table";
import { Card, PageHead } from "@/components/ui";
import type { IconName } from "@/components/ui/icons";
import { InvoiceList } from "@/components/invoices";
import { getInvoices } from "@/lib/finance-queries";
import { getPayments, getToday } from "@/lib/queries";

// Each page shows only what the database really holds. `note` says in plain words what is not here yet.
const M: Record<string, { title: string; icon: IconName; now: string; note?: string }> = {
  payments: { title: "Client Payments", icon: "payment", now: "Outstanding payment stages" },
};
export async function generateMetadata({ params }: { params: Promise<{ module: string }> }) { return { title: M[(await params).module]?.title ?? "Not found" }; }
export default async function Module({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params; if (!Object.hasOwn(M, module)) notFound();
  await requireUser(); const m = M[module], today = await getToday();
  const [rows, sent] = await Promise.all([getPayments(), getInvoices()]);
  return <><PageHead title={m.title} icon={m.icon} sub={m.note} /><div className="stack"><Card title={m.now}><PaymentsTable rows={[...rows]} today={today} /></Card><Card title="Invoices" id="invoices" action={sent.length > 0 && <a className="btn sm" href="/api/export?what=invoices" download>Download CSV</a>}><InvoiceList rows={sent} today={today} /></Card></div></>;
}
