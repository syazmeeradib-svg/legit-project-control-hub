"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/** Filters that live in the address, so Back, reload and a shared link keep them. A value equal to its default stays out of the address. */
export function useUrlFilters<T extends Record<string, string>>(none: T): [T, (next: T) => void] {
  const params = useSearchParams(), now = params.toString(), seen = useRef(now), mine = useRef(new Set<string>());
  const read = () => Object.fromEntries(Object.entries(none).map(([k, v]) => [k, params.get(k) ?? v])) as T;
  const [f, setF] = useState<T>(read);
  // The address changed by a link, not by us: follow it.
  useEffect(() => { if (now === seen.current) return; seen.current = now; if (!mine.current.delete(now)) setF(read()); }, [now]);
  return [f, (next) => {
    setF(next);
    const q = new URLSearchParams(location.search), old = q.toString();
    for (const k in none) if (next[k] === none[k]) q.delete(k); else q.set(k, next[k]);
    const s = q.toString(); if (s === old) return;
    try { history.replaceState(null, "", `${location.pathname}${s ? `?${s}` : ""}${location.hash}`); mine.current.add(s); } catch { /* Safari limits how often the address may change; the filter still works */ }
  }];
}
export const Pick = ({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) =>
  <select className={`pick${value ? " on" : ""}`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{label}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
/** Distinct [value, label] pairs, for a filter that offers only what is on the page. */
export const distinct = <R,>(rows: R[], pair: (r: R) => [string | null, string | null]) => [...new Map(rows.map(pair).filter((p): p is [string, string] => !!p[0]))].sort((a, b) => a[1].localeCompare(b[1]));
