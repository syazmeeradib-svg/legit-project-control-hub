import { redirect } from "next/navigation";
import { PickProject, RequestForm } from "@/components/purchase-form";
import { PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getRequestForm, getRequestProjects } from "@/lib/purchase-queries";
export const metadata = { title: "New request" };
export default async function Page({ searchParams }: { searchParams: Promise<{ project?: string | string[] }> }) {
  const user = await requireUser(); if (!user.canEdit) redirect("/procurement");
  const { project } = await searchParams, opt = typeof project === "string" ? await getRequestForm(project) : null;
  return opt ? <><PageHead title="New request" sub={`${opt.name}, ${opt.code}`} /><RequestForm opt={opt} /></> : <><PageHead title="New request" /><PickProject projects={await getRequestProjects()} /></>;
}
