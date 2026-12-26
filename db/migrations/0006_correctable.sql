-- "Correctable" release: records can be corrected after they are created, and each correction leaves a trace.
-- Adds columns, two tables and rules. Replaces two objects made in 0005: project_overview and refresh_my_notifications.

-- Balances are now calculated from receipts, so an existing balance would have no receipt behind it.
do $$ begin
  if exists (select from project_milestones where amount_received > 0) then raise exception 'Payments already recorded. Convert them to receipts first.'; end if;
end $$;

create type delay_cause as enum ('client','design','material','contractor','building_management','weather','internal_decision','other');
create type change_state as enum ('requested','priced','approved','rejected');
alter type work_category add value 'change_request';
alter type work_category add value 'permit';

-- Projects ----------------------------------------------------------------------------------------
alter table projects
  add column programme_locked_at timestamptz,
  add column programme_locked_by uuid references employees(id),
  add column hold_cause delay_cause,
  add column hold_note text,
  add column drawings_url text check (drawings_url ~* '^https://'),
  add constraint projects_lock_check check ((programme_locked_at is null) = (programme_locked_by is null)),
  add constraint projects_hold_check check (status <> 'on_hold' or hold_cause is not null);
comment on column projects.programme_locked_at is 'Set once. From then on a milestone date can only move with a cause, and the agreed date stays in baseline_due.';

-- Work items --------------------------------------------------------------------------------------
alter table project_tasks
  add column waiting_for delay_cause,
  add column outside_company text check (length(outside_company) <= 160),
  add column change_state change_state,
  add column change_amount numeric(14,2) check (change_amount >= 0),
  add column approved_by_client text,
  add column approved_on date,
  add column approval_evidence text,
  add constraint project_tasks_change_check check ((category::text = 'change_request') = (change_state is not null)),
  add constraint project_tasks_approval_check check (change_state is distinct from 'approved'
    or (change_amount is not null and approved_on is not null and length(trim(coalesce(approved_by_client, ''))) >= 2 and length(trim(coalesce(approval_evidence, ''))) >= 2)),
  add constraint project_tasks_id_project_id_key unique (id, project_id);

-- Milestones and payment stages -------------------------------------------------------------------
alter table project_milestones
  add column baseline_due date,
  add column change_id uuid unique,
  add constraint project_milestones_change_fkey foreign key (change_id, project_id) references project_tasks (id, project_id),
  add constraint project_milestones_change_check check (change_id is null or kind = 'payment');
comment on column project_milestones.change_id is 'The approved client change this payment stage bills for.';

create table milestone_moves (
  id bigint generated always as identity primary key,
  project_id uuid not null references projects(id),
  milestone_id uuid not null,
  old_due date, new_due date,
  cause delay_cause not null,
  note text,
  moved_by uuid references employees(id),
  created_at timestamptz not null default now(),
  foreign key (milestone_id, project_id) references project_milestones (id, project_id));
create index milestone_moves_project_id_idx on milestone_moves (project_id, created_at desc);
comment on table milestone_moves is 'Why a date moved after the programme was locked. Written by trigger only.';

create table payment_receipts (
  id uuid primary key,
  project_id uuid not null references projects(id),
  milestone_id uuid not null,
  amount numeric(14,2) not null check (amount > 0),
  received_on date not null,
  method text not null check (method in ('bank_transfer','cheque','cash','card','other')),
  reference text check (length(reference) <= 80),
  recorded_by uuid not null references employees(id),
  created_at timestamptz not null default now(),
  voided_at timestamptz, voided_by uuid references employees(id), void_reason text,
  foreign key (milestone_id, project_id) references project_milestones (id, project_id),
  check ((voided_at is null) = (voided_by is null)),
  check (voided_at is null or length(trim(coalesce(void_reason, ''))) >= 3));
