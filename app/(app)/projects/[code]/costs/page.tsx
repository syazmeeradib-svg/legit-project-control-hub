import { notFound } from "next/navigation";
import { ProjectCosts } from "@/components/costs-budget";
import { BackLink } from "@/components/costs-summary";
import { PageHead } from "@/components/ui";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getProjectCosts } from "@/lib/cost-queries";
import { getCash } from "@/lib/finance-queries";
import { getToday } from "@/lib/queries";
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) { return { title: `Costs, ${(await params).code}` }; }
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params, user = await requireUser(), data = user.canSeeCost ? await getProjectCosts(code) : null; if (!data) notFound();
  return <><BackLink href={`/projects/${code}`}>{data.cost.name}</BackLink><PageHead title="Costs" icon="costs" /><ProjectCosts {...data} cash={await getCash(code)} today={await getToday()} canBuy={user.canBuy} workspace={(await isDemoWorkspace()) ? "demo" : "live"} /></>;
}
