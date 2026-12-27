import { ProjectTable } from "@/components/projects-explorer";
import { Card, Empty, PageHead } from "@/components/ui";
import { Field } from "@/components/ui/client";
import { requireUser } from "@/lib/auth";
import { getProjects, getToday } from "@/lib/queries";
import { monthName, months } from "@/lib/report";
export const metadata = { title: "Reports" };
export default async function Reports() {
  const user = await requireUser(), today = await getToday(), all = (await getProjects()).filter((p) => p.status !== "proposal" && p.status !== "cancelled" && !p.lost), late = all.filter((p) => p.delayDays > 0);
  const files: [string, string][] = [["projects", "Projects"], ["programme", "Milestones and payment stages"], ["work", "Work items"], ["receipts", "Receipts"], ["invoices", "Invoices"], ...(user.canSeeQuotes ? [["quotations", "Quotations with BOQ"]] as [string, string][] : []), ...(user.canSeeCost ? [["margin", "Cost and margin"], ["budget", "Budgets"], ["purchases", "Purchase orders"], ["bills", "Supplier bills"], ["supplier-payments", "Supplier payments"]] as [string, string][] : [])];
  return <><PageHead title="Reports" icon="reports" sub="Print, save as PDF or open in Excel. Every figure comes straight from the records." /><div className="stack">
    <div className="cols2 even"><Card title="Management report"><p className="mute">For the Boss and the chairman: every project on one sheet, what waits for a decision, and the money of the month.</p>
      <form action="/reports/management" className="stack repform"><Field label="Month" name="month" as="select">{months(today).map((m, i) => <option key={m} value={m}>{monthName(m)}{i === 0 && ", so far"}</option>)}</Field>{user.canSeeCost && <label className="check"><input type="checkbox" name="cost" value="1" /><span>Include cost and margin of each project</span></label>}<div><button className="btn pri">Open report</button></div></form></Card>
      <Card title="Project report"><p className="mute">One project: progress, programme, what is done and what comes next, with site photos.</p>
        {all.length === 0 ? <Empty title="No projects yet" /> : <form action="/reports/project" className="stack repform"><Field label="Project" name="code" as="select">{all.map((p) => <option key={p.code} value={p.code}>{p.name}, {p.code}</option>)}</Field>
          <Field label="Period" name="days" as="select" defaultValue="14"><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option></Field>
          <label className="check"><input type="checkbox" name="client" value="1" /><span>Copy for the client<span className="cap"> Leaves out payments, delay causes, contractors and defects</span></span></label><div><button className="btn pri">Open report</button></div></form>}</Card></div>
    <Card title="Excel" action={<a className="btn sm pri" href="/api/export?what=all&as=xlsx" download>Everything in one file</a>}><p className="mute" style={{ marginBottom: "1rem" }}>Each file holds the workspace you are viewing now, and only what you may see. CSV is there for accounting software.</p>
      <ul className="list">{files.map(([k, l]) => <li key={k} className="li"><span className="txt">{l}</span><span className="row"><a className="btn sm" href={`/api/export?what=${k}&as=xlsx`} download aria-label={`${l}, Excel`}>Excel</a><a className="btn sm ghost" href={`/api/export?what=${k}`} download aria-label={`${l}, CSV`}>CSV</a></span></li>)}</ul></Card>
    <Card title="Delayed projects">{late.length ? <ProjectTable projects={late} today={today} /> : <Empty title="No delayed projects" />}</Card></div></>;
}
