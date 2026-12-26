import { notFound, redirect } from "next/navigation";
import { OrderForm } from "@/components/costs-order-form";
import { PageHead } from "@/components/ui";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getOrderOptions, getPurchase } from "@/lib/cost-queries";
export const metadata = { title: "Edit order" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, user = await requireUser(), data = user.canBuy ? await getPurchase(id) : null; if (!data) notFound();
  if (data.order.status !== "draft") redirect(`/procurement/${id}`);
  const opt = await getOrderOptions(data.order.projectCode); if (!opt) notFound();
  return <><PageHead title="Edit order" sub={`${opt.name}, ${opt.code}`} /><OrderForm opt={opt} order={data.order} lines={data.lines} workspace={(await isDemoWorkspace()) ? "demo" : "live"} /></>;
}
