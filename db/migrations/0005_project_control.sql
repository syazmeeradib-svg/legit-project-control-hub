-- LEGIT INTERIOR PROJECT CONTROL HUB, Phase 01.
-- Additive only: extends the existing id-cos schema. No table, column, policy or function is dropped or rewritten.

create type project_stage as enum ('planning','design_development','design_approval','procurement','site_preparation','construction','installation','rectification','handover');
create type project_category as enum ('residential','condominium','commercial','retail','refurbishment');
create type milestone_kind as enum ('programme','payment');
create type work_category as enum ('task','design','site_issue','procurement','client_approval');

-- Clients, people and projects ------------------------------------------------------------------
alter table clients add column is_demo boolean not null default false;
alter table clients add constraint clients_id_is_demo_key unique (id, is_demo);
alter table employees add column is_demo boolean not null default false;

alter table projects
  add column stage project_stage not null default 'planning',
  add column category project_category,
  add column contract_value numeric(14,2) check (contract_value >= 0),
  add column target_date date,
  add column completed_on date,
  add column is_demo boolean not null default false,
  add constraint projects_dates_check check (target_date is null or kickoff_date is null or target_date >= kickoff_date),
  -- A demo project can only belong to a demo client, and a real project only to a real client.
  add constraint projects_client_demo_fkey foreign key (client_id, is_demo) references clients (id, is_demo);
create index projects_status_stage_idx on projects (is_demo, status, stage);
create index projects_target_date_idx on projects (target_date) where status = 'active';
comment on column projects.stage is 'Where an active project is in the delivery sequence. status still says active / on_hold / completed / cancelled.';

create table project_members (
  project_id uuid not null references projects(id),
  employee_id uuid not null references employees(id),
  responsibility text not null check (length(trim(responsibility)) between 2 and 80),
  added_by uuid references employees(id),
  created_at timestamptz not null default now(),
  primary key (project_id, employee_id));
create index project_members_employee_id_idx on project_members (employee_id);

create table project_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  kind milestone_kind not null default 'programme',
  title text not null check (length(trim(title)) between 2 and 160),
  sort smallint not null default 0,
  weight smallint not null default 0 check (weight between 0 and 100),
  start_date date,
  due_date date,
  completed_on date,
  verified_by uuid references employees(id),
  amount_due numeric(14,2),
  amount_received numeric(14,2),
  created_by uuid references employees(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, project_id),
  check (due_date is null or start_date is null or due_date >= start_date),
  check ((completed_on is null) = (verified_by is null)),
  check (case kind
    when 'programme' then weight > 0 and amount_due is null and amount_received is null
    else weight = 0 and amount_due is not null and amount_due > 0
         and amount_received is not null and amount_received between 0 and amount_due end));
create index project_milestones_project_id_idx on project_milestones (project_id, kind, sort);
create index project_milestones_due_idx on project_milestones (due_date) where completed_on is null;
comment on table project_milestones is 'programme: weighted, drives progress. payment: client payment stage. Phase 5 moves amount_received to a transactions table.';

create table project_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  milestone_id uuid,
  category work_category not null default 'task',
  title text not null check (length(trim(title)) between 2 and 200),
  description text,
  assignee_id uuid references employees(id),
  start_date date,
  due_date date,
  priority priority not null default 'normal',
  status work_status not null default 'not_started',
  completed_at timestamptz,
  created_by uuid references employees(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The milestone must belong to the same project.
  foreign key (milestone_id, project_id) references project_milestones (id, project_id),
  check (due_date is null or start_date is null or due_date >= start_date),
  check ((status = 'completed') = (completed_at is not null)));
create index project_tasks_project_id_idx on project_tasks (project_id, status);
create index project_tasks_milestone_id_idx on project_tasks (milestone_id);
create index project_tasks_assignee_idx on project_tasks (assignee_id) where status not in ('completed','cancelled');
create index project_tasks_due_idx on project_tasks (due_date) where status not in ('completed','cancelled');

-- Metadata only. The file itself lives in object storage.
create table project_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  folder text not null check (folder in ('client_information','quotation_contract','design_drawings','boq_specifications','material_selection','procurement','site_reports','payment_documents','variation_orders','inspection_reports','handover','warranty')),
  title text not null check (length(trim(title)) between 2 and 200),
  file_name text not null,
  mime_type text,
  byte_size bigint check (byte_size > 0),
  storage_provider text not null check (storage_provider in ('supabase','google_drive')),
  storage_ref text not null,
  version smallint not null default 1 check (version > 0),
  supersedes_id uuid references project_documents(id),
  uploaded_by uuid not null references employees(id),
  created_at timestamptz not null default now());
