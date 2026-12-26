import { DocumentsBoard } from "@/components/documents";
import { PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getLibrary } from "@/lib/site-queries";
export const metadata = { title: "Documents" };
export default async function Page({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const user = await requireUser(), { project } = await searchParams, code = typeof project === "string" && /^[\w-]{3,30}$/.test(project) ? project : null, data = await getLibrary(code);
  return <><PageHead title="Documents" icon="docs" sub="Every file of every project in one place. Only signed-in staff can open them." /><DocumentsBoard {...data} code={data.projects.some((p) => p.code === code) ? code! : ""} me={{ id: user.id, edit: user.canEdit, lead: user.canLeadDesign, cost: user.canSeeCost }} /></>;
}
