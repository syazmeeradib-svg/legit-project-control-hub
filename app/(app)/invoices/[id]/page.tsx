import { notFound } from "next/navigation";
import { BackLink } from "@/components/costs-summary";
import { InvoicePage } from "@/components/invoices";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getBilling, getInvoice } from "@/lib/finance-queries";
import { getCompany } from "@/lib/queries";
export const metadata = { title: "Invoice" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(), data = await getInvoice((await params).id); if (!data) notFound();
  const [company, { sstNo, bank }] = await Promise.all([getCompany(), getBilling()]);
  return <><div className="noprint"><BackLink href={`/projects/${data.invoice.projectCode}#payments`}>{data.invoice.projectName}</BackLink></div><InvoicePage i={data.invoice} today={data.today} company={company} billing={{ sstNo, bank }} demo={await isDemoWorkspace()} canBill={user.canBill} /></>;
}
