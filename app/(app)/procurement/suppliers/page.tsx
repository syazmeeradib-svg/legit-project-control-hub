import { SupplierList } from "@/components/costs-suppliers";
import { PageHead } from "@/components/ui";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getSuppliers } from "@/lib/cost-queries";
export const metadata = { title: "Suppliers" };
export default async function Page() { const user = await requireUser(); return <><PageHead title="Suppliers" icon="box" /><SupplierList rows={await getSuppliers()} canBuy={user.canBuy} workspace={(await isDemoWorkspace()) ? "demo" : "live"} /></>; }
