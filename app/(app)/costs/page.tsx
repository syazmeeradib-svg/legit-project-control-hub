import { CostTable } from "@/components/costs-summary";
import { Card, Empty, PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getCosts } from "@/lib/cost-queries";
import { rm, sen } from "@/lib/domain";
export const metadata = { title: "Costs" };
export default async function Page() {
  const user = await requireUser();
  if (!user.canSeeCost) return <><PageHead title="Costs" icon="costs" /><Card><Empty icon="payment" title="Costs are not open to your account"><p>Management, project managers, Accounts and Purchasing can see them.</p></Empty></Card></>;
  const rows = await getCosts(), known = rows.filter((c) => c.status === "active" && c.margin !== null), sum = (f: (c: (typeof rows)[number]) => number | null) => sen(known.reduce((a, c) => a + (f(c) ?? 0), 0)), revenue = sum((c) => c.revenue), margin = sum((c) => c.margin);
  return <><PageHead title="Costs" icon="costs" sub="What each project is expected to earn, and what is already committed." /><div className="stack">
    {known.length > 0 && <section className="card"><div className="figs"><div><span className="cap">Contracts, after changes</span><b className="stat num">{rm(revenue)}</b></div><div><span className="cap">Committed</span><b className="stat num">{rm(sum((c) => c.committed))}</b></div><div><span className="cap">Actual, billed so far</span><b className="stat num">{rm(sum((c) => c.actual))}</b></div><div className={margin < 0 ? "bad" : "gold"}><span className="cap">Expected margin</span><b className="stat num">{rm(margin)}</b><span className="cap num">{revenue ? `${((margin / revenue) * 100).toFixed(1)}%` : ""}</span></div></div>
      <p className="cap" style={{ marginTop: ".75rem" }}>{known.length} active project{known.length > 1 ? "s" : ""} with a budget. Margin before own staff and overheads.</p></section>}
    <Card title="By project, lowest margin first">{rows.length ? <CostTable rows={rows} /> : <Empty title="No projects yet" />}</Card>
    <Card title="Download as CSV"><p className="mute" style={{ marginBottom: "1rem" }}>Opens in Excel. Each file holds the workspace you are viewing now.</p><div className="row wrap">{[["margin", "Margin by project"], ["budget", "Budget lines"], ["purchases", "Orders"], ["bills", "Supplier bills"], ["supplier-payments", "Payments to suppliers"]].map(([k, l]) => <a key={k} className="btn" href={`/api/export?what=${k}`} download>{l}</a>)}</div></Card></div></>;
}
