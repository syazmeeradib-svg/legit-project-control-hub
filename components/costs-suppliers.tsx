"use client";
import { useState } from "react";
import { saveSupplier } from "@/lib/cost-actions";
import { SUPPLIER_KINDS, type Supplier } from "@/lib/domain";
import { Workspace } from "./costs-budget";
import { Badge, Card, Empty, Icon } from "./ui";
import { ActionForm, Dialog, Field, FormNote, useAction } from "./ui/client";
import { Buttons, options } from "./work-form";

export function SupplierList({ rows, canBuy, workspace }: { rows: Supplier[]; canBuy: boolean; workspace: string }) {
  const [dlg, setDlg] = useState<null | "add" | Supplier>(null), close = () => setDlg(null), s = dlg && dlg !== "add" ? dlg : null;
  return <Card title="Suppliers and subcontractors" action={canBuy && <button className="btn sm gold" onClick={() => setDlg("add")}><Icon n="plus" s={16} />Add supplier</button>}>
    {rows.length ? <table className="table"><thead><tr><th>Company</th><th>Contact</th><th>Terms</th><th className="r">Orders</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td><b>{r.name}</b><div className="cap">{SUPPLIER_KINDS[r.kind]}</div>{!r.active && <Badge tone="idle">Not in use</Badge>}</td>
      <td>{r.contact}{r.phone && <div className="cap num"><a className="link" href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>{r.phone}</a></div>}{!r.contact && !r.phone && <span className="mute">Not set</span>}</td><td data-l="Terms:">{r.terms ?? <span className="mute">Not set</span>}</td><td className="r" data-l="Orders:">{r.orders}</td><td>{canBuy && <button className="btn sm ghost" aria-label={`Edit ${r.name}`} onClick={() => setDlg(r)}>Edit</button>}</td></tr>)}</tbody></table> : <Empty icon="box" title="No suppliers yet"><p>Add them here, or while you write an order.</p></Empty>}
    <Dialog open={!!dlg} onClose={close} title={s ? "Edit supplier" : "Add supplier"}>{dlg && <SupplierForm key={s?.id ?? "add"} s={s ?? undefined} workspace={workspace} onDone={close} />}</Dialog></Card>;
}
function SupplierForm({ s: x, workspace, onDone }: { s?: Supplier; workspace: string; onDone: () => void }) {
  const [s, act, busy] = useAction(saveSupplier.bind(null, x?.id ?? null), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="form" version={x?.version}><FormNote s={s} /><Workspace name={workspace} />
    <Field label="Company name" name="name" maxLength={160} defaultValue={x?.name} error={e.name} /><Field label="Type" name="kind" as="select" defaultValue={x?.kind ?? "supplier"}>{options(SUPPLIER_KINDS)}</Field>
    <Field label="Contact person" name="contact" maxLength={120} defaultValue={x?.contact ?? ""} /><Field label="Phone" name="phone" type="tel" maxLength={40} defaultValue={x?.phone ?? ""} /><Field label="Email" name="email" type="email" maxLength={160} defaultValue={x?.email ?? ""} error={e.email} /><Field label="Payment terms" name="terms" maxLength={200} hint="For example 30 days" defaultValue={x?.terms ?? ""} />
    {x && <label className="check full"><input type="checkbox" name="inactive" defaultChecked={!x.active} /><span><b>Not in use</b><br /><span className="cap">Hidden from new orders. Old orders stay.</span></span></label>}
    <Buttons onDone={onDone}>{x ? "Save changes" : "Add supplier"}</Buttons></ActionForm>;
}
