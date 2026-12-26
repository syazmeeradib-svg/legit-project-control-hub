import { notFound } from "next/navigation";
import { SiteDetail } from "@/components/site-detail";
import { requireUser } from "@/lib/auth";
import { getDrawings } from "@/lib/design-queries";
import { getProjectSite } from "@/lib/site-queries";
type Props = { params: Promise<{ code: string }>; searchParams: Promise<{ defect?: string }> };
export async function generateMetadata({ params }: Props) { return { title: `Site ${(await params).code}` }; }
export default async function Page({ params, searchParams }: Props) {
  const { code } = await params, { defect } = await searchParams, user = await requireUser(), data = await getProjectSite(code); if (!data) notFound();
  return <SiteDetail data={data} drawings={await getDrawings(code)} me={user.id} canEdit={user.canEdit} open={typeof defect === "string" ? defect : undefined} />;
}
