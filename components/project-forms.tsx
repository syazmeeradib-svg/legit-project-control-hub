"use client";
import Link from "next/link";
import { useState } from "react";
import { createProject, updateProject } from "@/lib/actions";
import { CATEGORIES, CAUSES, day, REGIONS, STAGES, STATUSES, type ProjectRow } from "@/lib/domain";
import { ActionForm, Field, FormNote, Submit, useAction } from "./ui/client";

const opts = (o: Record<string, string>) => Object.entries(o).map(([v, l]) => <option key={v} value={v}>{l}</option>);
export function ProjectForm({ people, clients, workspace, project }: { workspace?: "live" | "demo"; people: { id: string; name: string }[]; clients: { id: string; name: string }[]; project?: ProjectRow & { scope: string | null; clientBudget: number | null; quoted: boolean } }) {
  const [state, action, pending] = useAction(project ? updateProject.bind(null, project.code) : createProject);
  const [client, setClient] = useState(clients.length ? "" : "new"), e = state?.fields ?? {};
  const [v, setV] = useState<Record<string, string>>({ name: project?.name ?? "", category: project?.category ?? "", propertyType: project?.propertyType ?? "", location: project?.location ?? "", region: project?.region ?? "klang_valley", stage: project?.stage ?? "planning", status: project?.status ?? "active",
    manager: project?.managerId ?? "", sales: project?.salesId ?? "", start: project?.start ?? "", target: project?.target ?? "", value: project?.contractValue?.toFixed(2) ?? "", budget: project?.clientBudget?.toFixed(2) ?? "", scope: project?.scope ?? "", drawings: project?.drawingsUrl ?? "", cause: project?.holdCause ?? "", holdNote: project?.holdNote ?? "", clientName: "", clientPhone: "", moveCause: "", moveNote: "" });
  // The workspace this form was opened in. It must not follow a switch made in another tab.
  const [opened] = useState(workspace);
  // A manager who has left must still show, or saving would silently clear them.
  const managers = project?.managerId && !people.some((p) => p.id === project.managerId) ? [...people, { id: project.managerId, name: `${project.managerName ?? "Former member"} (no longer active)` }] : people;
  const sellers = project?.salesId && !people.some((p) => p.id === project.salesId) ? [...people, { id: project.salesId, name: `${project.salesName ?? "Former member"} (no longer active)` }] : people;
  const moved = !!project && v.target !== (project.target ?? ""), late = project?.lastOpenDue && v.target && v.target < project.lastOpenDue && !(moved && !project.locked && project.lastOpenDue === project.target) ? project.lastOpenDue : null;
  // An enquiry is confirmed or stays an enquiry; closing one asks for the reason, on its Sales page. A running project does not become an enquiry again.
  const enquiry = v.status === "proposal", statuses = Object.fromEntries(Object.entries(STATUSES).filter(([k]) => project?.status === "proposal" ? k === "proposal" || k === "active" : k !== "proposal"));
  const b = (name: string) => ({ name, value: v[name], error: e[name], onChange: (x: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [name]: x.target.value }) });
  return (
    <ActionForm action={action} pending={pending} className="card form" version={project?.version}><input type="hidden" name="workspace" value={opened ?? ""} />
      <Field label="Project name" full maxLength={160} {...b("name")} />
      {!project && <><Field label="Client" name="client" as="select" value={client} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setClient(x.target.value)} error={e.client}><option value="">Choose a client</option><option value="new">Add a new client</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
        {client === "new" ? <Field label="New client name" maxLength={160} {...b("clientName")} /> : <span className="hidem" />}{client === "new" && <Field label="Client phone" type="tel" hint="Optional" {...b("clientPhone")} />}</>}
      <Field label="Category" as="select" {...b("category")}><option value="">Choose a category</option>{opts(CATEGORIES)}</Field>
      <Field label="Property type" hint="For example 2-storey terrace" maxLength={200} {...b("propertyType")} />
      <Field label="Site location" maxLength={200} {...b("location")} />
      <Field label="Region" as="select" {...b("region")}>{opts(REGIONS)}</Field>
      <Field label="Stage" as="select" {...b("stage")}>{opts(STAGES)}</Field>
      {project && <Field label="Status" as="select" hint={project.status === "proposal" ? "Set to Active only when the price was agreed outside this system. A quotation the client accepts does it by itself." : undefined} {...b("status")}>{opts(statuses)}</Field>}
      {project && v.status === "on_hold" && <><Field label="Waiting for" as="select" {...b("cause")}><option value="">Choose</option>{opts(CAUSES)}</Field><Field label="Details" hint="Optional" maxLength={200} {...b("holdNote")} /></>}
      <Field label="Project manager" as="select" {...b("manager")}><option value="">Not assigned</option>{managers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>
      <Field label="Sales person" as="select" hint="Who the client deals with" {...b("sales")}><option value="">Not assigned</option>{sellers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>
      <Field label="Start date" type="date" {...b("start")} />
      <Field label="Target completion" type="date" {...b("target")} />
      {moved && project.locked && <><Field label="Why did the target move?" as="select" {...b("moveCause")}><option value="">Choose</option>{opts(CAUSES)}</Field><Field label="Details of the move" hint="Optional, for example late tile choice" maxLength={500} {...b("moveNote")} /></>}
      {late && <p className="note t-pending full" role="status">The last open milestone is due {day(late)}, after this target. You can still save. Then move the milestones, or check the target.</p>}
      {enquiry || project?.quoted || project?.clientBudget != null ? <Field label="Client's budget (RM)" inputMode="decimal" hint="What the client said, not our price." {...b("budget")} /> : null}
      {enquiry ? null : project?.quoted ? <><input type="hidden" name="value" value={v.value} /><p className="note t-idle full">The contract value came from the quotation the client accepted. Record extra work as a client change.</p></> : <Field label="Contract value (RM)" inputMode="decimal" {...b("value")} />}
      <Field label="Current drawings link" full type="url" hint="The one Google Drive folder with issued drawings. The team opens it from the project page." {...b("drawings")} />
      <Field label="Scope" as="textarea" full maxLength={5000} {...b("scope")} />
      {!project && <div className="full stack">
        <label className="check"><input type="checkbox" name="programme" defaultChecked /><span><b>Add a standard programme</b><br /><span className="cap">Design approval 25%, Procurement 15%, Site works 30%, Installation 20%, Handover 10%. Set the dates on the project page.</span></span></label>
        <label className="check"><input type="checkbox" name="paymentPlan" /><span><b>Add the 40 / 30 / 25 / 5 payment plan</b><br /><span className="cap">Needs a contract value. Set each due date on the project page.</span></span></label></div>}
      <FormNote s={state} />
      <div className="full row" style={{ justifyContent: "flex-end" }}><Link href={project ? `/projects/${project.code}` : "/projects"} className="btn">Cancel</Link><Submit>{project ? "Save changes" : "Create project"}</Submit></div>
    </ActionForm>
  );
}
