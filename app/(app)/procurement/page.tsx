import Link from "next/link";
import { OrderBoard } from "@/components/costs-orders";
import { Card, Icon, PageHead } from "@/components/ui";
import { WorkTable } from "@/components/work-table";
import { requireUser } from "@/lib/auth";
import { getPurchases, ORDERS_SHOWN } from "@/lib/cost-queries";
import { getToday, getWork } from "@/lib/queries";
export const metadata = { title: "Procurement" };
export default async function Page() {
  const user = await requireUser(), [orders, work, today] = await Promise.all([getPurchases(), getWork("procurement"), getToday()]), covered = new Set(orders.filter((o) => o.status === "issued").map((o) => o.taskId)), loose = work.filter((w) => !covered.has(w.id));
  return <><PageHead title="Procurement" icon="box"><Link className="btn" href="/procurement/suppliers">Suppliers</Link>{user.canBuy && <Link className="btn pri" href="/procurement/new"><Icon n="plus" s={18} />New order</Link>}</PageHead>
    <div className="stack"><Card title="Orders"><OrderBoard orders={orders} today={today} />{orders.length === ORDERS_SHOWN && <p className="cap" style={{ marginTop: "1rem" }}>Showing {ORDERS_SHOWN} orders, open ones first. Every order is on its project page.</p>}</Card>
      {loose.length > 0 && <Card title="Still to order"><p className="mute" style={{ marginBottom: ".5rem" }}>Open procurement items with no issued order yet.</p><WorkTable rows={loose} today={today} /></Card>}</div></>;
}
