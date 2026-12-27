"use client";
import Link from "next/link";
import { useState } from "react";
import { day, rm, sen, type PaymentRow } from "@/lib/domain";
import { PayForm } from "./payments-card";
import { useQuickAdd } from "./quick-add";
import { Due, Empty } from "./ui";
import { Dialog } from "./ui/client";
import { distinct, Pick, useUrlFilters } from "./ui/filters";
const NONE = { project: "", late: "" };
/** Payment stages the client still owes, oldest first, with the receipt recorded in place. */
export function PaymentsTable({ rows, today }: { rows: PaymentRow[]; today: string }) {
  const [f, setF] = useUrlFilters(NONE), [pay, setPay] = useState<PaymentRow | null>(null), canEdit = !!useQuickAdd();
  const isLate = (r: PaymentRow) => !!r.due && r.due < today, owed = (list: PaymentRow[]) => sen(list.reduce((a, r) => a + r.amount - r.received, 0)), late = rows.filter(isLate);
  const shown = rows.filter((r) => (!f.project || r.projectCode === f.project) && (!f.late || isLate(r)));
  if (!rows.length) return <Empty title="No outstanding payment stages" />;
  return <>
    <dl className="facts" style={{ marginBottom: "1rem" }}><div><dt>Outstanding</dt><dd className="num">{rm(owed(rows))}</dd></div><div><dt>Overdue</dt><dd className="num" style={late.length ? { color: "var(--critical)" } : undefined}>{rm(owed(late))}{late.length > 0 && ` in ${late.length} stage${late.length > 1 ? "s" : ""}`}</dd></div></dl>
    <div className="row wrap filters tools"><Pick label="Any project" value={f.project} options={distinct(rows, (r) => [r.projectCode, r.projectName])} onChange={(project) => setF({ ...f, project })} />
      <button type="button" className={`btn sm${f.late ? " pri" : ""}`} aria-pressed={!!f.late} onClick={() => setF({ ...f, late: f.late ? "" : "1" })}>Overdue {late.length}</button><span className="cap" role="status">{shown.length} of {rows.length}</span></div>
    {shown.length === 0 ? <Empty title="Nothing matches these filters"><button type="button" className="btn" onClick={() => setF(NONE)}>Clear filters</button></Empty> :
    <table className="table"><thead><tr><th>Stage</th><th>Project</th><th>Due</th><th className="r">Amount</th><th className="r">Received</th><th className="r">Outstanding</th>{canEdit && <th><span className="sr">Record</span></th>}</tr></thead><tbody>{shown.map((r) => <tr key={r.id}><td><Link className="t" href={`/projects/${r.projectCode}#payments`}>{r.title}</Link>{r.invoice && <div className="cap num"><Link className="link" href={`/invoices/${r.invoiceId}`}>{r.invoice}</Link></div>}</td><td>{r.projectName}<div className="cap num">{r.projectCode}</div></td><td>{day(r.due, false)}<div className="cap"><Due due={r.due} today={today} /></div></td><td className="r" data-l="Amount:">{rm(r.amount)}</td><td className="r" data-l="Received:">{rm(r.received)}</td><td className="r" data-l="Outstanding:"><b>{rm(sen(r.amount - r.received))}</b></td>
      {canEdit && <td className="r"><button type="button" className="btn sm" aria-label={`Record payment for ${r.title}, ${r.projectName}`} onClick={() => setPay(r)}>Record</button></td>}</tr>)}</tbody></table>}
    <Dialog open={!!pay} onClose={() => setPay(null)} title="Record client payment">{pay && <><p className="mute">{pay.projectName}</p><PayForm code={pay.projectCode} m={pay} today={today} onDone={() => setPay(null)} /></>}</Dialog></>;
}
