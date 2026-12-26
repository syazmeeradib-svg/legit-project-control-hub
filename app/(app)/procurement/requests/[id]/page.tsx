import { notFound } from "next/navigation";
import { BackLink } from "@/components/costs-summary";
import { PurchaseRequest } from "@/components/purchase-request";
import { requireUser } from "@/lib/auth";
import { getRequest } from "@/lib/purchase-queries";
export const metadata = { title: "Purchase request" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(), data = await getRequest((await params).id); if (!data) notFound();
  return <><BackLink href="/procurement">Procurement</BackLink><PurchaseRequest data={data} me={{ id: user.id, see: user.canSeeCost, buy: user.canBuy, edit: user.canEdit, review: user.canReview, decide: user.canApprove || user.canCover }} /></>;
}