create index project_documents_project_id_idx on project_documents (project_id, folder, created_at desc);

create table notifications (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id),
  project_id uuid references projects(id),
  kind text not null,
  title text not null,
  dedupe_key text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (employee_id, dedupe_key));
create index notifications_inbox_idx on notifications (employee_id, created_at desc);

-- Field-level history. Written by trigger only: the application role can read it but never write it.
create table audit_log (
  id bigint generated always as identity primary key,
  project_id uuid references projects(id),
  record_type text not null,
  record_id text not null,
  action text not null check (action in ('insert','update','delete')),
  actor_id uuid references employees(id),
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz not null default now());
create index audit_log_project_id_idx on audit_log (project_id, created_at desc);

create function app.audit_change() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  o jsonb; n jsonb;
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k) into o, n
    from jsonb_object_keys(v_new) k where k <> 'updated_at' and v_old -> k is distinct from v_new -> k;
    if n is null then return null; end if;
  else o := v_old; n := v_new; end if;
  insert into public.audit_log (project_id, record_type, record_id, action, actor_id, old_values, new_values)
  values (case when tg_table_name = 'projects' then (v_row ->> 'id')::uuid else (v_row ->> 'project_id')::uuid end,
          tg_table_name, coalesce(v_row ->> 'id', v_row ->> 'employee_id'), lower(tg_op), app.current_employee_id(), o, n);
  return null;
end $$;

create function app.notify_assignee() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.assignee_id is not null and new.assignee_id is distinct from app.current_employee_id()
     and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
    values (new.assignee_id, new.project_id, 'task_assigned', 'Assigned to you: ' || new.title, 'assigned:' || new.id)
    on conflict do nothing;
  end if;
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['projects','project_members','project_milestones','project_tasks','project_documents'] loop
    execute format('create trigger audit after insert or update or delete on %I for each row execute function app.audit_change()', t);
  end loop;
end $$;
create trigger touch before update on project_milestones for each row execute function app.touch_updated_at();
create trigger touch before update on project_tasks for each row execute function app.touch_updated_at();
create trigger notify after insert or update of assignee_id on project_tasks for each row execute function app.notify_assignee();

