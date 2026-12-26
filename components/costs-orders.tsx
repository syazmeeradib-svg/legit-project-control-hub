"use client";
import Link from "next/link";
import { useState } from "react";
import { day, PO_KINDS, PO_STATES, poState, qty, rm, type PoState, type PurchaseRow } from "@/lib/domain";
import { Badge, Due, Empty } from "./ui";

/** "3 of 5 items in" for goods; nothing for work and things already bought. */
const arrived = (o: PurchaseRow) => o.kind === "supply" && o.items.length ? `${o.items.filter((i) => i.accepted >= i.qty).length} of ${o.items.length} item${o.items.length > 1 ? "s" : ""} in full` : PO_KINDS[o.kind];

/** Shows no price unless the server sent one. */
export function OrderTable({ orders, today, showProject = true }: { orders: PurchaseRow[]; today: string; showProject?: boolean }) {
  const money = orders.some((o) => o.total !== null);
  return <table className="table"><thead><tr><th>Order</th>{showProject && <th>Project</th>}<th>Expected</th>{money && <th className="r">Total</th>}<th>Status</th></tr></thead><tbody>{orders.map((o) => { const st = poState(o, today), [label, tone] = PO_STATES[st], clash = o.status === "issued" && st !== "delivered" && o.expected && o.milestoneDue && o.expected > o.milestoneDue; return <tr key={o.id}>
    <td><Link className="t" href={`/procurement/${o.id}`}>{o.supplier}</Link><div className="cap num">{o.no ?? "Not issued"}. {arrived(o)}</div>{o.items.length > 0 && <div className="cap clip2">{o.items.map((i) => i.description).join(", ")}</div>}</td>
    {showProject && <td>{o.projectName}<div className="cap num">{o.projectCode}</div></td>}
    <td data-l="Expected:">{o.kind === "direct" ? <span className="mute">Already bought</span> : <><span className="num">{day(o.expected, false)}</span>{(st === "waiting" || st === "late" || st === "part") && <div className="cap"><Due due={o.expected} today={today} /></div>}{clash && <div className="cap" style={{ color: "var(--pending)", fontWeight: 600 }}>After {o.milestone}, due {day(o.milestoneDue, false)}</div>}</>}</td>
    {money && <td className="r" data-l="Total:">{o.total === null ? "" : rm(o.total)}</td>}<td><Badge tone={tone}>{label}</Badge></td></tr>; })}</tbody></table>;
}

const GROUPS: [key: string, label: string, states: PoState[] | null][] = [["open", "Open", ["draft", "waiting", "late", "part", "delivered", "ongoing"]], ["late", "Late", ["late"]], ["coming", "Coming", ["waiting", "part"]], ["draft", "Draft", ["draft"]], ["all", "All", null]];
export function OrderBoard({ orders, today }: { orders: PurchaseRow[]; today: string }) {
  const [on, set] = useState("open"), [q, setQ] = useState(""), [n, setN] = useState(50);
  const pick = (states: PoState[] | null) => orders.filter((o) => !states || states.includes(poState(o, today)));
  const find = q.trim().toLowerCase(), list = pick(GROUPS.find((g) => g[0] === on)![2]).filter((o) => !find || [o.no, o.supplier, o.projectName, o.projectCode, ...o.items.map((i) => i.description)].join(" ").toLowerCase().includes(find));
  return <div className="stack"><div className="row wrap"><div className="seg scrollx" role="group" aria-label="Show">{GROUPS.filter((g) => g[0] !== "draft" || orders.some((o) => o.status === "draft")).map(([k, l, st]) => <button key={k} type="button" aria-pressed={on === k} onClick={() => { set(k); setN(50); }}>{l} <span className="num">{pick(st).length}</span></button>)}</div>
    <input className="in" type="search" style={{ width: "min(100%, 18rem)", minHeight: "2.5rem" }} aria-label="Find an order" placeholder="Supplier, item or project" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {list.length ? <><OrderTable orders={list.slice(0, n)} today={today} />{list.length > n && <button className="btn" onClick={() => setN(n + 50)}>Show 50 more of {list.length}</button>}</> : <Empty icon="box" title={orders.length ? "Nothing matches" : "No orders yet"}>{!orders.length && <p>An order starts from an approved request. It then counts against the project budget.</p>}</Empty>}</div>;
}
export const itemLine = (i: { qty: number; unit: string }) => `${qty(i.qty)} ${i.unit}`;
