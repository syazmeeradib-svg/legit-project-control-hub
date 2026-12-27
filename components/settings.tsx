"use client";
import { useState, useTransition } from "react";
import { addPerson, resetPassword, saveCompany, saveProfile, setPersonActive, updatePassword, updatePerson, type FormState } from "@/lib/actions";
import type { Company } from "@/lib/domain";
import { Badge, Icon } from "./ui";
import { ActionForm, Confirm, Dialog, Field, FormNote, Submit, safely, useAction, useReport } from "./ui/client";
import { savePhoto } from "@/lib/role-actions";
import { squarePhoto } from "./ui/files";
import { LOOKS, Person as Face } from "./ui/person";

export function PasswordForm() {
  const [s, act, busy] = useAction(updatePassword), e = s?.fields ?? {};
  return <ActionForm key={s?.ok} action={act} pending={busy} className="stack">{s?.ok && <p className="note t-done" role="status">{s.ok}</p>}{s?.error && <p className="note t-critical" role="alert">{s.error}</p>}
    <Field label="Current password" name="current" type="password" autoComplete="current-password" error={e.current} /><Field label="New password" name="next" type="password" autoComplete="new-password" hint="At least 10 characters" error={e.next} /><Field label="Repeat new password" name="confirm" type="password" autoComplete="new-password" error={e.confirm} /><div><Submit>Change password</Submit></div></ActionForm>;
}
export function ProfileForm({ me }: { me: { name: string; phone: string | null; pic: string | null } }) {
  const [s, act, busy] = useAction(saveProfile), e = s?.fields ?? {}, [pic, setPic] = useState(me.pic ?? ""), [sending, send] = useTransition(), report = useReport(), own = me.pic?.startsWith("photo:") ? me.pic : null;
  const add = (f: File | undefined) => f && send(async () => { const b = await squarePhoto(f); if (!b) return report({ error: "This file could not be read as a photo. Take it again, or save it as JPG." }); const d = new FormData(); d.set("photo", b, "me.jpg"); const r = await safely(() => savePhoto(d)); if (r && "pic" in r && typeof r.pic === "string") setPic(r.pic); report(r, "Photo saved."); });
  return <ActionForm action={act} pending={busy} className="form"><FormNote s={s} />{s?.ok && <p className="note t-done full" role="status">{s.ok}</p>}
    <Field label="Display name" name="name" defaultValue={me.name} maxLength={120} error={e.name} /><Field label="Phone" name="phone" type="tel" defaultValue={me.phone ?? ""} hint="Optional" error={e.phone} />
    <fieldset className="pics full"><legend>Profile picture</legend>{["", ...(own ? [own] : []), ...Object.keys(LOOKS)].map((k) => <label key={k}><input type="radio" name="pic" value={k} checked={pic === k} onChange={() => setPic(k)} className="sr" aria-label={k === own ? "My photo" : k ? `Block person ${Number(k.slice(1))}` : "My initials"} /><Face name={me.name} pic={k || null} size={52} /></label>)}</fieldset>
    <div className="full"><label className="btn sm" style={sending ? { opacity: .6, pointerEvents: "none" } : undefined}><Icon n="camera" s={16} />{sending ? "Saving photo" : own ? "Change my photo" : "Use my own photo"}<input type="file" accept="image/*" className="sr" disabled={sending} onChange={(x) => { const f = x.target.files?.[0]; x.target.value = ""; add(f); }} /></label></div>
    <div className="full"><Submit>Save profile</Submit></div></ActionForm>;
}
export function CompanyForm({ c }: { c: Company }) {
  const [s, act, busy] = useAction(saveCompany), e = s?.fields ?? {}, year = new Date().getFullYear(), [prefix, setPrefix] = useState(c.prefix);
  return <ActionForm key={c.version} action={act} pending={busy} className="form" version={c.version}><FormNote s={s} />{s?.ok && <p className="note t-done full" role="status">{s.ok}</p>}
    <Field label="Company name" name="name" defaultValue={c.name} hint="Shown in the menu, on the sign-in page and on purchase orders" error={e.name} /><Field label="System name" name="product" defaultValue={c.product} error={e.product} />
    <Field label="Registered name" name="legalName" defaultValue={c.legalName ?? ""} error={e.legalName} /><Field label="Registration number" name="registrationNo" defaultValue={c.registrationNo ?? ""} hint="SSM number" error={e.registrationNo} />
    <Field label="Office phone" name="phone" type="tel" defaultValue={c.phone ?? ""} error={e.phone} /><Field label="Office email" name="email" type="email" defaultValue={c.email ?? ""} error={e.email} />
    <Field label="Address" name="address" as="textarea" full defaultValue={c.address ?? ""} error={e.address} />
    <Field label="Project ID prefix" name="prefix" value={prefix} onChange={(x: React.ChangeEvent<HTMLInputElement>) => setPrefix(x.target.value.toUpperCase())} maxLength={8} hint={`Next projects read ${prefix || "ABC"}-${year}-001. Existing IDs never change.`} error={e.prefix} />
    <div className="full"><Submit>Save company</Submit></div></ActionForm>;
}
function PersonForm({ p, roles, departments, me, onDone }: { p: Person; roles: { code: string; name: string }[]; departments: { id: string; name: string }[]; me: string; onDone: () => void }) {
  const [s, act, busy] = useAction(updatePerson.bind(null, p.id), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="form" version={p.version}><FormNote s={s} /><Field label="Name" name="name" full defaultValue={p.name} error={e.name} /><Field label="Job title" name="title" defaultValue={p.title ?? ""} hint="For example Senior Designer" error={e.title} />
    <Field label="System role" name="role" as="select" defaultValue={p.role} hint={p.id === me ? "Another admin must change your own role" : "Decides what this person may do"} error={e.role}>{roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Field>
    <Field label="Team department" name="department" as="select" defaultValue={p.department ?? ""} error={e.department}><option value="">Not set</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Field>
    <Field label="Designs at once" name="capacity" inputMode="numeric" defaultValue={p.capacity} hint="How many running designs count as a full load" error={e.capacity} /><div className="full row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onDone}>Cancel</button><Submit>Save changes</Submit></div></ActionForm>;
}
type Person = { id: string; name: string; email: string; role: string; roleName: string; active: boolean; pic: string | null; title: string | null; department: string | null; capacity: number; version: string };
export function Team({ people, roles, departments, me }: { people: Person[]; roles: { code: string; name: string }[]; departments: { id: string; name: string }[]; me: string }) {
  const [s, act, adding] = useAction(addPerson), e = s?.fields ?? {}, [ask, setAsk] = useState<Person | null>(null), [forgot, setForgot] = useState<Person | null>(null), [edit, setEdit] = useState<Person | null>(null), [msg, setMsg] = useState<FormState>(null), [busy, go] = useTransition();
  const set = (p: Person, on: boolean) => go(async () => setMsg(await safely(() => setPersonActive(p.id, on))));
  return <div className="stack">{msg && <p className={`note ${msg.error ? "t-critical" : "t-done"}`} role="status">{msg.error ?? msg.ok}</p>}
    <table className="table"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th /></tr></thead><tbody>{people.map((p) => <tr key={p.id}><td><span className="row"><Face name={p.name} pic={p.pic} size={38} /><span><b>{p.name}</b><br /><span className="cap">{p.email}</span></span></span></td><td>{p.roleName}{p.title && <div className="cap">{p.title}</div>}</td><td><Badge tone={p.active ? "done" : "idle"}>{p.active ? "Active" : "Deactivated"}</Badge></td><td className="r">{<div className="row wrap" style={{ justifyContent: "flex-end", gap: ".5rem" }}><button className="btn sm" aria-label={`Edit ${p.name}`} disabled={busy} onClick={() => setEdit(p)}>Edit</button>{p.id !== me && (p.active ? <><button className="btn sm" disabled={busy} onClick={() => setForgot(p)}>Reset password</button><button className="btn sm danger" disabled={busy} onClick={() => setAsk(p)}>Deactivate</button></> : <button className="btn sm" disabled={busy} onClick={() => set(p, true)}>Reactivate</button>)}</div>}</td></tr>)}</tbody></table>
    <ActionForm key={s?.ok} action={act} pending={adding} className="form"><h3 className="full">Add an account</h3>{s?.ok && <p className="note t-done full" role="status">{s.ok}. Share it privately; it is shown once.</p>}{s?.error && <p className="note t-critical full" role="alert">{s.error}</p>}
      <Field label="Full name" name="name" error={e.name} /><Field label="Email" name="email" type="email" error={e.email} /><Field label="Role" name="role" as="select" defaultValue="designer" error={e.role}>{roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Field><Field label="Department" name="department" as="select" hint="Accounts gets every payment reminder"><option value="">Not set</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Field><div className="full"><Submit>Create account</Submit></div></ActionForm>
    <Dialog open={!!edit} onClose={() => setEdit(null)} title={`Edit ${edit?.name ?? ""}`}>{edit && <PersonForm key={edit.id} p={edit} roles={roles} departments={departments} me={me} onDone={() => setEdit(null)} />}</Dialog>
    <Confirm open={!!ask} title={`Deactivate ${ask?.name}?`} body="They will be signed out and cannot sign in again until reactivated. Their past records stay." action="Deactivate" onClose={() => setAsk(null)} onYes={() => ask && set(ask, false)} />
    <Confirm open={!!forgot} title={`Reset password for ${forgot?.name}?`} body="Their current password stops working and they are signed out on every device. You get a one-time password to give them." action="Reset now" onClose={() => setForgot(null)} onYes={() => forgot && go(async () => setMsg(await safely(() => resetPassword(forgot.id))))} /></div>;
}