-- LI-2027-001. Shares the existing yearly counter, so two people creating at once never collide.
create function app.next_project_code() returns text language plpgsql security definer set search_path to '' as $$
declare v_year smallint := extract(year from app.today()); v_next integer;
begin
  if not app.has_permission('core.projects.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  insert into app_private.code_counters as c (prefix, year, last_value) values ('LI', v_year, 1)
  on conflict (prefix, year) do update set last_value = c.last_value + 1 returning last_value into v_next;
  return format('LI-%s-%s', v_year, case when v_next < 1000 then lpad(v_next::text, 3, '0') else v_next::text end);
end $$;

-- Progress = weighted milestones. A verified milestone counts in full; an open one counts only the share of its
-- linked tasks that are completed. There is no manually typed percentage.
create view project_overview with (security_invoker = true) as
select p.id, p.project_code, p.name, p.site_location, p.region, p.property_type, p.category, p.status, p.stage,
  p.scope_summary, p.built_up_sqft, p.contract_value, p.kickoff_date, p.target_date, p.completed_on, p.is_demo, p.updated_at,
  p.client_id, c.name as client_name, p.project_manager_id, pm.full_name as project_manager_name,
  m.progress, m.planned_progress, m.next_milestone, m.next_milestone_due,
  coalesce(t.open_tasks, 0) as open_tasks, coalesce(t.overdue_tasks, 0) as overdue_tasks,
  coalesce(pay.billed, 0)::numeric(14,2) as payments_scheduled, coalesce(pay.received, 0)::numeric(14,2) as payments_received,
  case when p.status = 'active' then greatest(app.today() - p.target_date, m.milestone_delay, 0) else 0 end as delay_days
from projects p
join clients c on c.id = p.client_id
left join employees pm on pm.id = p.project_manager_id
left join lateral (
  select round(100.0 * sum(ms.weight * case when ms.completed_on is not null then 1 else coalesce(k.done, 0) end) / nullif(sum(ms.weight), 0))::integer as progress,
    round(100.0 * coalesce(sum(ms.weight) filter (where ms.due_date <= app.today()), 0) / nullif(sum(ms.weight), 0))::integer as planned_progress,
    max(app.today() - ms.due_date) filter (where ms.completed_on is null) as milestone_delay,
    (array_agg(ms.title order by ms.due_date nulls last, ms.sort) filter (where ms.completed_on is null))[1] as next_milestone,
    min(ms.due_date) filter (where ms.completed_on is null) as next_milestone_due
  from project_milestones ms
  left join lateral (select count(*) filter (where pt.status = 'completed')::numeric / nullif(count(*), 0) as done
    from project_tasks pt where pt.milestone_id = ms.id and pt.status <> 'cancelled') k on true
  where ms.project_id = p.id and ms.kind = 'programme') m on true
left join lateral (
  select count(*)::integer as open_tasks, (count(*) filter (where pt.due_date < app.today()))::integer as overdue_tasks
  from project_tasks pt where pt.project_id = p.id and pt.status not in ('completed','cancelled')) t on true
left join lateral (
  select sum(ms.amount_due) as billed, sum(ms.amount_received) as received
  from project_milestones ms where ms.project_id = p.id and ms.kind = 'payment') pay on true;

-- Deadline notifications for the signed-in person. Safe to call often: dedupe_key stops repeats.
create function app.refresh_my_notifications() returns void language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id();
begin
  if me is null then return; end if;
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select me, t.project_id, case when t.due_date < app.today() then 'task_overdue' else 'task_due' end,
    case when t.due_date < app.today() then 'Overdue: ' else 'Due soon: ' end || t.title,
    case when t.due_date < app.today() then 'overdue:' else 'due:' end || t.id || ':' || t.due_date
  from public.project_tasks t join public.projects p on p.id = t.project_id
  where t.assignee_id = me and t.status not in ('completed','cancelled') and p.status = 'active' and t.due_date <= app.today() + 3
  on conflict do nothing;
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select me, m.project_id, case m.kind when 'payment' then 'payment_overdue' else 'milestone_overdue' end,
    case m.kind when 'payment' then 'Payment overdue: ' else 'Milestone overdue: ' end || m.title || ' (' || p.project_code || ')',
    'milestone:' || m.id || ':' || m.due_date
  from public.project_milestones m join public.projects p on p.id = m.project_id
  where p.status = 'active' and m.completed_on is null and m.due_date < app.today()
    and (m.kind = 'programme' or m.amount_received < m.amount_due)
    and (p.project_manager_id = me or exists (select from public.employees e where e.id = me and e.role_code in ('admin','management')))
  on conflict do nothing;
end $$;

-- Access ----------------------------------------------------------------------------------------
revoke all on function app.audit_change(), app.notify_assignee(), app.next_project_code(), app.refresh_my_notifications() from public;
grant execute on function app.next_project_code(), app.refresh_my_notifications() to id_cos_app;

do $$ declare t text; begin
  foreach t in array array['project_members','project_milestones','project_tasks','project_documents'] loop
    execute format('alter table %I enable row level security', t);
    execute format('grant select, insert, update on %I to id_cos_app', t);
    execute format('create policy read on %I for select to id_cos_app using ((select app.has_permission(''core.projects.view'')))', t);
    execute format('create policy add on %I for insert to id_cos_app with check ((select app.has_permission(''core.projects.manage'')))', t);
    execute format('create policy edit on %I for update to id_cos_app using ((select app.has_permission(''core.projects.manage'')))', t);
  end loop;
end $$;
alter table notifications enable row level security;
grant select, update (read_at) on notifications to id_cos_app;
create policy read_own on notifications for select to id_cos_app using (employee_id = (select app.current_employee_id()));
create policy mark_own on notifications for update to id_cos_app using (employee_id = (select app.current_employee_id()));
alter table audit_log enable row level security;
grant select on audit_log to id_cos_app;
create policy read on audit_log for select to id_cos_app using ((select app.has_permission('core.projects.view')));
grant select on project_overview to id_cos_app;

-- Supabase grants its API roles access to new public tables by default. This database is server-only.
do $$ declare r text; begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on project_members, project_milestones, project_tasks, project_documents, notifications, audit_log, project_overview from %I', r);
  end loop;
end $$;

-- Open internal access: every working role can update projects. "viewer" stays read-only (office TV, guests).
insert into role_permissions (role_code, permission_code)
select r, 'core.projects.manage' from unnest(array['designer','project_manager','client_contact']) r on conflict do nothing;