create index payment_receipts_milestone_id_idx on payment_receipts (milestone_id);
create index payment_receipts_project_id_idx on payment_receipts (project_id, received_on desc);
comment on table payment_receipts is 'One row per payment. The id comes from the form, so sending the same form twice records it once. Mistakes are voided, never deleted.';

-- Rules the database holds, whatever the interface does -------------------------------------------
create function app.check_milestone() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_locked boolean; v_cause text := nullif(current_setting('app.delay_cause', true), '');
begin
  if tg_op = 'INSERT' then
    if new.amount_received > 0 then raise exception 'Record a receipt instead' using errcode = '23514'; end if;
    if new.baseline_due is not null then raise exception 'Agreed dates are set by locking the programme' using errcode = '23514'; end if;
    return new;
  end if;
  -- Only the receipts trigger may change the balance.
  if new.amount_received is distinct from old.amount_received and pg_trigger_depth() < 2 then
    raise exception 'Record a receipt instead' using errcode = '23514';
  end if;
  if new.project_id <> old.project_id or new.kind <> old.kind or new.change_id is distinct from old.change_id then
    raise exception 'This link cannot change' using errcode = '23514';
  end if;
  if new.baseline_due is distinct from old.baseline_due and pg_trigger_depth() < 2 then
    raise exception 'Agreed dates cannot be edited' using errcode = '23514';
  end if;
  if new.kind = 'programme' and new.due_date is distinct from old.due_date then
    select programme_locked_at is not null into v_locked from public.projects where id = new.project_id;
    if v_locked then
      if new.due_date is null then raise exception 'A locked programme needs every date' using errcode = '23514'; end if;
      if v_cause is null then raise exception 'Say why the date moved' using errcode = 'LP001'; end if;
      insert into public.milestone_moves (project_id, milestone_id, old_due, new_due, cause, note, moved_by)
      values (new.project_id, new.id, old.due_date, new.due_date, v_cause::public.delay_cause, nullif(trim(current_setting('app.delay_note', true)), ''), app.current_employee_id());
    end if;
  end if;
  return new;
end $$;
create trigger check_rules before insert or update on project_milestones for each row execute function app.check_milestone();

-- Locking copies every current date to the agreed date. It happens once.
create function app.check_project_lock() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if old.programme_locked_at is not null and (new.programme_locked_at, new.programme_locked_by) is distinct from (old.programme_locked_at, old.programme_locked_by) then
    raise exception 'The programme is already locked' using errcode = '23514';
  end if;
  if old.programme_locked_at is null and new.programme_locked_at is not null then
    if not exists (select from public.project_milestones where project_id = new.id and kind = 'programme')
       or exists (select from public.project_milestones where project_id = new.id and kind = 'programme' and due_date is null) then
      raise exception 'Set every milestone date first' using errcode = '23514';
    end if;
    update public.project_milestones set baseline_due = due_date where project_id = new.id and kind = 'programme';
  end if;
  return new;
end $$;
create trigger check_lock before update on projects for each row execute function app.check_project_lock();

create function app.check_receipt() returns trigger language plpgsql security definer set search_path to '' as $$
declare m record;
begin
  -- Locking the stage makes two receipts sent together take turns.
  select kind into m from public.project_milestones where id = new.milestone_id for update;
  if m.kind is distinct from 'payment' then raise exception 'Not a payment stage' using errcode = '23514'; end if;
  if tg_op = 'INSERT' then
    if new.voided_at is not null then raise exception 'A new receipt cannot be void' using errcode = '23514'; end if;
    if new.received_on > app.today() then raise exception 'Received date is in the future' using errcode = '23514'; end if;
  else
    if old.voided_at is not null or new.voided_at is null
       or (new.id, new.project_id, new.milestone_id, new.amount, new.received_on, new.method, new.reference, new.recorded_by, new.created_at)
          is distinct from (old.id, old.project_id, old.milestone_id, old.amount, old.received_on, old.method, old.reference, old.recorded_by, old.created_at) then
      raise exception 'A receipt can only be voided' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create trigger check_rules before insert or update on payment_receipts for each row execute function app.check_receipt();

