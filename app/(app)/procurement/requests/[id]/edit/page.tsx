import { notFound, redirect } from "next/navigation";
import { RequestForm } from "@/components/purchase-form";
import { PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getRequest, getRequestForm } from "@/lib/purchase-queries";
export const metadata = { title: "Edit request" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, user = await requireUser(), data = await getRequest(id); if (!data) notFound();
  if (data.request.status !== "open" || data.request.increase || !user.canEdit || !(user.canBuy || data.request.requestedById === user.id)) redirect(`/procurement/requests/${id}`);
  const opt = await getRequestForm(data.request.projectCode); if (!opt) notFound();
  return <><PageHead title="Edit request" sub={`${opt.name}, ${opt.code}`} /><RequestForm opt={opt} request={data.request} lines={data.lines} /></>;
}
