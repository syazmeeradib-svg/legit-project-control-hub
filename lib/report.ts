// What the printed reports say, worked out in one place. No database here, so the rules can be tested on their own.
import { CAUSES, day, daysBetween, health, type Cause, type ProjectRow } from "./domain.ts";

/** The last twelve months, newest first, as "2026-12". */
export const months = (today: string, n = 12) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7));
export const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
/** First and last day. The month we are in stops today, because the rest has not happened. */
export function span(month: string, today: string): [from: string, to: string] {
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return [`${month}-01`, end > today && month === today.slice(0, 7) ? today : end];
}
export const plusDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

/** The sentence a chairman reads first. */
export function headline(rows: ProjectRow[]) {
  const on = rows.filter((p) => p.status === "active"), n = (k: string) => on.filter((p) => health(p).key === k).length, late = n("delayed"), risk = n("at_risk"), held = rows.filter((p) => p.status === "on_hold").length;
  if (!on.length) return "No project is running.";
  const parts = [late && `${late} ${late === 1 ? "is" : "are"} delayed`, risk && `${risk} ${risk === 1 ? "is" : "are"} at risk`].filter(Boolean).join(" and ");
  return `${on.length} project${on.length > 1 ? "s are" : " is"} running. ${parts ? `${parts[0].toUpperCase()}${parts.slice(1)}.` : on.length > 1 ? "All are on track." : "It is on track."}${held ? ` ${held} on hold.` : ""}`;
}
/** Overall progress against the plan, in words. The client reads both figures too, only plainer. */
export const pace = (p: Pick<ProjectRow, "progress" | "planned">, plain = false) => p.progress === null ? "Not measured yet" : p.planned === null ? `${p.progress}% done` : plain || p.progress >= p.planned ? `${p.progress}% done, ${p.planned}% planned by today` : `${p.progress}% done, ${p.planned - p.progress} points behind the plan of ${p.planned}%`;

export type Moved = { project: string; code: string; title: string; from: string | null; to: string; cause: Cause; note: string | null };
/** Days lost per cause. A date that was set for the first time, or moved earlier, lost nothing. */
export function lostDays(rows: Moved[]) {
  const by = new Map<Cause, { days: number; n: number }>();
  for (const r of rows) { const d = r.from ? Math.max(0, daysBetween(r.from, r.to)) : 0; if (!d) continue; const x = by.get(r.cause) ?? { days: 0, n: 0 }; by.set(r.cause, { days: x.days + d, n: x.n + 1 }); }
  return [...by].map(([cause, x]) => ({ cause: CAUSES[cause], ...x })).sort((a, b) => b.days - a.days);
}
export const moveText = (m: Pick<Moved, "from" | "to">) => (m.from ? `${day(m.from, false)} to ${day(m.to, false)}` : `set to ${day(m.to, false)}`);
