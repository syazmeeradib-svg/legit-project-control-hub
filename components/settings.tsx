"use client";
import { useState, useTransition } from "react";
import { addPerson, resetPassword, setPersonActive, updatePassword, type FormState } from "@/lib/actions";
import { Badge } from "./ui";
import { ActionForm, Confirm, Field, Submit, safely, useAction } from "./ui/client";

export function PasswordForm() {
  const [s, act, busy] = useAction(updatePassword), e = s?.fields ?? {};
  return <ActionForm key={s?.ok} action={act} pending={busy} className="stack">{s?.ok && <p className="note t-done" role="status">{s.ok}</p>}{s?.error && <p className="note t-critical" role="alert">{s.error}</p>}
    <Field label="Current password" name="current" type="password" autoComplete="current-password" error={e.current} /><Field label="New password" name="next" type="password" autoComplete="new-password" hint="At least 10 characters" error={e.next} /><Field label="Repeat new password" name="confirm" type="password" autoComplete="new-password" error={e.confirm} /><div><Submit>Change password</Submit></div></ActionForm>;
}
type Person = { id: string; name: string; email: string; roleName: string; active: boolean };
export function Team({ people, roles, departments, me }: { people: Person[]; roles: { code: string; name: string }[]; departments: { id: string; name: string }[]; me: string }) {
  const [s, act, adding] = useAction(addPerson), e = s?.fields ?? {}, [ask, setAsk] = useState<Person | null>(null), [forgot, setForgot] = useState<Person | null>(null), [msg, setMsg] = useState<FormState>(null), [busy, go] = useTransition();
  const set = (p: Person, on: boolean) => go(async () => setMsg(await safely(() => setPersonActive(p.id, on))));
  return <div className="stack">{msg && <p className={`note ${msg.error ? "t-critical" : "t-done"}`} role="status">{msg.error ?? msg.ok}</p>}
    <table className="table"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th /></tr></thead><tbody>{people.map((p) => <tr key={p.id}><td><b>{p.name}</b><div className="cap">{p.email}</div></td><td>{p.roleName}</td><td><Badge tone={p.active ? "done" : "idle"}>{p.active ? "Active" : "Deactivated"}</Badge></td><td className="r">{p.id !== me && (p.active ? <div className="row wrap" style={{ justifyContent: "flex-end", gap: ".5rem" }}><button className="btn sm" disabled={busy} onClick={() => setForgot(p)}>Reset password</button><button className="btn sm danger" disabled={busy} onClick={() => setAsk(p)}>Deactivate</button></div> : <button className="btn sm" disabled={busy} onClick={() => set(p, true)}>Reactivate</button>)}</td></tr>)}</tbody></table>
    <ActionForm key={s?.ok} action={act} pending={adding} className="form"><h3 className="full">Add an account</h3>{s?.ok && <p className="note t-done full" role="status">{s.ok}. Share it privately; it is shown once.</p>}{s?.error && <p className="note t-critical full" role="alert">{s.error}</p>}
      <Field label="Full name" name="name" error={e.name} /><Field label="Email" name="email" type="email" error={e.email} /><Field label="Role" name="role" as="select" defaultValue="designer" error={e.role}>{roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Field><Field label="Department" name="department" as="select" hint="Accounts gets every payment reminder"><option value="">Not set</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Field><div className="full"><Submit>Create account</Submit></div></ActionForm>
    <Confirm open={!!ask} title={`Deactivate ${ask?.name}?`} body="They will be signed out and cannot sign in again until reactivated. Their past records stay." action="Deactivate" onClose={() => setAsk(null)} onYes={() => ask && set(ask, false)} />
    <Confirm open={!!forgot} title={`Reset password for ${forgot?.name}?`} body="Their current password stops working and they are signed out on every device. You get a one-time password to give them." action="Reset now" onClose={() => setForgot(null)} onYes={() => forgot && go(async () => setMsg(await safely(() => resetPassword(forgot.id))))} /></div>;
}
