"use client";
import { useState } from "react";
import { reverseChange, saveWork, setWorkStatus } from "@/lib/actions";
import { CAUSES, CHANGE_STATES, day, PRIORITIES, rm, WORK_CATEGORIES, type WorkCategory, type WorkRow } from "@/lib/domain";
import { ActionForm, Field, FormNote, Submit, useAction, useLeave } from "./ui/client";

export const options = (o: Record<string, string>) => Object.entries(o).map(([v, l]) => <option key={v} value={v}>{l}</option>);
export type Person = { id: string; name: string };
export const Buttons = ({ onDone, children }: { onDone: () => void; children: string }) => <div className="full row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={useLeave(onDone)}>Cancel</button><Submit>{children}</Submit></div>;

/** Adds a work item, or corrects one. Outside a project page, `pick` asks which project it belongs to. Phones show the short form first. */
export function WorkForm({ code, item, type = "task", me, pick, people, milestones, onDone }: { code: string; item?: WorkRow; type?: WorkCategory; me?: string; pick?: { list: { code: string; name: string }[]; set: (code: string) => void }; people: Person[]; milestones: { id: string; title: string }[]; onDone: () => void }) {
  const [s, act, busy] = useAction(async (p, f) => code ? saveWork(code, item?.id ?? null, p, f) : { fields: { project: "Choose the project." } }, onDone), e = s?.fields ?? {}, [more, setMore] = useState(!!item);
  const [cat, setCat] = useState<string>(item?.category ?? type), [state, setState] = useState<string>(item?.changeState ?? "requested");
  // People and milestones that are no longer offered must still show on an old item, or saving would silently clear them.
  const who = item?.assigneeId && !people.some((p) => p.id === item.assigneeId) ? [...people, { id: item.assigneeId, name: item.assignee ?? "Former member" }] : people;
  const miles = item?.milestoneId && !milestones.some((m) => m.id === item.milestoneId) ? [...milestones, { id: item.milestoneId, title: `${item.milestone} (verified)` }] : milestones;
  return <ActionForm action={act} pending={busy} className="form" version={item?.version}><FormNote s={s} />
    {pick && <Field label="Project" name="project" as="select" full value={code} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => pick.set(x.target.value)} error={e.project}><option value="">Choose a project</option>{pick.list.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</Field>}
    <Field label="What needs to be done" name="title" full defaultValue={item?.title} error={e.title} />
    <Field label="Type" name="category" as="select" value={cat} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setCat(x.target.value)}>{options(WORK_CATEGORIES)}</Field>
    <Field label="Assigned to" name="assignee" as="select" defaultValue={item?.assigneeId ?? (people.some((p) => p.id === me) ? me : "")}><option value="">Unassigned</option>{who.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field><Field label="Due date" name="due" type="date" defaultValue={item?.due ?? ""} error={e.due} />
    <div className={`extra${more ? " on" : ""}`}><Field label="Priority" name="priority" as="select" defaultValue={item?.priority ?? "normal"}>{options(PRIORITIES)}</Field>
    <Field label="Outside company" name="outside" hint="Contractor, supplier or consultant" maxLength={160} defaultValue={item?.outside ?? ""} /><Field label="Waiting for" name="waiting" as="select" defaultValue={item?.waitingFor ?? ""} error={e.waiting}><option value="">Nothing</option>{options(CAUSES)}</Field></div>
    {cat === "change_request" && <fieldset className="full form sub"><legend>Client change</legend>
      <Field label="Where it stands" name="changeState" as="select" value={state} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setState(x.target.value)} error={e.changeState}>{options(CHANGE_STATES)}</Field><Field label="Price (RM)" name="changeAmount" inputMode="decimal" hint="Use 0 if there is no charge" defaultValue={item?.changeAmount?.toFixed(2) ?? ""} error={e.changeAmount} />
      {state === "approved" && <><Field label="Approved by" name="approvedBy" hint="Name on the client's side" defaultValue={item?.approvedBy ?? ""} error={e.approvedBy} /><Field label="Approved on" name="approvedOn" type="date" defaultValue={item?.approvedOn ?? ""} error={e.approvedOn} /></>}
      <Field label="Proof" name="evidence" full hint="For example WhatsApp message 12 Jan, or a link to the signed form" defaultValue={item?.evidence ?? ""} error={e.evidence} />
      {state === "approved" && <p className="cap full">Saving adds a payment stage for this amount.</p>}</fieldset>}
    <div className={`extra${more ? " on" : ""}`}><Field key={code} label="Counts towards milestone" name="milestone" as="select" full defaultValue={item?.milestoneId ?? ""} hint="Site issues, client changes and permits do not move the progress figure"><option value="">None</option>{miles.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</Field>
    <Field label="Notes" name="notes" as="textarea" rows={3} full defaultValue={item?.description ?? ""} /></div>
    {!more && <button type="button" className="btn sm full short" onClick={() => setMore(true)}>More details</button>}
    <Buttons onDone={onDone}>{item ? "Save changes" : "Add item"}</Buttons></ActionForm>;
}

/** Asked whenever something is put on hold, so the delay has an owner. */
export function BlockForm({ w, onDone }: { w: WorkRow; onDone: () => void }) {
  const [s, act, busy] = useAction((_, f) => setWorkStatus(w.projectCode, w.id, "on_hold", String(f.get("cause") ?? ""), String(f.get("note") ?? "")), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p><b>{w.title}</b></p>
    <Field label="Waiting for" name="cause" as="select" defaultValue={w.waitingFor ?? ""} error={s?.fields?.cause}><option value="">Choose</option>{options(CAUSES)}</Field>
    <Field label="Details" name="note" hint="Optional" maxLength={500} /><Buttons onDone={onDone}>Put on hold</Buttons></ActionForm>;
}

/** Takes back an approved client change that is already a payment stage. */
export function ReverseForm({ w, onDone }: { w: WorkRow; onDone: () => void }) {
  const [s, act, busy] = useAction((_, f) => reverseChange(w.projectCode, w.id, String(f.get("reason") ?? "")), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p><b>{w.title}</b>, {rm(w.changeAmount ?? 0)}. Its unpaid payment stage is removed and the change is marked rejected. The reason stays in the history. This cannot be undone: if the client agrees again, add a new change request.</p>
    <Field label="Reason" name="reason" hint="For example the client withdrew it" maxLength={300} error={s?.fields?.reason} autoFocus /><Buttons onDone={onDone}>Reverse change</Buttons></ActionForm>;
}

/** Opens WhatsApp with the message ready. The sender picks the person. Never includes money or the client's phone. */
export const waLink = (w: WorkRow) => `https://wa.me/?text=${encodeURIComponent([`*${w.projectName}*`, w.title, `Site: ${w.location}`, `Due: ${day(w.due)}`, w.description].filter(Boolean).join("\n"))}`;
