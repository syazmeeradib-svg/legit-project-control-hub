import { notFound } from "next/navigation";
import { BackLink } from "@/components/costs-summary";
import { SalePage } from "@/components/sales-quote";
import { requireUser } from "@/lib/auth";
import { getCompany } from "@/lib/queries";
import { getSale } from "@/lib/sales-queries";
type Props = { params: Promise<{ code: string }>; searchParams: Promise<{ rev?: string }> };
export async function generateMetadata({ params }: Props) { return { title: `Quotation ${(await params).code}` }; }
export default async function Page({ params, searchParams }: Props) {
  const user = await requireUser(), { rev } = await searchParams; if (!user.canSeeQuotes) notFound();
  const [data, company] = await Promise.all([getSale((await params).code, rev && /^\d{1,3}$/.test(rev) ? Number(rev) : undefined), getCompany()]); if (!data) notFound();
  return <><div className="noprint"><BackLink href="/sales">Sales</BackLink></div><SalePage key={data.quote?.id} data={data} company={company} me={{ id: user.id, sell: user.canSell, see: user.canSeeCost, cost: user.canSeeCost && (user.canBuy || user.canSell), decide: user.canApproveQuotes || user.canCover, edit: user.canEdit }} /></>;
}
