"use client";
import { useEffect, useRef, useState } from "react";
import { rm, rmShort, sen } from "@/lib/domain";
import { running, type CashMonth } from "@/lib/finance";
import { Empty } from "./ui";

const H = 250, L = 56, R = 78, T = 14, B = 30, NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], label = (m: string) => `${NAMES[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`;
/** Round steps for the money axis: 1, 2 or 5 times a power of ten. */
const ticks = (max: number) => { const raw = max / 4 || 1, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw)!; return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step); };
/** Client money received against supplier money paid, both added up over time. The gap is what the company is carrying, or holding. */
export function CashChart({ rows }: { rows: CashMonth[] }) {
  const [hot, setHot] = useState<number | null>(null), [W, setW] = useState(720), box = useRef<HTMLDivElement>(null), d = running(rows), last = d.at(-1);
  // Drawn at the size it has on screen, so the text stays readable on a phone.
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setW(Math.max(260, el.clientWidth))); o.observe(el); return () => o.disconnect(); }, []);
  if (!last) return <Empty icon="payment" title="No money has moved yet"><p>Client receipts and supplier payments show here, month by month.</p></Empty>;
  const gap = sen(last.in - last.out), ys = ticks(Math.max(...d.map((x) => Math.max(x.in, x.out)))), top = ys.at(-1)!, x = (i: number) => L + (d.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (d.length - 1)), y = (v: number) => T + (1 - v / top) * (H - T - B), path = (k: "in" | "out") => d.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join(""), every = Math.ceil(d.length / Math.max(2, Math.floor((W - L - R) / 62))), at = hot === null ? null : d[hot];
  // Labels at the ends of the lines move apart when the two amounts are close.
  const a = y(last.in), b = y(last.out), near = Math.abs(a - b) < 30, shift = near ? (30 - Math.abs(a - b)) / 2 * (a <= b ? 1 : -1) : 0, clamp = (v: number) => Math.min(H - B - 14, Math.max(T + 4, v)), series = [["in", "Received", clamp(a - shift)], ["out", "Paid out", clamp(b + shift)]] as const;
  const pick = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W; setHot(d.length === 1 ? 0 : Math.max(0, Math.min(d.length - 1, Math.round(((px - L) / (W - L - R)) * (d.length - 1))))); };
  return <div className="cash"><p>{gap >= 0 ? <>The client has paid <b className="num">{rm(gap)}</b> more than has gone out to suppliers.</> : <><b className="num" style={{ color: "var(--critical)" }}>{rm(-gap)}</b> more has gone out to suppliers than the client has paid.</>} <span className="mute">Own staff and overheads are not counted.</span></p>
    <div className="plot" ref={box}><svg viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label={`Received ${rm(last.in)} and paid out ${rm(last.out)} up to ${label(last.month)}. The table below has every month.`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHot(null)}>
      {ys.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v ? "grid" : "base"} /><text x={L - 10} y={y(v) + 4} textAnchor="end">{v ? rmShort(v) : "0"}</text></g>)}
      {d.map((p, i) => (i % every === 0 ? <text key={p.month} x={x(i)} y={H - 8} textAnchor="middle">{label(p.month)}</text> : null))}{hot !== null && <line x1={x(hot)} x2={x(hot)} y1={T} y2={H - B} className="cross" />}
      {series.map(([k, name, ly]) => <g key={k} className={k}><path d={path(k)} />{hot !== null && <circle cx={x(hot)} cy={y(d[hot][k])} r="5" />}<circle cx={x(d.length - 1)} cy={y(last[k])} r="4.5" /><text x={x(d.length - 1) + 12} y={ly} className="name">{name}</text><text x={x(d.length - 1) + 12} y={ly + 15}>{rmShort(last[k])}</text></g>)}</svg>
      {at && <div className="tip" style={{ left: `${(x(hot!) / W) * 100}%` }} data-side={hot! > d.length / 2 ? "left" : "right"}><b>{label(at.month)}</b><span><i className="in" />Received <b className="num">{rm(at.in)}</b></span><span><i className="out" />Paid out <b className="num">{rm(at.out)}</b></span></div>}</div>
    <details><summary>Month by month</summary><table className="table"><thead><tr><th>Up to the end of</th><th className="r">Received</th><th className="r">Paid out</th><th className="r">Difference</th></tr></thead><tbody>{d.map((p) => <tr key={p.month}><td>{label(p.month)}</td><td className="r" data-l="Received:">{rm(p.in)}</td><td className="r" data-l="Paid out:">{rm(p.out)}</td><td className="r" data-l="Difference:">{p.in < p.out ? "−" : ""}{rm(Math.abs(sen(p.in - p.out)))}</td></tr>)}</tbody></table></details></div>;
}
