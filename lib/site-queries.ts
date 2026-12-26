import "server-only";
import type { Tx } from "./db";
import type { Check, Contractor, Defect, FileRow, Folder, Handover, Status } from "./domain";
import { scoped, version } from "./queries";

const stamp = (sql: Tx, c: string) => sql`to_char(${sql(c)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
/** One project when a code is given, otherwise every project that is still running. */
const which = (sql: Tx, demo: boolean, code: string | null) => sql`p.is_demo = ${demo} and ${code === null ? sql`p.status in ('active', 'on_hold')` : sql`p.project_code = ${code}`}`;

const contractors = async (sql: Tx, demo: boolean, code: string | null) => [...(await sql<Contractor[]>`
  select c.id, p.project_code as "projectCode", p.name as "projectName", p.status as "projectStatus", p.target_date as target, c.trade, c.supplier_id as "supplierId", s.name as supplier, s.phone, c.contact, c.note, ${version(sql, "c")} as version,
    (select count(*)::int from defects d where d.contractor_id = c.id and d.status in ('open', 'fixed')) as defects,
    (select to_char(max(x.updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') from contractor_dates x where x.contractor_id = c.id) as "stepsVersion",
    (select json_agg(json_build_object('id', x.id, 'step', x.step, 'inScope', x.in_scope, 'start', x.start_on, 'due', x.due_on, 'done', x.done_on, 'by', e.full_name) order by x.sort) from contractor_dates x left join employees e on e.id = x.done_by where x.contractor_id = c.id) as steps
  from site_contractors c join projects p on p.id = c.project_id left join suppliers s on s.id = c.supplier_id where ${which(sql, demo, code)}
  order by p.target_date nulls last, p.project_code, (select min(coalesce(x.start_on, x.due_on)) from contractor_dates x where x.contractor_id = c.id and x.in_scope) nulls last, c.trade`)];

export const DEFECTS_SHOWN = 300;
/** Open ones first, the most serious on top. */
const defects = async (sql: Tx, demo: boolean, code: string | null) => [...(await sql<Defect[]>`
  select d.id, d.no, d.title, d.place, d.detail, d.major, d.found_by as "foundBy", d.contractor_id as "contractorId", c.trade || coalesce(', ' || s.name, '') as contractor, d.task_id as "taskId", t.title as task, d.due_on as due, d.status,
    r.full_name as "raisedBy", (d.created_at at time zone 'Asia/Kuala_Lumpur')::date as "raisedOn", f.full_name as "fixedBy", d.fixed_on as "fixedOn", k.full_name as "closedBy", d.closed_on as "closedOn", d.last_note as note, n.full_name as "noteBy",
    p.project_code as "projectCode", p.name as "projectName", p.site_location as location, ${version(sql, "d")} as version,
    coalesce((select json_agg(json_build_object('id', q.id, 'phase', q.phase, 'name', q.file_name, 'byId', q.uploaded_by) order by q.created_at) from project_documents q where q.defect_id = d.id and q.ready_at is not null and q.removed_at is null), '[]') as photos
  from defects d join projects p on p.id = d.project_id join employees r on r.id = d.raised_by left join employees f on f.id = d.fixed_by left join employees k on k.id = d.closed_by left join employees n on n.id = d.last_note_by
    left join site_contractors c on c.id = d.contractor_id left join suppliers s on s.id = c.supplier_id left join project_tasks t on t.id = d.task_id
  where ${code === null ? sql`p.is_demo = ${demo} and p.status <> 'cancelled'` : which(sql, demo, code)}
  order by array_position(array['open','fixed','closed','cancelled'], d.status), d.major desc, d.due_on nulls last, d.created_at desc limit ${DEFECTS_SHOWN}`)];

export type HandoverRow = { code: string; name: string; status: Status; clientName: string; target: string | null; planned: string | null; signedOn: string | null; receivedBy: string | null; until: string | null; start: number; startOf: number; checks: number; checksOf: number; major: number; minor: number };
export const getSiteBoard = () => scoped(async (sql, demo) => {
  const [{ today }] = await sql`select app.today() as today`;
  const projects = [...(await sql<HandoverRow[]>`select p.project_code as code, p.name, p.status, c.name as "clientName", p.target_date as target, h.planned_on as planned, h.signed_on as "signedOn", h.received_by as "receivedBy", h.liability_until as until,
      k.a as start, k.b as "startOf", k.c as checks, k.d as "checksOf", d.major, d.minor
    from projects p join clients c on c.id = p.client_id left join handovers h on h.project_id = p.id
    cross join lateral (select count(*) filter (where list = 'start' and state <> 'open')::int as a, count(*) filter (where list = 'start')::int as b, count(*) filter (where list = 'handover' and state <> 'open')::int as c, count(*) filter (where list = 'handover')::int as d from site_checks where project_id = p.id) k
    cross join lateral (select count(*) filter (where major)::int as major, count(*) filter (where not major)::int as minor from defects where project_id = p.id and status in ('open', 'fixed')) d
    where p.is_demo = ${demo} and (p.status in ('active', 'on_hold') or h.id is not null and p.status <> 'cancelled') order by h.signed_on is not null, coalesce(h.planned_on, p.target_date) nulls last`)];
  return { today: today as string, contractors: await contractors(sql, demo, null), defects: await defects(sql, demo, null), projects };
});

export const getProjectSite = (code: string) => scoped(async (sql, demo) => {
  if (code.includes("\0")) return null;
  const [p] = await sql<{ id: string; code: string; name: string; clientName: string; status: Status; start: string | null; target: string | null; location: string }[]>`select p.id, p.project_code as code, p.name, c.name as "clientName", p.status, p.kickoff_date as start, p.target_date as target, p.site_location as location from projects p join clients c on c.id = p.client_id where p.project_code = ${code} and p.is_demo = ${demo}`;
  if (!p) return null;
  const [{ today }] = await sql`select app.today() as today`;
  const checks = [...(await sql<Check[]>`select c.id, c.list, c.label, c.state, c.note, e.full_name as by, ${stamp(sql, "c.at")} as at from site_checks c left join employees e on e.id = c.by_id where c.project_id = ${p.id} order by c.sort, c.created_at, c.id`)];
  const [handover] = await sql<Handover[]>`select h.planned_on as planned, h.liability_until as until, h.note, h.signed_on as "signedOn", h.received_by as "receivedBy", e.full_name as "signedBy", h.minor_open as "minorOpen", ${version(sql, "h")} as version from handovers h left join employees e on e.id = h.signed_by where h.project_id = ${p.id}`;
  // Subcontractors with an order on this project come first in the list.
  const suppliers = [...(await sql<{ id: string; name: string; ordered: boolean }[]>`select s.id, s.name, exists (select from purchase_orders o where o.supplier_id = s.id and o.project_id = ${p.id} and o.status = 'issued') as ordered from suppliers s where s.is_demo = ${demo} and s.is_active order by ordered desc, s.kind = 'supplier', s.name`)];
  const issues = [...(await sql<{ id: string; title: string }[]>`select id, title from project_tasks where project_id = ${p.id} and category = 'site_issue' and status <> 'cancelled' order by created_at desc limit 100`)];
  return { project: p, today: today as string, contractors: await contractors(sql, demo, code), defects: await defects(sql, demo, code), checks, handover: handover ?? null, suppliers, issues, files: await files(sql, demo, code, "handover") };
});
/** Contractor dates beside the milestones on the project page. */
export const getContractors = (code: string) => scoped((sql, demo) => contractors(sql, demo, code));

const files = async (sql: Tx, demo: boolean, code: string | null, folder: Folder | null) => [...(await sql<FileRow[]>`
  select d.id, d.title, d.file_name as name, d.mime_type as mime, d.byte_size::float8 as size, d.folder, e.full_name as by, d.uploaded_by as "byId", ${stamp(sql, "d.created_at")} as at, p.project_code as "projectCode", p.name as "projectName",
    case when d.defect_id is not null then 'Defect ' || x.no || ', ' || d.phase when d.task_id is not null then t.title when d.quote_id is not null then 'Quotation, ' || s.name when r.id is not null then coalesce(v.drawing_no || ' ', '') || v.title || ', rev ' || r.revision_no end as about
  from project_documents d join projects p on p.id = d.project_id join employees e on e.id = d.uploaded_by left join defects x on x.id = d.defect_id left join project_tasks t on t.id = d.task_id
    left join supplier_quotes q on q.id = d.quote_id left join suppliers s on s.id = q.supplier_id left join design_revisions r on r.file_id = d.id left join design_deliverables v on v.id = r.deliverable_id
  where p.is_demo = ${demo} and d.storage_provider = 'database' and d.ready_at is not null and d.removed_at is null and (${code}::text is null or p.project_code = ${code}) and (${folder}::text is null or d.folder = ${folder}) order by d.created_at desc limit 300`)];
export const getLibrary = (code: string | null) => scoped(async (sql, demo) => {
  const projects = [...(await sql<{ code: string; name: string; drawingsUrl: string | null; files: number; closed: boolean }[]>`select p.project_code as code, p.name, p.drawings_url as "drawingsUrl", p.status in ('completed', 'cancelled') as closed,
    (select count(*)::int from project_documents d where d.project_id = p.id and d.storage_provider = 'database' and d.ready_at is not null and d.removed_at is null) as files from projects p where p.is_demo = ${demo} and p.status <> 'cancelled' order by closed, p.name`)];
  const [space] = await sql<{ used: number; room: number }[]>`select used::float8 as used, room::float8 as room from app.file_space()`;
  return { projects, files: await files(sql, demo, code, null), space };
});
/** Photos of work items, by item. */
export const getTaskFiles = (code: string) => scoped(async (sql, demo) => [...(await sql<{ taskId: string; id: string; name: string; byId: string; mime: string }[]>`select d.task_id as "taskId", d.id, d.file_name as name, d.uploaded_by as "byId", d.mime_type as mime from project_documents d join projects p on p.id = d.project_id
  where p.project_code = ${code} and p.is_demo = ${demo} and d.task_id is not null and d.ready_at is not null and d.removed_at is null order by d.created_at`)]);
