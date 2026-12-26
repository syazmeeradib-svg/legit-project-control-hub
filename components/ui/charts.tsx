import type { CSSProperties, ReactNode } from "react";
/** Parts of a whole, up to four. The legend beside it repeats every value in words, so colour is never the only sign. */
export function Donut({ parts, centre, label, children }: { parts: { label: string; n: number; color: string }[]; centre: ReactNode; label: string; children?: ReactNode }) {
  const total = parts.reduce((a, p) => a + p.n, 0), R = 15.9155; let at = 0;
  return <div className="donut"><div className="ring"><svg viewBox="0 0 42 42" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${p.n}`).join(", ")}`}><circle cx="21" cy="21" r={R} fill="none" stroke="var(--bg-2)" strokeWidth="5" />
    {total > 0 && parts.filter((p) => p.n > 0).map((p) => { const w = (p.n / total) * 100, el = <circle key={p.label} cx="21" cy="21" r={R} fill="none" stroke={p.color} strokeWidth="5" strokeDasharray={`${Math.max(w - (w < 100 ? .9 : 0), .5)} ${100 - Math.max(w - (w < 100 ? .9 : 0), .5)}`} strokeDashoffset={-at} />; at += w; return el; })}</svg><div>{centre}</div></div>
    <ul className="legend">{parts.map((p) => <li key={p.label}><i style={{ "--c": p.color } as CSSProperties} />{p.label}<b>{p.n}</b></li>)}{children}</ul></div>;
}
/** A plain bar for a share of 100. Green only when it is finished. */
export const Meter = ({ value, color }: { value: number; color?: string }) => <span className="meter" aria-hidden="true"><i style={{ "--v": Math.min(100, value), ...(color || value >= 100 ? { "--c": color ?? "var(--done)" } : {}) } as CSSProperties} /></span>;
