import { notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/costs-summary";
import { QuoteEditor } from "@/components/sales-editor";
import { PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getBilling } from "@/lib/finance-queries";
import { getLastWording, getSale } from "@/lib/sales-queries";
export const metadata = { title: "Prepare quotation" };
/** The draft being worked on, or a new one. A quotation that has moved on is only shown, never edited. */
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser(), { code } = await params, data = user.canSell ? await getSale(code) : null; if (!data) notFound();
  const { project: p, quotes } = data, working = quotes.find((q) => ["draft", "approval", "approved"].includes(q.status));
  if (working ? working.status !== "draft" : p.contractValue !== null || ["completed", "cancelled"].includes(p.status) || quotes.some((q) => q.status === "sent" || q.status === "declined")) redirect(`/sales/${code}`);
  const own = working && data.quote?.id !== working.id ? (await getSale(code, working.revision))! : data, until = new Date(Date.parse(data.today) + 30 * 864e5).toISOString().slice(0, 10);
  const billing = await getBilling();
  return <><BackLink href={`/sales/${code}`}>{p.name}</BackLink><PageHead title={working ? working.no : "New quotation"} icon="sales" sub={p.clientName} /><QuoteEditor key={working?.id ?? "new"} code={code} quote={working} lines={working ? own.lines : []} costs={working ? own.costs : {}} see={user.canSeeCost} wording={working ? { terms: null, exclusions: null } : await getLastWording()} until={until} sst={{ on: billing.sstOn, rate: billing.sstRate }} /></>;
}
