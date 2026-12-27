import { notFound } from "next/navigation";
import { ProjectReport } from "@/components/reports";
import { BackLink } from "@/components/costs-summary";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getCompany, getProject } from "@/lib/queries";
import { plusDays } from "@/lib/report";
import { getProgress } from "@/lib/report-queries";
import { getProjectSite } from "@/lib/site-queries";
export const metadata = { title: "Project report" };
export default async function Page({ searchParams }: { searchParams: Promise<{ code?: string; days?: string; client?: string }> }) {
  const user = await requireUser(), q = await searchParams, code = String(q.code ?? ""), days = [7, 14, 30].find((n) => String(n) === q.days) ?? 14, d = await getProject(code); if (!d || d.project.status === "proposal") notFound();
  const from = plusDays(d.today, -days), [extra, site, company, demo] = await Promise.all([getProgress(code, from), getProjectSite(code), getCompany(), isDemoWorkspace()]);
  return <><div className="noprint"><BackLink href="/reports">Reports</BackLink></div><ProjectReport d={d} extra={extra} contractors={site?.contractors ?? []} defects={site?.defects ?? []} handover={site?.handover ?? null} from={from} soon={plusDays(d.today, days)} client={!!q.client} company={company} by={user.name} demo={demo} /></>;
}
