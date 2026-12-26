import { notFound } from "next/navigation";
import { EnquiryForm } from "@/components/sales-form";
import { PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getFormOptions } from "@/lib/queries";
export const metadata = { title: "New enquiry" };
export default async function Page() {
  const user = await requireUser(); if (!user.canSell) notFound();
  return <div style={{ maxWidth: "56rem" }}><PageHead title="New enquiry" sub="It gets its project ID now and keeps it through design, site and handover." /><EnquiryForm {...await getFormOptions()} me={user.id} /></div>;
}
