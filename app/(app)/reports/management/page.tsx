import { ManagementReport } from "@/components/reports";
import { BackLink } from "@/components/costs-summary";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getCosts } from "@/lib/cost-queries";
import { getCompany, getToday } from "@/lib/queries";
import { monthName, months, span } from "@/lib/report";
import { getMonthReport } from "@/lib/report-queries";
export const metadata = { title: "Management report" };
export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string; cost?: string }> }) {
  const user = await requireUser(), q = await searchParams, today = await getToday(), all = months(today), month = all.find((m) => m === q.month) ?? all[0], [from, to] = span(month, today);
  const [r, company, demo, costs] = await Promise.all([getMonthReport(from, to, today), getCompany(), isDemoWorkspace(), q.cost && user.canSeeCost ? getCosts() : null]), running = new Set(r.projects.map((p) => p.code));
  return <><div className="noprint"><BackLink href="/reports">Reports</BackLink></div><ManagementReport r={r} month={monthName(month)} from={from} to={to} today={today} company={company} by={user.name} demo={demo} costs={costs?.filter((c) => running.has(c.code)) ?? null} seeCost={user.canSeeCost} /></>;
}
