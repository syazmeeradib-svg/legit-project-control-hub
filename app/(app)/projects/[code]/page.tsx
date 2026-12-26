import { notFound } from "next/navigation";
import { ProjectDetail } from "@/components/project-detail";
import { requireUser } from "@/lib/auth";
import { getFormOptions, getProject } from "@/lib/queries";
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) { return { title: (await params).code }; }
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params, user = await requireUser(), data = await getProject(code); if (!data) notFound();
  return <ProjectDetail data={data} people={(await getFormOptions()).people} canEdit={user.canEdit} />;
}
