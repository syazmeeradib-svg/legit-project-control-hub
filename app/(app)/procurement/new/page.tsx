import { redirect } from "next/navigation";
import { OrderForm, PickProject } from "@/components/costs-order-form";
import { PageHead } from "@/components/ui";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getOrderOptions, getOrderProjects } from "@/lib/cost-queries";
export const metadata = { title: "New order" };
export default async function Page({ searchParams }: { searchParams: Promise<{ project?: string | string[] }> }) {
  const user = await requireUser(); if (!user.canBuy) redirect("/procurement");
  const { project } = await searchParams, opt = typeof project === "string" ? await getOrderOptions(project) : null;
  return opt?.lines.length ? <><PageHead title="New order" sub={`${opt.name}, ${opt.code}`} /><OrderForm opt={opt} workspace={(await isDemoWorkspace()) ? "demo" : "live"} /></> : <><PageHead title="New order" /><PickProject projects={await getOrderProjects()} /></>;
}
