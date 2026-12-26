-- Integrity: closes gaps found in the audit of December 2026.
-- Adds one table, five columns, checks and rules. Rules look only at what a save changes, so records that already break
-- one stay readable and correctable. Replaces two views and three functions with the same columns and signatures.

-- Target completion -------------------------------------------------------------------------------
create table target_moves (
  id bigint generated always as identity primary key,
  project_id uuid not null references projects(id),
  old_target date, new_target date,
  cause delay_cause not null,
  note text,
  moved_by uuid references employees(id),
  created_at timestamptz not null default now());
create index target_moves_project_id_idx on target_moves (project_id, id);
comment on table target_moves is 'Every move of the target completion after the programme was locked. Written by trigger only.';
alter table target_moves enable row level security;
grant select on target_moves to id_cos_app;
create policy read on target_moves for select to id_cos_app using ((select app.has_permission('core.projects.view')));

-- The interface asks for the cause. A script or an older version that gives none is still recorded, and says so.
create function app.track_target() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_cause text := nullif(current_setting('app.delay_cause', true), '');
begin
  insert into public.target_moves (project_id, old_target, new_target, cause, note, moved_by)
  values (new.id, old.target_date, new.target_date, coalesce(v_cause, 'other')::public.delay_cause,
    case when v_cause is null then 'No reason given' else nullif(trim(current_setting('app.delay_note', true)), '') end, app.current_employee_id());
  return null;
end $$;
create trigger track_target after update of target_date on projects for each row
  when (old.programme_locked_at is not null and new.target_date is distinct from old.target_date) execute function app.track_target();

-- Team --------------------------------------------------------------------------------------------
-- Bring existing projects in line first. Nobody is removed.
update project_members m set responsibility = 'Team member' from projects p where p.id = m.project_id and m.responsibility = 'Project manager' and m.employee_id is distinct from p.project_manager_id;
insert into project_members (project_id, employee_id, responsibility) select id, project_manager_id, 'Project manager' from projects where project_manager_id is not null on conflict do nothing;

-- The person who manages the project is the person the team list calls Project manager. On creation the interface adds the row itself.
create function app.sync_manager() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if old.project_manager_id is not null then
    if exists (select from public.project_tasks where project_id = new.id and assignee_id = old.project_manager_id) then
      update public.project_members set responsibility = 'Team member' where project_id = new.id and employee_id = old.project_manager_id and lower(responsibility) = 'project manager';
    else delete from public.project_members where project_id = new.id and employee_id = old.project_manager_id and lower(responsibility) = 'project manager'; end if;
  end if;
  if new.project_manager_id is not null then
    insert into public.project_members (project_id, employee_id, responsibility, added_by) values (new.id, new.project_manager_id, 'Project manager', app.current_employee_id())
    on conflict (project_id, employee_id) do update set responsibility = 'Project manager';
  end if;
  return null;
end $$;
create trigger sync_manager after update of project_manager_id on projects for each row
  when (new.project_manager_id is distinct from old.project_manager_id) execute function app.sync_manager();

-- Work can only be given to somebody who is active and in the same workspace. Checked when the person changes, so an
-- item that belongs to someone who left can still be edited.
create function app.check_person(p_employee uuid, p_demo boolean) returns void language plpgsql security definer set search_path to '' as $$
begin
  if p_employee is not null and not exists (select from public.employees where id = p_employee and is_active and is_demo = p_demo) then
    raise exception 'Choose an active person from this workspace' using errcode = '23514';
  end if;
end $$;
create function app.check_manager() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' or new.project_manager_id is distinct from old.project_manager_id then perform app.check_person(new.project_manager_id, new.is_demo); end if;
  return new;
end $$;
create trigger check_manager before insert or update of project_manager_id on projects for each row execute function app.check_manager();
create function app.check_member() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' or new.employee_id <> old.employee_id then perform app.check_person(new.employee_id, (select is_demo from public.projects where id = new.project_id)); end if;
  return new;
end $$;
create trigger check_member before insert or update of employee_id on project_members for each row execute function app.check_member();

