import Link from "next/link";
import { Procurement } from "@/components/purchase-board";
import { Icon, PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getPurchases, ORDERS_SHOWN } from "@/lib/cost-queries";
import { getRequests, getReturns } from "@/lib/purchase-queries";
import { getToday, getWork } from "@/lib/queries";
export const metadata = { title: "Procurement" };
export default async function Page() {
  const user = await requireUser(), [requests, orders, returns, work, today] = await Promise.all([getRequests(), getPurchases(), getReturns(), getWork("procurement"), getToday()]);
  const covered = new Set([...orders.filter((o) => o.status === "issued").map((o) => o.taskId), ...requests.filter((r) => !["rejected", "cancelled", "ordered"].includes(r.status)).map((r) => r.taskId)]);
  return <><PageHead title="Procurement" icon="box"><Link className="btn" href="/procurement/suppliers">Suppliers</Link>{user.canEdit && <Link className="btn pri" href="/procurement/new"><Icon n="plus" s={18} />New request</Link>}</PageHead>
    <Procurement requests={requests} orders={orders} returns={returns} loose={work.filter((w) => !covered.has(w.id))} today={today} me={{ buy: user.canBuy, edit: user.canEdit }} full={orders.length === ORDERS_SHOWN} /></>;
}
