import { notFound } from "next/navigation";
import { DesignDetail } from "@/components/design";
import { requireUser } from "@/lib/auth";
import { getDesign, getDrawings } from "@/lib/design-queries";
import { getWork } from "@/lib/queries";
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) { return { title: `Design ${(await params).code}` }; }
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params, user = await requireUser(), [data, items, drawings] = await Promise.all([getDesign(code), getWork("design"), getDrawings(code)]); if (!data) notFound();
  return <DesignDetail {...data} items={items.filter((w) => w.projectCode === code)} lead={user.canLeadDesign} mine={user.canDesign && data.design?.leadId === user.id} drawings={drawings} me={{ id: user.id, edit: user.canEdit, check: user.canCheckDrawings, boss: user.canPassDrawings }} />;
}
