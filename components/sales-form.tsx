"use client";
import Link from "next/link";
import { useState } from "react";
import { CATEGORIES, REGIONS } from "@/lib/domain";
import { createEnquiry } from "@/lib/sales-actions";
import { ActionForm, Field, FormNote, Submit, useAction } from "./ui/client";
import { options } from "./work-form";

/** Only what is known on the first call. Dates, manager and price come later, on the same project. */
export function EnquiryForm({ people, clients, me, workspace }: { people: { id: string; name: string }[]; clients: { id: string; name: string }[]; me: string; workspace: string }) {
  const [s, act, busy] = useAction(createEnquiry), e = s?.fields ?? {}, [client, setClient] = useState(clients.length ? "" : "new"), [opened] = useState(workspace);
  return <ActionForm action={act} pending={busy} className="card form"><input type="hidden" name="workspace" value={opened} /><FormNote s={s} />
    <Field label="Project name" name="name" full maxLength={160} placeholder="For example Setia Alam terrace, full house" error={e.name} />
    <Field label="Client" name="client" as="select" full={client !== "new"} value={client} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setClient(x.target.value)} error={e.client}><option value="">Choose a client</option><option value="new">Add a new client</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
    {client === "new" && <><Field label="New client name" name="clientName" maxLength={160} error={e.clientName} /><Field label="Client phone" name="clientPhone" type="tel" hint="Optional" error={e.clientPhone} /></>}
    <Field label="Category" name="category" as="select" defaultValue="" error={e.category}><option value="">Choose a category</option>{options(CATEGORIES)}</Field>
    <Field label="Property type and size" name="propertyType" hint="For example 2-storey terrace, 1,800 sqft" maxLength={200} error={e.propertyType} />
    <Field label="Site location" name="location" maxLength={200} error={e.location} /><Field label="Region" name="region" as="select" defaultValue="klang_valley" error={e.region}>{options(REGIONS)}</Field>
    <Field label="Sales person" name="sales" as="select" hint="Who the client deals with" defaultValue={people.some((p) => p.id === me) ? me : ""} error={e.sales}><option value="">Not assigned</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>
    <Field label="Client's budget (RM)" name="budget" inputMode="decimal" hint="Optional. What the client said, not our price." error={e.budget} />
    <Field label="Wants to move in or open by" name="target" type="date" hint="Optional" error={e.target} />
    <Field label="Brief" name="scope" as="textarea" rows={5} full maxLength={5000} hint="Rooms, style, must-haves, and what the client does not want. The design team reads this." error={e.scope} />
    <div className="full row" style={{ justifyContent: "flex-end" }}><Link href="/sales" className="btn">Cancel</Link><Submit>Save enquiry</Submit></div></ActionForm>;
}
