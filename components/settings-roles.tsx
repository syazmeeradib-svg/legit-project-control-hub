"use client";
import { useState, useTransition } from "react";
import { removeRole, saveRole } from "@/lib/role-actions";
import type { Permission, Role } from "@/lib/role-queries";
import { Badge, Card } from "./ui";
import { ActionForm, Confirm, Dialog, Field, FormNote, safely, useAction, useReport } from "./ui/client";
import { Buttons } from "./work-form";

const FIXED_ROLES: Record<string, string> = { management: "The Boss always keeps full access, so nobody can lock the company out. You can change the name.", viewer: "This role only looks. You can change the name." };
const areas = (ps: Permission[]) => [...new Set(ps.map((p) => p.area))].map((a) => [a, ps.filter((p) => p.area === a)] as const);

function RoleForm({ role, roles, permissions, onDone }: { role: Role | null; roles: Role[]; permissions: Permission[]; onDone: () => void }) {
  const [s, act, busy] = useAction(saveRole.bind(null, role?.code ?? null), onDone), base = role ?? roles.find((r) => r.code === "designer"), [may, setMay] = useState(() => new Set(base?.may ?? []));
  const note = role ? FIXED_ROLES[role.code] : undefined;
  // What a permission needs is ticked with it. Taking that away also takes whatever depended on it.
  const flip = (code: string, on: boolean) => { const next = new Set(may); for (let c: string | null = code; on && c; c = permissions.find((p) => p.code === c)?.needs ?? null) next.add(c); const drop = (c: string) => { next.delete(c); permissions.filter((p) => p.needs === c && next.has(p.code)).forEach((p) => drop(p.code)); }; if (!on) drop(code); setMay(next); };
  return <ActionForm action={act} pending={busy} className="form" version={role?.version}><FormNote s={s} />
    <Field label="Role name" name="name" defaultValue={role?.name ?? ""} maxLength={40} hint={role ? undefined : "For example Site supervisor or QS"} error={s?.fields?.name} full={!!role} />
    {!role && <Field label="Start from" name="from" as="select" defaultValue={base?.code} hint="Copies what that role may do" onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMay(new Set(roles.find((r) => r.code === e.target.value)?.may.filter((c) => !permissions.find((p) => p.code === c)?.fixed)))}>{roles.filter((r) => !FIXED_ROLES[r.code]).map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Field>}
    {note ? <p className="note t-idle full">{note}</p> : areas(permissions.filter((p) => !p.fixed)).map(([area, ps]) => <fieldset key={area} className="may full"><legend>{area}</legend>{ps.map((p) => { const no = role?.code === "admin" && p.notAdmin; return <label key={p.code} className="check"><input type="checkbox" name="may" value={p.code} checked={may.has(p.code)} disabled={no} onChange={(e) => flip(p.code, e.target.checked)} /><span>{p.label}{(no || p.note) && <span className="cap"> {no ? "Not for Admin, who hands out the accounts" : p.note}</span>}</span></label>; })}</fieldset>)}
    <Buttons onDone={onDone}>{role ? "Save role" : "Add role"}</Buttons></ActionForm>;
}

export function Roles({ roles, permissions, canSet, demo }: { roles: Role[]; permissions: Permission[]; canSet: boolean; demo: boolean }) {
  const [edit, setEdit] = useState<Role | "new" | null>(null), [ask, setAsk] = useState<Role | null>(null), [busy, go] = useTransition(), report = useReport(), open = canSet && !demo;
  const does = (r: Role) => permissions.filter((p) => !p.fixed && r.may.includes(p.code)).map((p) => p.label);
  return <div className="cols2 even"><Card title="Roles" action={open && <button type="button" className="btn sm pri" onClick={() => setEdit("new")}>Add role</button>}>
    <p className="mute" style={{ marginBottom: "1rem" }}>{demo ? "Live and demo people share these roles, so they can only be changed with live data open." : open ? "A change works at once for everyone in that role." : "Only the Boss can change these."}</p>
    <ul className="list">{roles.map((r) => <li key={r.code} className="li" style={{ alignItems: "flex-start" }}><span className="txt"><b>{r.name}</b> <span className="cap">{r.people.length === 0 ? "No people yet" : r.people.length <= 3 ? r.people.join(", ") : `${r.people.length} people`}</span><br /><span className="cap">{r.code === "management" ? "Everything, and final approval" : does(r).join(". ") || "Looks only"}</span></span>
      {open && <span className="row wrap" style={{ justifyContent: "flex-end" }}><button type="button" className="btn sm" disabled={busy} aria-label={`Edit ${r.name}`} onClick={() => setEdit(r)}>Edit</button>{r.added && r.people.length === 0 && <button type="button" className="btn sm ghost" disabled={busy} aria-label={`Remove ${r.name}`} onClick={() => setAsk(r)}>Remove</button>}</span>}</li>)}</ul></Card>
    <Card title="Who can do what"><p className="mute" style={{ marginBottom: "1rem" }}>Counts the team department too: Accounts and Admin &amp; Purchasing bring some money rights with them.</p>
      {areas(permissions).map(([area, ps]) => <section key={area} className="who"><h3>{area}</h3><dl>{ps.map((p) => <div key={p.code}><dt>{p.label}</dt><dd>{p.people.length ? p.people.length > 6 ? `${p.people.length} people` : p.people.join(", ") : <Badge tone="pending">Nobody yet</Badge>}</dd></div>)}</dl></section>)}</Card>
    <Dialog open={!!edit} onClose={() => setEdit(null)} title={edit === "new" ? "Add a role" : `Edit ${edit?.name ?? ""}`}>{edit && <RoleForm key={edit === "new" ? "new" : edit.code} role={edit === "new" ? null : edit} roles={roles} permissions={permissions} onDone={() => setEdit(null)} />}</Dialog>
    <Confirm open={!!ask} title={`Remove the role ${ask?.name}?`} body="Nobody has it now. You can add it again later." action="Remove role" onClose={() => setAsk(null)} onYes={() => ask && go(async () => report(await safely(() => removeRole(ask.code)), "Role removed."))} /></div>;
}
