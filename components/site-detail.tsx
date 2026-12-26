"use client";
import Link from "next/link";
import { contractorState, buildRevision, isOpenDefect, type Check, type Contractor, type Defect, type Drawing, type FileRow, type Handover, type Status } from "@/lib/domain";
import { Contractors } from "./site-schedule";
import { CheckList, HandoverCard, ticked } from "./site-checks";
import { Defects } from "./defects";
import { FileLink } from "./drawings";
import { AddWork } from "./quick-add";
import { SectionBar } from "./section-bar";
import { Card, Icon, PageHead } from "./ui";

type Data = { project: { code: string; name: string; clientName: string; status: Status; target: string | null; location: string }; today: string; contractors: Contractor[]; defects: Defect[]; checks: Check[]; handover: Handover | null; suppliers: { id: string; name: string; ordered: boolean }[]; issues: { id: string; title: string }[]; files: FileRow[] };
export function SiteDetail({ data, drawings, me, canEdit, open }: { data: Data; drawings: Drawing[]; me: string; canEdit: boolean; open?: string }) {
  const { project: p, today, contractors, defects, checks, handover } = data, live = p.status === "active" || p.status === "on_hold", start = checks.filter((c) => c.list === "start"), end = checks.filter((c) => c.list === "handover"), late = contractors.filter((c) => contractorState(c, today).late).length, bad = defects.filter(isOpenDefect).length, build = drawings.filter(buildRevision);
  return <><PageHead title={p.name} icon="site" sub={`${p.code}, ${p.location}. ${contractors.length} contractor${contractors.length === 1 ? "" : "s"}${late ? `, ${late} late` : ""}. ${bad} open defect${bad === 1 ? "" : "s"}.`}>{live && <><AddWork type="site_issue">Site issue</AddWork><AddWork type="change_request">Client asks for a change</AddWork></>}<Link className="btn sm" href={`/projects/${p.code}`}>Open project</Link></PageHead>
    <SectionBar title={p.name} links={[["#contractors", "Contractors"], ["#ready", "Ready to start"], ["#drawings", "Drawings"], ["#defects", "Defects"], ["#handover", "Handover"]]} />
    <div className="stack"><Contractors code={p.code} rows={contractors} suppliers={data.suppliers} today={today} canEdit={canEdit && live} />
      <div className="cols2"><Card id="ready" title="Ready to start" action={start.length > 0 && <span className="cap num">{ticked(start)} of {start.length}</span>}><CheckList code={p.code} list="start" items={start} canEdit={canEdit && live} empty="Permits, drawings, materials, water and keys: what must be there before the first contractor comes." /></Card>
        <Card id="drawings" title="Build from these drawings" action={<Link className="btn sm" href={`/design/${p.code}#drawings`}>All drawings</Link>}>{build.length ? <ul className="list">{build.map((d) => { const r = buildRevision(d)!, newer = d.revisions[0].no > r.no; return <li key={d.id} className="li"><Icon n="docs" /><span className="txt"><FileLink r={r} className="ttl">{[d.no, d.title].filter(Boolean).join(" ")}</FileLink><br /><span className="cap num">Revision {r.no}, client approved{newer && ". A newer one is not approved yet"}</span></span></li>; })}</ul> : <p className="mute">No drawing is approved by the client here yet. Approved ones appear by themselves.</p>}</Card></div>
      <Defects rows={defects} today={today} me={me} canEdit={canEdit && p.status !== "cancelled"} add={{ code: p.code, contractors: contractors.map((c) => ({ id: c.id, label: c.supplier ? `${c.trade}, ${c.supplier}` : c.trade })), issues: data.issues.map((i) => ({ id: i.id, label: i.title })) }} open={open} />
      <HandoverCard code={p.code} handover={handover} checks={end} defects={defects} files={data.files} today={today} canEdit={canEdit && live} me={me} target={p.target} /></div></>;
}
