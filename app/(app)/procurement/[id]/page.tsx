import { notFound } from "next/navigation";
import { OrderDetail } from "@/components/costs-order";
import { BackLink } from "@/components/costs-summary";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getPurchase } from "@/lib/cost-queries";
import { getOrderBills } from "@/lib/finance-queries";
import { getOrderApproval, getReturns } from "@/lib/purchase-queries";
export const metadata = { title: "Order" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(), data = await getPurchase((await params).id); if (!data) notFound();
  const [approval, returns, bills] = await Promise.all([getOrderApproval(data.order), getReturns(data.order.id), user.canSeeCost ? getOrderBills(data.order.id) : null]);
  return <><div className="noprint"><BackLink href="/procurement">Procurement</BackLink></div><OrderDetail data={data} approval={approval} returns={returns} bills={bills} canBill={user.canBill} boss={user.canApprove} see={user.canSeeCost} buy={user.canBuy} edit={user.canEdit} me={user.id} workspace={(await isDemoWorkspace()) ? "demo" : "live"} /></>;
}
