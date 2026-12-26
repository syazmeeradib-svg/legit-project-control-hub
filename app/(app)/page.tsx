import { Dashboard } from "@/components/dashboard";
import { requireUser } from "@/lib/auth";
import { getDashboard } from "@/lib/queries";
export const metadata = { title: "Dashboard" };
export default async function Home() { const user = await requireUser(); return <Dashboard data={await getDashboard()} name={user.name} canEdit={user.canEdit} />; }
