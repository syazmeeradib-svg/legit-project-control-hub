import { notFound } from "next/navigation";
import Link from "next/link";
import { SalesBoard } from "@/components/sales-board";
import { Icon, PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getWork } from "@/lib/queries";
import { getPipeline } from "@/lib/sales-queries";
export const metadata = { title: "Sales" };
export default async function Page() {
  const user = await requireUser(); if (!user.canSeeQuotes) notFound();
  const [{ rows, today }, changes] = await Promise.all([getPipeline(), getWork("change_request")]);
  return <><PageHead title="Sales" icon="sales">{user.canSell && <Link className="btn pri" href="/sales/new"><Icon n="plus" s={18} />New enquiry</Link>}</PageHead><SalesBoard rows={rows} changes={changes} today={today} /></>;
}
