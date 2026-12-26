import { ProjectForm } from "@/components/project-forms";
import { PageHead } from "@/components/ui";
import { getFormOptions } from "@/lib/queries";
export const metadata = { title: "New project" };
export default async function New() { const o = await getFormOptions(); return <div style={{ maxWidth: "56rem" }}><PageHead title="New project" sub="The project ID is assigned when you save, and never changes." /><ProjectForm {...o} /></div>; }