-- Closed projects ---------------------------------------------------------------------------------
-- A project cannot be completed over open work, and a closed project cannot gain open work.
create function app.check_project_close() returns trigger language plpgsql security definer set search_path to '' as $$
declare n integer;
begin
  select (select count(*) from public.project_milestones where project_id = new.id and kind = 'programme' and completed_on is null)
    + (select count(*) from public.project_tasks where project_id = new.id and status not in ('completed','cancelled')) into n;
  if n > 0 then raise exception '% milestones or work items are still open. Close them before completing the project', n using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_close before update of status on projects for each row
  when (new.status = 'completed' and old.status <> 'completed') execute function app.check_project_close();

create function app.check_open_project(p_project uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v_status text;
begin
  -- The lock makes "complete the project" and "add an item" take turns.
  select status::text into v_status from public.projects where id = p_project for share;
  if v_status in ('completed','cancelled') then raise exception 'This project is %. Reopen the project first', v_status using errcode = '23514'; end if;
end $$;

-- Work items and client changes -------------------------------------------------------------------
alter table project_tasks
  add column reversed_at timestamptz, add column reversed_by uuid references employees(id), add column reverse_reason text check (length(reverse_reason) <= 300),
  add constraint project_tasks_reversed_check check (case when reversed_at is null then reversed_by is null and reverse_reason is null
    else reversed_by is not null and length(trim(coalesce(reverse_reason, ''))) >= 3 and change_state is not distinct from 'rejected' and status = 'cancelled' end);
comment on column project_tasks.reversed_at is 'An approved and billed client change that was taken back. Final: a new agreement is a new change request.';
alter table project_milestones
  add column reversed_at timestamptz,
  add constraint project_milestones_reversed_check check (reversed_at is null or (change_id is not null and amount_received = 0));
comment on column project_milestones.reversed_at is 'Kept only because void receipts point here. Counts in no figure.';

create function app.check_task() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_new boolean := tg_op = 'INSERT'; v_billed numeric; v_open boolean := new.status not in ('completed','cancelled'); v_opened boolean;
begin
  if v_new or new.assignee_id is distinct from old.assignee_id then perform app.check_person(new.assignee_id, (select is_demo from public.projects where id = new.project_id)); end if;
  if new.change_state = 'approved' and new.approved_on > app.today() and (v_new or new.approved_on is distinct from old.approved_on) then
    raise exception 'The approval date is in the future' using errcode = '23514';
  end if;
  if not v_new then
    if old.reversed_at is not null and (new.reversed_at, new.reversed_by, new.reverse_reason, new.change_state, new.status, new.change_amount) is distinct from (old.reversed_at, old.reversed_by, old.reverse_reason, old.change_state, old.status, old.change_amount) then
      raise exception 'This change was reversed. Add a new change request instead' using errcode = '23514';
    end if;
    if (new.status = 'cancelled' and old.status <> 'cancelled') or (new.change_state, new.change_amount) is distinct from (old.change_state, old.change_amount) then
      select amount_due into v_billed from public.project_milestones where change_id = new.id and reversed_at is null;
      if found and (new.status = 'cancelled' or new.change_state is distinct from 'approved' or new.change_amount is distinct from v_billed) then
        raise exception 'This approved change is billed as a payment stage of RM%. Reverse the change first', to_char(v_billed, 'FM999,999,999,990.00') using errcode = '23514';
      end if;
    end if;
  end if;
  if new.change_state = 'rejected' and new.status <> 'cancelled' and (v_new or (new.status, new.change_state) is distinct from (old.status, old.change_state)) then
    raise exception 'The client rejected this change. Edit it and change where it stands first' using errcode = '23514';
  end if;
  -- Voiding a delivery may reopen its own item even on a closed project or a verified milestone (depth 2).
  if v_open and pg_trigger_depth() < 2 then
    v_opened := v_new or old.status in ('completed','cancelled');
    if v_opened then perform app.check_open_project(new.project_id); end if;
    if new.milestone_id is not null and (v_opened or new.milestone_id is distinct from old.milestone_id) then
      -- The lock makes "verify the milestone" and "add work to it" take turns.
      perform 1 from public.project_milestones where id = new.milestone_id and project_id = new.project_id for share;
      if exists (select from public.project_milestones where id = new.milestone_id and project_id = new.project_id and completed_on is not null) then
        raise exception 'This milestone is already verified. Reopen the milestone first' using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger check_rules before insert or update on project_tasks for each row execute function app.check_task();

create function app.check_stage() returns trigger language plpgsql security definer set search_path to '' as $$
declare n integer;
begin
  if tg_op = 'INSERT' then
    if new.reversed_at is not null then raise exception 'A new stage cannot be reversed' using errcode = '23514'; end if;
    if new.change_id is not null then
      perform 1 from public.project_tasks where id = new.change_id and change_state = 'approved' and status <> 'cancelled' for share;
      if not found then raise exception 'Only an approved client change can be billed' using errcode = '23514'; end if;
    end if;
    if new.kind = 'programme' and new.completed_on is null then perform app.check_open_project(new.project_id); end if;
    return new;
  end if;
  if new.reversed_at is distinct from old.reversed_at and (old.reversed_at is not null or current_setting('app.reversing', true) is distinct from new.change_id::text) then
    raise exception 'Use Reverse change' using errcode = '23514';
  end if;
  if new.kind = 'programme' then
    if old.completed_on is not null and new.completed_on is not null and (new.completed_on, new.verified_by) is distinct from (old.completed_on, old.verified_by) then
      raise exception 'This milestone is already verified' using errcode = '23514';
    end if;
    if old.completed_on is null and new.completed_on is not null then
      select count(*) into n from public.project_tasks where milestone_id = new.id and status not in ('completed','cancelled');
      if n > 0 then raise exception '% linked work item(s) still open', n using errcode = '23514'; end if;
    end if;
    if old.completed_on is not null and new.completed_on is null then perform app.check_open_project(new.project_id); end if;
  end if;
  return new;
end $$;
create trigger check_stage before insert or update on project_milestones for each row execute function app.check_stage();

create function app.check_receipt_stage() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform 1 from public.project_milestones where id = new.milestone_id for share;
  if exists (select from public.project_milestones where id = new.milestone_id and reversed_at is not null) then raise exception 'This payment stage was reversed' using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_stage before insert on payment_receipts for each row execute function app.check_receipt_stage();

-- The one way to take back an approved change that has been billed. Returns the amount taken back.
create function app.reverse_change(p_project uuid, p_task uuid, p_reason text) returns numeric language plpgsql security definer set search_path to '' as $$
declare v_stage uuid; v_amount numeric;
begin
  if not app.has_permission('core.projects.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why the change is reversed' using errcode = '23514'; end if;
  perform 1 from public.project_tasks where id = p_task and project_id = p_project for update;
  select id, amount_due into v_stage, v_amount from public.project_milestones where change_id = p_task and project_id = p_project and reversed_at is null for update;
  if not found then raise exception 'This change has no payment stage to reverse' using errcode = '23514'; end if;
  if exists (select from public.payment_receipts where milestone_id = v_stage and voided_at is null) then
    raise exception 'The client has already paid towards this change. Void the receipt first, or agree a new change' using errcode = '23514';
  end if;
  if exists (select from public.payment_receipts where milestone_id = v_stage) then
    perform set_config('app.reversing', p_task::text, true);
    update public.project_milestones set reversed_at = now() where id = v_stage;
    perform set_config('app.reversing', '', true);
  else delete from public.project_milestones where id = v_stage; end if;
  update public.project_tasks set change_state = 'rejected', status = 'cancelled', completed_at = null, waiting_for = null,
    reversed_at = now(), reversed_by = app.current_employee_id(), reverse_reason = trim(p_reason) where id = p_task;
  return v_amount;
end $$;

-- Notifications -----------------------------------------------------------------------------------
-- A notice closes when its reason is gone. It stays in the list as read, and comes back if the reason does.
alter table notifications add column closed_at timestamptz;
create index notifications_live_idx on notifications (project_id, kind) where closed_at is null;

create or replace function app.notify_assignee() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and new.assignee_id is not distinct from old.assignee_id then return null; end if;
  update public.notifications set closed_at = now(), read_at = coalesce(read_at, now())
  where project_id = new.project_id and kind = 'task_assigned' and closed_at is null and split_part(dedupe_key, ':', 2) = new.id::text;
  if new.assignee_id is not null and new.assignee_id is distinct from app.current_employee_id() then
    insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
    values (new.assignee_id, new.project_id, 'task_assigned', 'Assigned to you: ' || new.title, 'assigned:' || new.id || ':' || extract(epoch from clock_timestamp())) on conflict do nothing;
  end if;
  return null;
end $$;

create or replace function app.notify_manager() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and new.project_manager_id is not distinct from old.project_manager_id then return null; end if;
  update public.notifications set closed_at = now(), read_at = coalesce(read_at, now()) where project_id = new.id and kind = 'project_assigned' and closed_at is null;
  if new.project_manager_id is not null and new.project_manager_id is distinct from app.current_employee_id() then
    insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
    values (new.project_manager_id, new.id, 'project_assigned', 'You now manage ' || new.name, 'manager:' || new.id || ':' || extract(epoch from clock_timestamp())) on conflict do nothing;
  end if;
  return null;
end $$;

create or replace function app.refresh_my_notifications() returns void language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id();
begin
  if me is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('notices:' || me, 0)); -- two pages opened together take turns
  with wanted as materialized (
    select t.project_id, case when t.due_date < app.today() then 'task_overdue' else 'task_due' end as kind,
      case when t.due_date < app.today() then 'Overdue: ' else 'Due soon: ' end || t.title as title,
      case when t.due_date < app.today() then 'overdue:' else 'due:' end || t.id || ':' || t.due_date as key, t.id as task_id
    from public.project_tasks t join public.projects p on p.id = t.project_id
    where t.assignee_id = me and t.status not in ('completed','cancelled') and p.status = 'active' and t.due_date <= app.today() + 3
    union all
    select m.project_id, 'milestone_overdue', 'Milestone overdue: ' || m.title || ' (' || p.project_code || ')', 'milestone:' || m.id || ':' || m.due_date, null
    from public.project_milestones m join public.projects p on p.id = m.project_id
    where m.kind = 'programme' and p.status = 'active' and m.completed_on is null and m.due_date < app.today()
      and (p.project_manager_id = me or exists (select from public.employees e where e.id = me and e.role_code in ('admin','management')))
    union all
    select m.project_id, case when m.due_date < app.today() then 'payment_overdue' else 'payment_due' end,
      case when m.due_date < app.today() then 'Payment overdue: ' else 'Payment due soon: ' end || m.title || ' (' || p.project_code || ')',
      case when m.due_date < app.today() then 'milestone:' else 'paydue:' end || m.id || ':' || m.due_date, null
    from public.project_milestones m join public.projects p on p.id = m.project_id
    where m.kind = 'payment' and m.reversed_at is null and p.status <> 'cancelled' and m.amount_received < m.amount_due and m.due_date <= app.today() + 3
      and (p.project_manager_id = me or exists (select from public.employees e left join public.departments d on d.id = e.department_id
        where e.id = me and (e.role_code in ('admin','management') or d.name = 'Accounts')))
  ), closed as (
    update public.notifications n set closed_at = now(), read_at = coalesce(n.read_at, now())
    where n.employee_id = me and n.closed_at is null and case
      when n.kind in ('task_due','task_overdue','milestone_overdue','payment_due','payment_overdue') then not exists (select from wanted w where w.key = n.dedupe_key)
      -- One live notice per item: once it is due, the due notice replaces the assignment.
      when n.kind = 'task_assigned' then exists (select from wanted w where w.task_id::text = split_part(n.dedupe_key, ':', 2))
        or not exists (select from public.project_tasks t join public.projects p on p.id = t.project_id
          where t.id::text = split_part(n.dedupe_key, ':', 2) and t.project_id = n.project_id and t.assignee_id = me and t.status not in ('completed','cancelled') and p.status in ('active','on_hold'))
      else false end
  ), reopened as (
    update public.notifications n set closed_at = null, read_at = null from wanted w where n.employee_id = me and n.closed_at is not null and n.dedupe_key = w.key
  )
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select me, w.project_id, w.kind, w.title, w.key from wanted w
  where not exists (select from public.notifications n where n.employee_id = me and n.dedupe_key = w.key) on conflict do nothing;
  -- Old read notices go. One whose reason still stands is kept, or it would come back as new.
  delete from public.notifications where employee_id = me and read_at < now() - interval '90 days' and (closed_at is not null or kind in ('project_assigned','purchase_over'));
end $$;

-- Text limits -------------------------------------------------------------------------------------
-- "not valid" leaves existing rows alone: they are not checked now, only the next time one is saved.
alter table projects
  add constraint projects_scope_length check (length(scope_summary) <= 5000) not valid,
  add constraint projects_location_length check (length(site_location) <= 200) not valid,
  add constraint projects_property_type_length check (length(property_type) <= 200) not valid,
  add constraint projects_hold_note_length check (length(hold_note) <= 200) not valid,
  add constraint projects_drawings_url_length check (length(drawings_url) <= 500) not valid;
alter table clients add constraint clients_phone_length check (length(phone) <= 200) not valid;
alter table project_tasks
  add constraint project_tasks_description_length check (length(description) <= 5000) not valid,
  add constraint project_tasks_approved_by_length check (length(approved_by_client) <= 200) not valid,
  add constraint project_tasks_evidence_length check (length(approval_evidence) <= 500) not valid;
alter table payment_receipts add constraint payment_receipts_void_reason_length check (length(void_reason) <= 300) not valid;

create index audit_log_record_id_idx on audit_log (record_id, id desc);

-- Figures -----------------------------------------------------------------------------------------
-- Same views as before, leaving out reversed stages.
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
  from project_milestones ms where ms.project_id = p.id and ms.kind = 'payment' and ms.reversed_at is null) pay on true;

