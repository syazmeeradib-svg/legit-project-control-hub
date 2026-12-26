"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
/** Stays under the header on a long page: which record this is, and one tap to each part. A link to another page works too. */
export function SectionBar({ title, links }: { title: string; links: [href: string, label: string][] }) {
  const [on, setOn] = useState(""), ids = links.filter(([h]) => h.startsWith("#")).map(([h]) => h.slice(1)).join();
  useEffect(() => {
    const parts = ids.split(",").map((id) => document.getElementById(id)).filter((e) => !!e);
    const look = () => { const line = innerHeight * .35, end = scrollY + innerHeight >= document.documentElement.scrollHeight - 4; setOn((end ? parts.at(-1) : parts.filter((e) => e.getBoundingClientRect().top <= line).at(-1))?.id ?? ""); };
    look(); addEventListener("scroll", look, { passive: true }); return () => removeEventListener("scroll", look);
  }, [ids]);
  return <nav className="secbar" aria-label="On this page"><b className="clip">{title}</b><div>{links.map(([h, l]) => h.startsWith("#") ? <a key={h} href={h} aria-current={on === h.slice(1) ? "true" : undefined}>{l}</a> : <Link key={h} href={h}>{l}</Link>)}</div></nav>;
}