create function app.sum_receipts() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  update public.project_milestones set amount_received =
    (select coalesce(sum(amount), 0) from public.payment_receipts where milestone_id = new.milestone_id and voided_at is null)
  where id = new.milestone_id;
  return null;
end $$;
create trigger sum_up after insert or update on payment_receipts for each row execute function app.sum_receipts();
create trigger audit after insert or update on payment_receipts for each row execute function app.audit_change();

create function app.notify_manager() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.project_manager_id is not null and new.project_manager_id is distinct from app.current_employee_id()
     and (tg_op = 'INSERT' or new.project_manager_id is distinct from old.project_manager_id) then
    insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
    values (new.project_manager_id, new.id, 'project_assigned', 'You now manage ' || new.name, 'manager:' || new.id || ':' || app.today()) on conflict do nothing;
  end if;
  return null;
end $$;
create trigger notify_manager after insert or update of project_manager_id on projects for each row execute function app.notify_manager();

-- Overview ----------------------------------------------------------------------------------------
-- New: undated milestones, days moved from the agreed date, verified-only progress. Site issues, client changes and
-- permits no longer pull progress down when somebody logs one. No planned figure until every milestone has a date.
create or replace view project_overview with (security_invoker = true) as
select p.id, p.project_code, p.name, p.site_location, p.region, p.property_type, p.category, p.status, p.stage,
  p.scope_summary, p.built_up_sqft, p.contract_value, p.kickoff_date, p.target_date, p.completed_on, p.is_demo, p.updated_at,
  p.client_id, c.name as client_name, p.project_manager_id, pm.full_name as project_manager_name,
  m.progress, m.planned_progress, m.next_milestone, m.next_milestone_due,
  coalesce(t.open_tasks, 0) as open_tasks, coalesce(t.overdue_tasks, 0) as overdue_tasks,
  coalesce(pay.billed, 0)::numeric(14,2) as payments_scheduled, coalesce(pay.received, 0)::numeric(14,2) as payments_received,
  case when p.status = 'active' then greatest(app.today() - p.target_date, m.milestone_delay, 0) else 0 end as delay_days,
  coalesce(m.milestones, 0) as milestones, coalesce(m.undated, 0) as undated, m.verified_progress, coalesce(m.moved_days, 0) as moved_days,
  p.programme_locked_at, p.programme_locked_by, p.hold_cause, p.hold_note, p.drawings_url,
  coalesce(pay.undated, 0) as payments_undated, coalesce(pay.changes, 0)::numeric(14,2) as payments_changes
from projects p
join clients c on c.id = p.client_id
left join employees pm on pm.id = p.project_manager_id
left join lateral (
  select round(100.0 * sum(ms.weight * case when ms.completed_on is not null then 1 else coalesce(k.done, 0) end) / nullif(sum(ms.weight), 0))::integer as progress,
    case when bool_and(ms.due_date is not null) then
      round(100.0 * coalesce(sum(ms.weight) filter (where ms.due_date <= app.today()), 0) / nullif(sum(ms.weight), 0))::integer end as planned_progress,
    max(app.today() - ms.due_date) filter (where ms.completed_on is null) as milestone_delay,
    (array_agg(ms.title order by ms.due_date nulls last, ms.sort) filter (where ms.completed_on is null))[1] as next_milestone,
    min(ms.due_date) filter (where ms.completed_on is null) as next_milestone_due,
    count(*)::integer as milestones, (count(*) filter (where ms.due_date is null))::integer as undated,
    round(100.0 * coalesce(sum(ms.weight) filter (where ms.completed_on is not null), 0) / nullif(sum(ms.weight), 0))::integer as verified_progress,
    max(ms.due_date - ms.baseline_due)::integer as moved_days
  from project_milestones ms
  left join lateral (select count(*) filter (where pt.status = 'completed')::numeric / nullif(count(*), 0) as done
    from project_tasks pt where pt.milestone_id = ms.id and pt.status <> 'cancelled' and pt.category::text not in ('site_issue','change_request','permit')) k on true
  where ms.project_id = p.id and ms.kind = 'programme') m on true
