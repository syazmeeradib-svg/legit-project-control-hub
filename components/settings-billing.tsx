"use client";
import { saveBilling } from "@/lib/finance-actions";
import type { Billing } from "@/lib/finance";
import { PlanRows, TermsFields } from "./invoices";
import { Card } from "./ui";
import { ActionForm, Field, FormNote, Submit, useAction } from "./ui/client";

/** What new projects, quotations and invoices start with. Each project can still differ. */
export function BillingSettings({ b, demo, canBill }: { b: Billing & { version: string }; demo: boolean; canBill: boolean }) {
  const [s, act, busy] = useAction(saveBilling), e = s?.fields ?? {}, off = demo || !canBill;
  return <ActionForm key={b.version} action={act} pending={busy} version={b.version} className="stack"><FormNote s={s} />{s?.ok && <p className="note t-done" role="status">{s.ok}</p>}
    <p className={`note ${off ? "t-idle" : "t-progress"}`}>{demo ? "These are company settings, so they change in live data only. In the demo, open a project and use Invoice terms to try SST and retention." : canBill ? "New projects start with these. A project that already has an invoice or an accepted quotation keeps its own terms." : "Finance and management can change these."}</p>
    <fieldset disabled={off} className="bare"><div className="cols2"><div className="stack"><Card title="SST and retention"><div className="form"><TermsFields t={b} e={e} /><Field label="SST registration number" name="sstNo" full maxLength={40} defaultValue={b.sstNo ?? ""} hint="Printed on invoices that carry SST" error={e.sstNo} /></div></Card>
      <Card title="Payment plan for new projects"><PlanRows start={b.plan.map((p) => ({ title: p.title, pct: String(p.pct) }))} e={e} /></Card></div>
      <div><Card title="Invoices and bills"><div className="form"><Field label="Client pays within (days)" name="days" inputMode="numeric" defaultValue={b.days} error={e.days} /><Field label="Retention on subcontractors (%)" name="supplierRetention" inputMode="decimal" defaultValue={b.supplierRetention} hint="Suggested on each bill" error={e.supplierRetention} /><Field label="Bank details" name="bank" as="textarea" rows={3} full maxLength={300} defaultValue={b.bank ?? ""} hint="Printed on every invoice: bank, account name, account number" error={e.bank} /></div></Card></div></div>
    {!off && <div className="row" style={{ justifyContent: "flex-end", marginTop: "1rem" }}><Submit>Save settings</Submit></div>}</fieldset></ActionForm>;
}
