"use client";
import { useState } from "react";
import { saveWork, setWorkStatus } from "@/lib/actions";
import { CAUSES, CHANGE_STATES, day, PRIORITIES, WORK_CATEGORIES, type WorkRow } from "@/lib/domain";
import { ActionForm, Field, FormNote, Submit, useAction } from "./ui/client";

export const options = (o: Record<string, string>) => Object.entries(o).map(([v, l]) => <option key={v} value={v}>{l}</option>);
export type Person = { id: string; name: string };
export const Buttons = ({ onDone, children }: { onDone: () => void; children: string }) => <div className="full row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onDone}>Cancel</button><Submit>{children}</Submit></div>;

/** Adds a work item, or corrects one. */
export function WorkForm({ code, item, people, milestones, onDone }: { code: string; item?: WorkRow; people: Person[]; milestones: { id: string; title: string }[]; onDone: () => void }) {
  const [s, act, busy] = useAction(saveWork.bind(null, code, item?.id ?? null), onDone), e = s?.fields ?? {};
  const [cat, setCat] = useState<string>(item?.category ?? "task"), [state, setState] = useState<string>(item?.changeState ?? "requested");
  // People and milestones that are no longer offered must still show on an old item, or saving would silently clear them.
  const who = item?.assigneeId && !people.some((p) => p.id === item.assigneeId) ? [...people, { id: item.assigneeId, name: item.assignee ?? "Former member" }] : people;
  const miles = item?.milestoneId && !milestones.some((m) => m.id === item.milestoneId) ? [...milestones, { id: item.milestoneId, title: `${item.milestone} (verified)` }] : milestones;
  return <ActionForm action={act} pending={busy} className="form" version={item?.version}><FormNote s={s} />
    <Field label="What needs to be done" name="title" full defaultValue={item?.title} error={e.title} />
    <Field label="Type" name="category" as="select" value={cat} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setCat(x.target.value)}>{options(WORK_CATEGORIES)}</Field><Field label="Priority" name="priority" as="select" defaultValue={item?.priority ?? "normal"}>{options(PRIORITIES)}</Field>
    <Field label="Assigned to" name="assignee" as="select" defaultValue={item?.assigneeId ?? ""}><option value="">Unassigned</option>{who.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field><Field label="Due date" name="due" type="date" defaultValue={item?.due ?? ""} error={e.due} />
    <Field label="Outside company" name="outside" hint="Contractor, supplier or consultant" maxLength={160} defaultValue={item?.outside ?? ""} /><Field label="Waiting for" name="waiting" as="select" defaultValue={item?.waitingFor ?? ""} error={e.waiting}><option value="">Nothing</option>{options(CAUSES)}</Field>
    {cat === "change_request" && <fieldset className="full form sub"><legend>Client change</legend>
      <Field label="Where it stands" name="changeState" as="select" value={state} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setState(x.target.value)} error={e.changeState}>{options(CHANGE_STATES)}</Field><Field label="Price (RM)" name="changeAmount" inputMode="decimal" hint="Use 0 if there is no charge" defaultValue={item?.changeAmount?.toFixed(2) ?? ""} error={e.changeAmount} />
      {state === "approved" && <><Field label="Approved by" name="approvedBy" hint="Name on the client's side" defaultValue={item?.approvedBy ?? ""} error={e.approvedBy} /><Field label="Approved on" name="approvedOn" type="date" defaultValue={item?.approvedOn ?? ""} error={e.approvedOn} /></>}
      <Field label="Proof" name="evidence" full hint="For example WhatsApp message 12 Jan, or a link to the signed form" defaultValue={item?.evidence ?? ""} error={e.evidence} />
      {state === "approved" && <p className="cap full">Saving adds a payment stage for this amount.</p>}</fieldset>}
    <Field label="Counts towards milestone" name="milestone" as="select" full defaultValue={item?.milestoneId ?? ""} hint="Site issues, client changes and permits do not move the progress figure"><option value="">None</option>{miles.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</Field>
    <Field label="Notes" name="notes" as="textarea" rows={3} full defaultValue={item?.description ?? ""} />
    <Buttons onDone={onDone}>{item ? "Save changes" : "Add item"}</Buttons></ActionForm>;
}

/** Asked whenever something is put on hold, so the delay has an owner. */
export function BlockForm({ w, onDone }: { w: WorkRow; onDone: () => void }) {
  const [s, act, busy] = useAction((_, f) => setWorkStatus(w.projectCode, w.id, "on_hold", String(f.get("cause") ?? ""), String(f.get("note") ?? "")), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p><b>{w.title}</b></p>
    <Field label="Waiting for" name="cause" as="select" defaultValue={w.waitingFor ?? ""} error={s?.fields?.cause}><option value="">Choose</option>{options(CAUSES)}</Field>
    <Field label="Details" name="note" hint="Optional" maxLength={500} /><Buttons onDone={onDone}>Put on hold</Buttons></ActionForm>;
}

/** Opens WhatsApp with the message ready. The sender picks the person. Never includes money or the client's phone. */
export const waLink = (w: WorkRow) => `https://wa.me/?text=${encodeURIComponent([`*${w.projectName}*`, w.title, `Site: ${w.location}`, `Due: ${day(w.due)}`, w.description].filter(Boolean).join("\n"))}`;
