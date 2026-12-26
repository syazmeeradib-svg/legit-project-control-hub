import Link from "next/link";
import { ProjectsExplorer } from "@/components/projects-explorer";
import { Empty, Icon, PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getProjects, getToday } from "@/lib/queries";
export const metadata = { title: "Projects" };
export default async function Projects({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  const user = await requireUser(), { state } = await searchParams, [projects, today] = await Promise.all([getProjects(), getToday()]);
  return <><PageHead title="Projects"><nav className="seg" aria-label="Section"><Link href="/projects" aria-current="page">Projects</Link><Link href="/work">Work items</Link></nav>{user.canEdit && <Link href="/projects/new" className="btn pri"><Icon n="plus" s={18} />New project</Link>}</PageHead>
    {projects.length ? <ProjectsExplorer key={state} projects={[...projects]} today={today} initial={{ state: state ?? "" }} /> : <div className="card"><Empty icon="projects" title="No projects yet"><p>Each project gets one ID that every module uses.</p></Empty></div>}</>;
}
