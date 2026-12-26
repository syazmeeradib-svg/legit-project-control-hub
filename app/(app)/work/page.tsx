import Link from "next/link";
import { WorkTable } from "@/components/work-table";
import { Card, PageHead } from "@/components/ui";
import { WORK_CATEGORIES, type WorkCategory } from "@/lib/domain";
import { getToday, getWork } from "@/lib/queries";
export const metadata = { title: "Work items" };
export default async function Work({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams, cat = type && Object.hasOwn(WORK_CATEGORIES, type) ? (type as WorkCategory) : undefined, [rows, today] = await Promise.all([getWork(cat), getToday()]);
  return <><PageHead title="Work items" icon="projects"><nav className="seg" aria-label="Section"><Link href="/projects">Projects</Link><Link href="/work" aria-current="page">Work items</Link></nav></PageHead>
    <nav className="row wrap filters" aria-label="Type" style={{ marginBottom: "1rem" }}>{[["", "All open"], ...Object.entries(WORK_CATEGORIES)].map(([k, l]) => <Link key={k} href={k ? `/work?type=${k}` : "/work"} className={`btn sm${(cat ?? "") === k ? " pri" : ""}`} aria-current={(cat ?? "") === k ? "true" : undefined}>{l}</Link>)}</nav>
    <Card><WorkTable rows={rows} today={today} /></Card></>;
}