left join lateral (
  select count(*)::integer as open_tasks, (count(*) filter (where pt.due_date < app.today()))::integer as overdue_tasks
  from project_tasks pt where pt.project_id = p.id and pt.status not in ('completed','cancelled')) t on true
left join lateral (
  select sum(ms.amount_due) as billed, sum(ms.amount_received) as received, sum(ms.amount_due) filter (where ms.change_id is not null) as changes,
    (count(*) filter (where ms.due_date is null and ms.amount_received < ms.amount_due))::integer as undated
  from project_milestones ms where ms.project_id = p.id and ms.kind = 'payment') pay on true;

-- Payment reminders now reach the Accounts department too, start 3 days early, and continue after a project is finished or on hold.
create or replace function app.refresh_my_notifications() returns void language plpgsql security definer set search_path to '' as $$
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
  select me, m.project_id, 'milestone_overdue', 'Milestone overdue: ' || m.title || ' (' || p.project_code || ')', 'milestone:' || m.id || ':' || m.due_date
  from public.project_milestones m join public.projects p on p.id = m.project_id
  where m.kind = 'programme' and p.status = 'active' and m.completed_on is null and m.due_date < app.today()
    and (p.project_manager_id = me or exists (select from public.employees e where e.id = me and e.role_code in ('admin','management')))
  on conflict do nothing;
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select me, m.project_id, case when m.due_date < app.today() then 'payment_overdue' else 'payment_due' end,
    case when m.due_date < app.today() then 'Payment overdue: ' else 'Payment due soon: ' end || m.title || ' (' || p.project_code || ')',
    case when m.due_date < app.today() then 'milestone:' else 'paydue:' end || m.id || ':' || m.due_date
  from public.project_milestones m join public.projects p on p.id = m.project_id
  where m.kind = 'payment' and p.status <> 'cancelled' and m.amount_received < m.amount_due and m.due_date <= app.today() + 3
    and (p.project_manager_id = me or exists (select from public.employees e left join public.departments d on d.id = e.department_id
      where e.id = me and (e.role_code in ('admin','management') or d.name = 'Accounts')))
  on conflict do nothing;
end $$;

-- Access ------------------------------------------------------------------------------------------
revoke all on function app.check_milestone(), app.check_project_lock(), app.check_receipt(), app.sum_receipts(), app.notify_manager() from public;
alter table milestone_moves enable row level security;
alter table payment_receipts enable row level security;
grant select on milestone_moves to id_cos_app;
grant select, insert, update on payment_receipts to id_cos_app;
create policy read on milestone_moves for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy read on payment_receipts for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy add on payment_receipts for insert to id_cos_app with check (recorded_by = (select app.current_employee_id()) and (select app.has_permission('core.projects.manage')));
create policy void on payment_receipts for update to id_cos_app using ((select app.has_permission('core.projects.manage')))
  with check (voided_by = (select app.current_employee_id()) and (select app.has_permission('core.projects.manage')));
-- A wrong stage or milestone can be removed while nothing depends on it. The foreign keys refuse one with receipts, moves or work items.
grant delete on project_milestones to id_cos_app;
create policy remove on project_milestones for delete to id_cos_app using ((select app.has_permission('core.projects.manage')) and change_id is null
  and case kind when 'payment' then true else completed_on is null and exists (select from projects p where p.id = project_id and p.programme_locked_at is null) end);

do $$ declare r text; begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on milestone_moves, payment_receipts, project_overview from %I', r);
  end loop;
end $$;
