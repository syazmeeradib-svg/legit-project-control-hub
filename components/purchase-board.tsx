"use client";
import Link from "next/link";
import { useState } from "react";
import { moveReturn } from "@/lib/purchase-actions";
import { day, poState, qty, REQ_STATES, returnState, rm, type PurchaseRow, type ReqStatus, type RequestRow, type ReturnRow, type WorkRow } from "@/lib/domain";
import { OrderBoard } from "./costs-orders";
import { Badge, Card, Due, Empty, Icon, type IconName } from "./ui";
import { ActionForm, Dialog, Field, FormNote, useAction } from "./ui/client";
import { useUrlFilters } from "./ui/filters";
import { Buttons } from "./work-form";
import { WorkTable } from "./work-table";

const live = (r: RequestRow) => ["open", "review", "approval", "approved"].includes(r.status);
export function RequestTable({ rows, today, showProject = true }: { rows: RequestRow[]; today: string; showProject?: boolean }) {
  const money = rows.some((r) => r.amount !== null);
  return <table className="table"><thead><tr><th>Request</th>{showProject && <th>Project</th>}<th>Needed</th>{money && <th className="r">Amount</th>}<th>Status</th></tr></thead><tbody>{rows.map((r) => { const dead = r.status === "ordered" && !r.orderId, [label, tone] = REQ_STATES[r.status]; return <tr key={r.id}>
    <td><Link className="t" href={`/procurement/requests/${r.id}`}>{r.title}</Link><div className="cap num">{r.no}. {r.requestedBy}</div>{r.supplier ? <div className="cap clip2">{r.supplier}</div> : r.items !== r.title && <div className="cap clip2">{r.items}</div>}</td>
    {showProject && <td>{r.projectName}<div className="cap num">{r.projectCode}</div></td>}<td data-l="Needed:">{r.neededBy ? <><span className="num">{day(r.neededBy, false)}</span>{live(r) && <div className="cap"><Due due={r.neededBy} today={today} /></div>}</> : <span className="mute">Any time</span>}</td>
    {money && <td className="r" data-l="Amount:">{r.amount !== null ? rm(r.amount) : r.quotes ? <span className="cap">{r.quotes} quotation{r.quotes > 1 ? "s" : ""}</span> : <span className="cap">None yet</span>}</td>}
    <td><Badge tone={dead ? "idle" : tone}>{dead ? "Order cancelled" : label}</Badge>{r.waits && <div className="cap" style={{ fontWeight: 700, marginTop: ".25rem" }}>Your turn</div>}{r.status === "approved" && r.approvedFor && <div className="cap">By the coordinator</div>}</td></tr>; })}</tbody></table>;
}

const SHOW: [string, string, (r: RequestRow) => boolean][] = [["mine", "Your turn", (r) => r.waits], ["", "Open", live], ["done", "Finished", (r) => !live(r)], ["all", "All", () => true]];
type Data = { requests: RequestRow[]; orders: PurchaseRow[]; returns: ReturnRow[]; loose: WorkRow[]; today: string; me: { buy: boolean; edit: boolean }; full: boolean };
export function Procurement({ requests, orders, returns, loose, today, me, full }: Data) {
  const [f, setF] = useUrlFilters({ tab: "", show: "", at: "" }), [q, setQ] = useState(""), [n, setN] = useState(50), at = f.at as ReqStatus | "";
  const count = (s: ReqStatus) => requests.filter((r) => r.status === s).length, late = orders.filter((o) => poState(o, today) === "late").length, back = returns.filter((r) => r.status !== "closed").length, find = q.trim().toLowerCase();
  const by = SHOW.find(([k]) => k === f.show) ?? SHOW[1], rows = requests.filter((r) => (at ? r.status === at : by[2](r)) && (!find || [r.no, r.title, r.items, r.projectName, r.projectCode, r.requestedBy, r.supplier].join(" ").toLowerCase().includes(find)));
  const figs: [string, number, IconName, string, { tab: string; show: string; at: string }][] = [...([["Getting quotations", "open", "list"], ["With Finance", "review", "costs"], ["With the Boss", "approval", "work"], ["Approved, to order", "approved", "check"]] as const).map(([l, s, i]): [string, number, IconName, string, { tab: string; show: string; at: string }] => [l, count(s), i, "", { tab: "", show: "", at: s }]),
    ["Late deliveries", late, "clock", late ? "hot" : "", { tab: "orders", show: "", at: "" }], ["Open returns", back, "alert", back ? "warn" : "", { tab: "returns", show: "", at: "" }]];
  return <><div className="kpis">{figs.map(([l, v, i, c, to]) => { const on = to.at ? !f.tab && at === to.at : f.tab === to.tab; return <button key={l} type="button" className={`kpi ${c}`} aria-pressed={on} onClick={() => setF(on ? { tab: "", show: "", at: "" } : to)}><Icon n={i} /><span><b>{v}</b>{l}</span></button>; })}</div>
    <div className="tabs" role="tablist" aria-label="Procurement views">{([["", "Requests", requests.filter((r) => r.waits).length], ["orders", "Orders", 0], ["returns", "Returns", back]] as const).map(([k, l, c]) => <button key={k} type="button" role="tab" aria-selected={f.tab === k} onClick={() => setF({ tab: k, show: "", at: "" })}>{l}{c > 0 && <span className="pill" style={{ marginLeft: ".5rem" }}>{c}</span>}</button>)}</div>
    {f.tab === "orders" ? <Card title="Orders"><OrderBoard orders={orders} today={today} />{full && <p className="cap" style={{ marginTop: "1rem" }}>Showing the first {orders.length} orders, open ones first. Every order is on its project page.</p>}</Card>
      : f.tab === "returns" ? <Card title="Goods returned to suppliers">{returns.length ? <ReturnList rows={returns} today={today} me={me} /> : <Empty icon="box" title="No returns"><p>Rejected or damaged goods on a delivery appear here by themselves.</p></Empty>}</Card>
      : <div className="stack"><Card title="Requests"><div className="stack"><div className="row wrap"><div className="seg scrollx" role="group" aria-label="Show">{SHOW.map(([k, l, is]) => <button key={k} type="button" aria-pressed={!at && by[0] === k} onClick={() => { setF({ tab: "", show: k, at: "" }); setN(50); }}>{l} <span className="num">{requests.filter(is).length}</span></button>)}</div>
        <input className="in" type="search" style={{ width: "min(100%, 18rem)", minHeight: "2.5rem" }} aria-label="Find a request" placeholder="Item, project or supplier" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {rows.length ? <><RequestTable rows={rows.slice(0, n)} today={today} />{rows.length > n && <button className="btn" onClick={() => setN(n + 50)}>Show 50 more of {rows.length}</button>}</> : <Empty icon="box" title={requests.length ? f.show === "mine" ? "Nothing waits for you" : "Nothing matches" : "No requests yet"}>{!requests.length && <p>Ask for materials or work here. Purchasing adds the quotations, Finance reviews, and the Boss approves before anything is ordered.</p>}</Empty>}</div></Card>
        {loose.length > 0 && <Card title="Not asked for yet"><p className="mute" style={{ marginBottom: ".5rem" }}>Open procurement items on the programme with no request and no order.</p><WorkTable rows={loose} today={today} /></Card>}</div>}</>;
}

