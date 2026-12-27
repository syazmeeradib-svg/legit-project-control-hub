import Link from "next/link";
import { rm, type ProjectCost } from "@/lib/domain";
import { Badge, Icon, Progress } from "./ui";

export const share = (c: Pick<ProjectCost, "budget" | "committed">) => (c.budget ? Math.min(100, Math.round((c.committed / c.budget) * 100)) : 0);
export const pct = (n: number | null) => (n === null ? "Not available" : `${n.toFixed(1)}%`);
/** Everything that makes the margin less certain than it looks, in one place. */
export const costWarnings = (c: ProjectCost) => [
  c.contract === null && "The project has no contract value, so there is no margin yet.",
  c.lines === 0 && "No budget yet, so there is no margin.",
  c.overLines > 0 && `${c.overLines} budget line${c.overLines > 1 ? "s are" : " is"} over budget.`,
  c.lines > 0 && c.sst === null && !c.sstSet && "Nobody has said how much SST is inside the contract value. The margin assumes none.",
  c.lines > 0 && !c.locked && "The budget is still a draft. Lock it once it is agreed.",
  c.provisionalOpen > 0 && `${c.provisionalOpen} provisional line${c.provisionalOpen > 1 ? "s are" : " is"} still an estimate.`,
].filter(Boolean) as string[];

/** The four figures a director asks for, with the share of the budget already committed. */
export function CostFigures({ c }: { c: ProjectCost }) {
  const loss = c.margin !== null && c.margin < 0;
  return <><div className="figs">
    <div><span className="cap">Contract, after changes{c.sst ? " and SST" : ""}</span><b className="stat num">{c.revenue === null ? "Not set" : rm(c.revenue)}</b></div>
    <div><span className="cap">Budget</span><b className="stat num">{c.lines ? rm(c.budget!) : "Not set"}</b></div>
    <div><span className="cap">Committed</span><b className="stat num">{rm(c.committed)}</b></div>
    <div className={loss ? "bad" : "gold"}><span className="cap">Expected margin</span><b className="stat num">{c.margin === null ? "Not available" : rm(c.margin)}</b><span className="cap num">{c.margin === null ? "" : pct(c.marginPct)}</span></div>
  </div>
    <dl className="facts num" style={{ marginTop: "1rem" }}>{([["Actual, billed so far", c.actual], ["Paid to suppliers", c.paidOut], ["Still to pay", c.owedOut], ["Invoiced to client", c.invoiced], ["Received from client", c.received]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{rm(v)}</dd></div>)}</dl>
    {c.lines > 0 && <div style={{ marginTop: "1rem" }}><div className="between cap" style={{ marginBottom: ".35rem" }}><span>{share(c)}% of the budget is committed</span><span className="num">Expected cost {rm(c.forecast!)}</span></div><Progress value={share(c)} label="Budget committed" /></div>}
    <p className="cap" style={{ marginTop: ".75rem" }}>Margin before own staff and overheads. Committed is everything ordered. Actual is the part already billed, or bought directly.</p></>;
}

/** The small card on the project page. */
export function CostCard({ c }: { c: ProjectCost }) {
  const notes = costWarnings(c);
  return <section className="card" id="costs"><header><h2>Costs</h2><Link className="btn sm" href={`/projects/${c.code}/costs`}>Open costs</Link></header>
    <p className="num"><span className="stat" style={{ fontSize: "2rem" }}>{rm(c.committed)}</span> <span className="mute">committed of {c.lines ? rm(c.budget!) : "no budget"}</span></p>
    <div style={{ margin: ".6rem 0" }}><Progress value={share(c)} label="Budget committed" /></div>
    <p className="between"><span>Actual, billed so far</span><b className="num">{rm(c.actual)}</b></p><p className="between"><span>Expected margin</span><b className="num">{c.margin === null ? "Not available" : `${rm(c.margin)}, ${pct(c.marginPct)}`}</b></p>
    {notes[0] && <p className={`note ${c.overLines > 0 ? "t-critical" : "t-pending"}`} style={{ marginTop: ".6rem" }}>{notes[0]}</p>}</section>;
}

export function CostTable({ rows }: { rows: ProjectCost[] }) {
  return <table className="table"><thead><tr><th>Project</th><th className="r">Contract, after changes</th><th className="r">Budget</th><th className="r">Committed</th><th className="r">Expected margin</th><th>Check</th></tr></thead><tbody>{rows.map((c) => <tr key={c.code}>
    <td><Link className="t" href={`/projects/${c.code}/costs`}>{c.name}</Link><div className="cap num">{c.code}</div></td>
    <td className="r" data-l="Contract:">{c.revenue === null ? "Not set" : rm(c.revenue)}</td><td className="r" data-l="Budget:">{c.lines ? rm(c.budget!) : "Not set"}</td><td className="r" data-l="Committed:">{rm(c.committed)}{c.actual > 0 && <div className="cap">{rm(c.actual)} billed</div>}</td>
    <td className="r" data-l="Margin:">{c.margin === null ? <span className="mute">Not available</span> : <><b style={c.margin < 0 ? { color: "var(--critical)" } : undefined}>{rm(c.margin)}</b><div className="cap">{pct(c.marginPct)}</div></>}</td>
    <td>{c.overLines > 0 ? <Badge tone="critical">Over budget</Badge> : !c.lines ? <Badge tone="idle">No budget</Badge> : !c.locked ? <Badge tone="pending">Draft budget</Badge> : <Badge tone="done">Within budget</Badge>}</td></tr>)}</tbody></table>;
}
export const BackLink = ({ href, children }: { href: string; children: string }) => <Link href={href} className="link"><span style={{ transform: "rotate(-135deg)", display: "inline-flex", marginRight: ".3rem" }}><Icon n="go" s={14} /></span>{children}</Link>;