create or replace view project_costs with (security_invoker = true) as
select p.id, p.project_code, p.name, p.is_demo, p.status, p.stage, p.contract_value, p.client_sst, p.quotation_ref, p.quotation_date, p.budget_locked_at,
  c.changes, r.revenue, coalesce(b.lines, 0) as lines, b.original, b.budget, coalesce(b.committed, 0)::numeric(14,2) as committed, b.forecast,
  coalesce(b.over_lines, 0) as over_lines, coalesce(b.provisional_open, 0) as provisional_open,
  case when b.lines > 0 and r.revenue > 0 then (r.revenue - b.forecast)::numeric(14,2) end as margin,
  case when b.lines > 0 and r.revenue > 0 then round(100 * (r.revenue - b.forecast) / r.revenue, 1) end as margin_pct
from projects p
left join lateral (select coalesce(sum(amount_due), 0)::numeric(14,2) as changes from project_milestones where project_id = p.id and change_id is not null and reversed_at is null) c on true
left join lateral (select (p.contract_value + c.changes - coalesce(p.client_sst, 0))::numeric(14,2) as revenue) r on true
left join lateral (select count(*)::integer as lines, sum(l.original_amount) as original, sum(x.budget) as budget, sum(x.committed) as committed, sum(x.forecast) as forecast,
    (count(*) filter (where x.committed > x.budget))::integer as over_lines, (count(*) filter (where l.provisional and not l.buying_done))::integer as provisional_open
  from project_budget_lines l join budget_line_costs x on x.id = l.id where l.project_id = p.id) b on true
where (select app.can_see_cost());

-- Access ------------------------------------------------------------------------------------------
revoke all on function app.track_target(), app.sync_manager(), app.check_person(uuid, boolean), app.check_manager(), app.check_member(), app.check_project_close(), app.check_open_project(uuid),
  app.check_task(), app.check_stage(), app.check_receipt_stage(), app.reverse_change(uuid, uuid, text) from public;
grant execute on function app.reverse_change(uuid, uuid, text) to id_cos_app;
do $$ declare r text; begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on target_moves, project_overview, project_costs from %I', r);
  end loop;
end $$;
