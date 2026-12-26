import { notFound } from "next/navigation";
import { OrderDetail } from "@/components/costs-order";
import { BackLink } from "@/components/costs-summary";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getPurchase } from "@/lib/cost-queries";
export const metadata = { title: "Order" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(), data = await getPurchase((await params).id); if (!data) notFound();
  return <><div className="noprint"><BackLink href="/procurement">Procurement</BackLink></div><OrderDetail data={data} see={user.canSeeCost} buy={user.canBuy} edit={user.canEdit} me={user.id} workspace={(await isDemoWorkspace()) ? "demo" : "live"} /></>;
}