export function ReturnList({ rows, today, me, showOrder = true }: { rows: ReturnRow[]; today: string; me: { buy: boolean; edit: boolean }; showOrder?: boolean }) {
  const [dlg, set] = useState<null | { r: ReturnRow; to: "returned" | "closed" | "reopen" }>(null), close = () => set(null);
  return <><ul className="list">{rows.map((r) => { const [label, tone] = returnState(r), go = (to: "returned" | "closed" | "reopen") => set({ r, to }); return <li key={r.id} className="li ret"><span className="txt"><b className="num">{qty(r.qty)} {r.unit}</b> {r.item}<br />{r.problem}<br /><span className="cap num">{showOrder && <><Link className="link" href={`/procurement/${r.orderId}`}>{r.orderNo}</Link>, {r.supplier}, {r.projectName}. </>}Received {day(r.on, false)}, reported by {r.by}{r.returnedOn && `. Sent back ${day(r.returnedOn, false)}${r.ref ? `, ref ${r.ref}` : ""}`}{r.closedBy && `. Closed by ${r.closedBy}${r.closeNote ? `: ${r.closeNote}` : ""}`}</span></span>
    <span className="row wrap" style={{ justifyContent: "flex-end" }}><Badge tone={tone}>{label}</Badge>{me.edit && r.status === "reported" && !r.arrived && <button className="btn sm" onClick={() => go("returned")}>Goods sent back</button>}{me.buy && r.status !== "closed" && <button className="btn sm" onClick={() => go("closed")}>Close</button>}{me.buy && r.status === "closed" && <button className="btn sm ghost" onClick={() => go("reopen")}>Reopen</button>}</span></li>; })}</ul>
    <Dialog open={!!dlg} onClose={close} title={dlg?.to === "returned" ? "Goods sent back" : dlg?.to === "closed" ? "Close this return" : "Reopen this return?"}>{dlg && <MoveReturn {...dlg} today={today} onDone={close} />}</Dialog></>;
}
function MoveReturn({ r, to, today, onDone }: { r: ReturnRow; to: "returned" | "closed" | "reopen"; today: string; onDone: () => void }) {
  const [s, act, busy] = useAction(moveReturn.bind(null, r.id, to), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p>{qty(r.qty)} {r.unit} of {r.item}, {r.supplier}.</p>
    {to === "returned" && <><Field label="Date sent back" name="on" type="date" max={today} defaultValue={today} error={e.on} /><Field label="Return note number" name="ref" maxLength={80} hint="Optional" /></>}
    {to === "closed" && <><Field label="How it ended" name="outcome" as="select" defaultValue={r.arrived ? "replaced" : ""} error={e.outcome} hint="For a credit, also reduce the order with Adjust price."><option value="">Choose</option><option value="replaced">Replacement received</option><option value="credited">Supplier gave a credit</option></Field><Field label="Note" name="note" maxLength={300} hint="Optional" /></>}
    {to === "reopen" && <p className="mute">It goes back to Defect reported.</p>}<Buttons onDone={onDone}>{to === "returned" ? "Mark as sent back" : to === "closed" ? "Close return" : "Reopen"}</Buttons></ActionForm>;
}
