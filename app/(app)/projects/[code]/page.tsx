import { notFound } from "next/navigation";
import { ProjectDetail } from "@/components/project-detail";
import { requireUser } from "@/lib/auth";
import { getProjectCost, getProjectPurchases } from "@/lib/cost-queries";
import { getProjectBilling } from "@/lib/finance-queries";
import { getFormOptions, getProject } from "@/lib/queries";
import { getContractors, getTaskFiles } from "@/lib/site-queries";
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) { return { title: (await params).code }; }
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params, user = await requireUser(), data = await getProject(code); if (!data) notFound();
  const [{ people }, orders, cost, contractors, files, billing] = await Promise.all([getFormOptions(), getProjectPurchases(code), user.canSeeCost && data.project.status !== "proposal" ? getProjectCost(code) : null, getContractors(code), getTaskFiles(code), getProjectBilling(code)]);
  return <ProjectDetail data={data} people={people} canEdit={user.canEdit} orders={orders} cost={cost} contractors={contractors} files={files} me={user.id} sales={user.canSeeQuotes} billing={billing} />;
}
