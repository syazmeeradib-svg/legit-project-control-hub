import { TvBoard } from "@/components/tv";
import { requireUser } from "@/lib/auth";
import { getCompany, getDashboard } from "@/lib/queries";
export const metadata = { title: "Office TV" }; export const dynamic = "force-dynamic";
export default async function Tv() { await requireUser(); return <TvBoard data={await getDashboard()} company={(await getCompany()).name} />; }
