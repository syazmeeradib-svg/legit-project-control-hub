import "server-only";
import type { Tx } from "./db";
import type { Designer, DesignRow, DesignStage } from "./domain";
import { scoped, version } from "./queries";

const rows = (sql: Tx, demo: boolean, code: string | null) => sql<DesignRow[]>`
  select o.id, o.project_code as code, o.project_name as name, o.client_name as "clientName", p.status as "projectStatus", o.lead_designer_id as "leadId", o.lead_designer_name as lead, o.status,
    o.design_start as start, o.design_due as due, o.progress, s.name as stage, s.code as "stageCode", s.due as "stageDue", t.n as tasks, t.late as "tasksLate"
  from design_project_overview o join projects p on p.id = o.project_id
  left join lateral (select y.name, y.code, x.due_date as due from design_project_stages x join design_stage_types y on y.code = x.stage_code
    where x.design_project_id = o.id and x.in_scope and x.status not in ('completed', 'cancelled') order by (x.status = 'in_progress') desc, y.sort limit 1) s on true
  cross join lateral (select count(*)::int as n, count(*) filter (where due_date < app.today())::int as late from project_tasks where project_id = o.project_id and category = 'design' and status not in ('completed', 'cancelled')) t
  where p.is_demo = ${demo} and p.status <> 'cancelled' and (${code}::text is null or o.project_code = ${code}) order by o.design_due nulls last, o.project_code`;

const STAGE_TYPES = (sql: Tx) => sql<{ code: string; name: string; short: string }[]>`select code, name, short_name as short from design_stage_types where is_active order by sort`;

export const getDesignBoard = () => scoped(async (sql, demo) => {
  const designs = [...(await rows(sql, demo, null))];
  // Anyone who holds a design role, plus anyone already leading one.
  const team = [...(await sql<Designer[]>`select e.id, e.full_name as name, e.job_title as title, e.avatar as pic, e.design_capacity as capacity from employees e where e.is_active and e.is_demo = ${demo}
    and (e.role_code in ('designer', 'design_lead') or exists (select from design_projects d where d.lead_designer_id = e.id)) order by e.full_name`)];
  // Running projects whose design has not been set up yet.
  const waiting = [...(await sql<{ code: string; name: string; clientName: string }[]>`select p.project_code as code, p.name, c.name as "clientName" from projects p join clients c on c.id = p.client_id
    where p.is_demo = ${demo} and p.status = 'active' and not exists (select from design_projects d where d.project_id = p.id) order by p.project_code`)];
  const [{ today }] = await sql`select app.today() as today`;
  return { designs, team, waiting, stages: [...(await STAGE_TYPES(sql))], today: today as string };
});

export const getDesign = (code: string) => scoped(async (sql, demo) => {
  if (code.includes("\0")) return null;
  const [project] = await sql<{ code: string; name: string; clientName: string; start: string | null; target: string | null; open: boolean; drawingsUrl: string | null }[]>`
    select p.project_code as code, p.name, c.name as "clientName", p.kickoff_date as start, p.target_date as target, p.status in ('active', 'on_hold') as open, p.drawings_url as "drawingsUrl" from projects p join clients c on c.id = p.client_id where p.project_code = ${code} and p.is_demo = ${demo}`;
  if (!project) return null;
  const [design] = await rows(sql, demo, code), [{ today }] = await sql`select app.today() as today`;
  const stages = design ? [...(await sql<DesignStage[]>`select t.code, t.name, t.short_name as short, t.output, s.in_scope as "inScope", s.status, s.due_date as due, s.completed_on as done
    from design_project_stages s join design_stage_types t on t.code = s.stage_code where s.design_project_id = ${design.id} order by t.sort`)] : [];
  const [v] = design ? await sql`select ${version(sql, "d")} as version from design_projects d where d.id = ${design.id}` : [];
  const team = [...(await sql<{ id: string; name: string; jobs: number; capacity: number }[]>`select e.id, e.full_name as name, e.design_capacity as capacity,
    (select count(*)::int from design_projects d join projects p on p.id = d.project_id where d.lead_designer_id = e.id and p.status = 'active' and d.status in ('not_started', 'in_progress')) as jobs
    from employees e where e.is_active and e.is_demo = ${demo} and e.role_code in ('designer', 'design_lead', 'project_manager', 'management', 'admin') order by e.role_code not in ('designer', 'design_lead'), e.full_name`)];
  return { project, design: design ?? null, stages, team, today: today as string, version: (v?.version as string) ?? undefined };
});
