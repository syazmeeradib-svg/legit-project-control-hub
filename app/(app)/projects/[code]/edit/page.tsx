import { notFound } from "next/navigation";
import { ProjectForm } from "@/components/project-forms";
import { PageHead } from "@/components/ui";
import { getFormOptions, getProject } from "@/lib/queries";
export const metadata = { title: "Edit project" };
export default async function Edit({ params }: { params: Promise<{ code: string }> }) {
  const data = await getProject((await params).code); if (!data) notFound();
  return <div style={{ maxWidth: "56rem" }}><PageHead title={`Edit ${data.project.name}`} sub={data.project.code} /><ProjectForm {...await getFormOptions()} project={data.project} /></div>;
}
