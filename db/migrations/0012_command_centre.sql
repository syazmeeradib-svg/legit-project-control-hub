-- Command centre: department progress per project, the eight design stages on the existing design tables,
-- the company's own name and project code, and each person's profile picture.

-- Company profile. One row per database, so no company name lives in the code.
create table company_profile (
  id boolean primary key default true check (id),
  display_name text not null check (length(trim(display_name)) between 2 and 60),
  product_name text not null default 'Project Control Hub' check (length(trim(product_name)) between 2 and 60),
  legal_name text check (length(legal_name) <= 160), registration_no text check (length(registration_no) <= 60),
  phone text check (length(phone) <= 60), email text check (length(email) <= 160), address text check (length(address) <= 400),
  project_prefix text not null default 'PRJ' check (project_prefix ~ '^[A-Z]{2,8}$' and project_prefix <> 'DEMO'),
  updated_by uuid references employees(id), updated_at timestamptz not null default now()
);
insert into company_profile (display_name, project_prefix) values ('Legit Interior', 'LEGIT'); -- the first company; edited in Settings
alter table company_profile enable row level security;
create policy read on company_profile for select to id_cos_app using (true);
create policy edit on company_profile for update to id_cos_app using ((select app.has_permission('core.team.manage')));
grant select, update on company_profile to id_cos_app;
create trigger touch before update on company_profile for each row execute function app.touch_updated_at();
create trigger audit after update on company_profile for each row execute function app.audit_change();

-- LEGIT-2027-001. The yearly counter is the one already in use, so changing the prefix never repeats a number.
create or replace function app.next_project_code() returns text language plpgsql security definer set search_path to '' as $$
declare v_year smallint := extract(year from app.today()); v_next integer;
begin
  if not app.has_permission('core.projects.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  insert into app_private.code_counters as c (prefix, year, last_value) values ('LI', v_year, 1)
  on conflict (prefix, year) do update set last_value = c.last_value + 1 returning last_value into v_next;
  return format('%s-%s-%s', (select project_prefix from public.company_profile), v_year, case when v_next < 1000 then lpad(v_next::text, 3, '0') else v_next::text end);
end $$;

-- Profile. A person may change their own name, phone and picture, and nothing else about the account.
alter table employees add column avatar text check (avatar ~ '^b(0[1-9]|1[0-6])$');
create function app.save_my_profile(p_name text, p_phone text, p_avatar text) returns void language sql security definer set search_path to '' as $$
  update public.employees set full_name = p_name, phone = p_phone, avatar = p_avatar where id = app.current_employee_id() and is_active $$;

-- Which department a programme milestone belongs to. The three department figures and the overall figure then come from one programme.
create function app.guess_phase(p_title text) returns text language sql immutable set search_path to '' as $$
  select case when p_title ~* '(design|concept|mood|drawing|authority|submission|permit|render|3d)' then 'design' when p_title ~* '(procure|material|fabricat|order)' then 'procurement' else 'site' end $$;
alter table project_milestones add column phase text check (phase in ('design', 'procurement', 'site'));
alter table project_milestones disable trigger user; -- a label for old rows, not an edit by anyone
update project_milestones set phase = app.guess_phase(title) where kind = 'programme';
alter table project_milestones enable trigger user;
alter table project_milestones add constraint project_milestones_phase_kind check ((kind = 'programme') = (phase is not null));
create function app.set_phase() returns trigger language plpgsql set search_path to '' as $$
begin new.phase := case when new.kind = 'programme' then coalesce(new.phase, app.guess_phase(new.title)) end; return new; end $$;
create trigger set_phase before insert or update of phase on project_milestones for each row execute function app.set_phase();

-- Design stages, in the company's order. The older set stays for any record that used it, but is no longer offered.
alter table design_stage_types add column is_active boolean not null default true, add column output text;
update design_stage_types set is_active = false, sort = sort + 100 where code <> 'site_measurement';
update design_stage_types set output = 'As-built plan, site photos' where code = 'site_measurement';
insert into design_stage_types (code, name, short_name, sort, weight, output) values
  ('concept', 'Design direction and concept presentation', 'Concept', 2, 15, 'Mood board, space planning, material direction'),
  ('scheme', 'Design scheme presentation', 'Scheme', 3, 10, 'Layout, materials and finishes scheme'),
  ('visual_3d', '3D visualisation', '3D', 4, 15, '3D model and renders'),
  ('working_drawing', 'Working drawing', 'Working drawing', 5, 20, 'Floor, ceiling, electrical, furniture and flooring layouts'),
  ('detail_drawing', 'Detail drawing', 'Detail drawing', 6, 15, 'Elevations, joinery details, material schedule'),
  ('development', 'Design development', 'Development', 7, 15, 'Coordinated set with client and site comments closed'),
  ('sign_off', 'Design sign-off', 'Sign-off', 8, 5, 'Client approval of the issued set');

-- Project managers assign designers, as they already assign work.
insert into role_permissions (role_code, permission_code) values ('project_manager', 'design.manage') on conflict do nothing;

create function app.check_design_project() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' or new.lead_designer_id is distinct from old.lead_designer_id then perform app.check_person(new.lead_designer_id, (select is_demo from public.projects where id = new.project_id)); end if;
  if tg_op = 'UPDATE' and new.project_id <> old.project_id then raise exception 'This link cannot change' using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_rules before insert or update on design_projects for each row execute function app.check_design_project();
create trigger audit after insert or update or delete on design_projects for each row execute function app.audit_change();

create function app.notify_designer() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and new.lead_designer_id is not distinct from old.lead_designer_id then return null; end if;
  update public.notifications set closed_at = now(), read_at = coalesce(read_at, now()) where project_id = new.project_id and kind = 'design_assigned' and closed_at is null;
  if new.lead_designer_id is not null then
    insert into public.project_members (project_id, employee_id, responsibility, added_by) values (new.project_id, new.lead_designer_id, 'Designer', app.current_employee_id()) on conflict do nothing;
    if new.lead_designer_id is distinct from app.current_employee_id() then
      insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
      select new.lead_designer_id, new.project_id, 'design_assigned', 'You now lead the design of ' || p.name, 'designer:' || new.project_id || ':' || extract(epoch from clock_timestamp()) from public.projects p where p.id = new.project_id on conflict do nothing;
    end if;
  end if;
  return null;
end $$;
create trigger notify_designer after insert or update of lead_designer_id on design_projects for each row execute function app.notify_designer();

-- Sign-off closes the design, so nothing before it may still be open. The design's own status follows its stages.
create function app.check_design_stage() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and (new.design_project_id <> old.design_project_id or new.stage_code <> old.stage_code) then raise exception 'This link cannot change' using errcode = '23514'; end if;
  perform 1 from public.design_projects where id = new.design_project_id for update; -- two people closing stages take turns
  new.completed_on := case when new.status = 'completed' then coalesce(new.completed_on, app.today()) end;
  if new.stage_code = 'sign_off' and new.status = 'completed' and exists (select from public.design_project_stages where design_project_id = new.design_project_id and stage_code <> 'sign_off' and in_scope and status not in ('completed', 'cancelled')) then
    raise exception 'Complete the earlier design stages before the sign-off' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.stage_code <> 'sign_off' and new.in_scope and new.status not in ('completed', 'cancelled')
     and exists (select from public.design_project_stages where design_project_id = new.design_project_id and stage_code = 'sign_off' and status = 'completed') then
    raise exception 'The design is signed off. Reopen the sign-off first' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger check_rules before insert or update on design_project_stages for each row execute function app.check_design_stage();
create function app.sync_design() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_open integer; v_begun boolean; v_status public.work_status;
begin
  select count(*) filter (where status not in ('completed', 'cancelled')), bool_or(status <> 'not_started') into v_open, v_begun from public.design_project_stages where design_project_id = new.design_project_id and in_scope;
  v_status := case when v_open = 0 then 'completed' when v_begun then 'in_progress' else 'not_started' end;
  update public.design_projects set status = v_status, completed_at = case when v_status = 'completed' then now() end where id = new.design_project_id and status <> v_status and status not in ('on_hold', 'cancelled');
  return null;
end $$;
create trigger sync_design after update on design_project_stages for each row execute function app.sync_design();

-- One row per project for the command centre: three department figures and two warnings, without any price.
-- Design: the design stages once a design is set up, before that the design milestones. Procurement: the budget lines, before that its milestones.
-- A budget line counts half when goods are ordered and the rest as they arrive; subcontract and direct purchases count when issued. Site: its milestones.
create function app.project_signals(p_demo boolean) returns table (project_id uuid, design integer, design_tracked boolean, procurement integer, procurement_tracked boolean, site integer, payment_overdue numeric, late_deliveries integer)
language sql stable security definer set search_path to '' as $$
  with p as (select id from public.projects where is_demo = p_demo and app.has_permission('core.projects.view')),
  ms as (
    select m.project_id, m.phase, round(100.0 * sum(m.weight * case when m.completed_on is not null then 1 else coalesce(k.done, 0) end) / sum(m.weight))::integer as pct
    from public.project_milestones m left join lateral (
      select count(*) filter (where t.status = 'completed')::numeric / nullif(count(*), 0) as done from public.project_tasks t
      where t.milestone_id = m.id and t.status <> 'cancelled' and t.category::text not in ('site_issue', 'change_request', 'permit')) k on true
    where m.kind = 'programme' and m.project_id in (select id from p) group by 1, 2),
  bought as (
    select l.budget_line_id, avg(case when o.kind = 'supply' and o.status = 'issued' then 0.5 + 0.5 * least(coalesce(d.accepted, 0) / l.qty, 1) else 1 end) as share
    from public.purchase_order_lines l join public.purchase_orders o on o.id = l.po_id
    left join lateral (select sum(accepted) as accepted from public.deliveries where line_id = l.id and voided_at is null) d on true
    where o.status in ('issued', 'closed') and not l.is_adjustment and o.project_id in (select id from p) group by 1),
  buy as (
    select b.project_id, round(100.0 * avg(coalesce(x.share, case when b.buying_done then 1 else 0 end)))::integer as pct
    from public.project_budget_lines b left join bought x on x.budget_line_id = b.id where b.project_id in (select id from p) group by 1),
  late as (
    select o.project_id, count(*)::integer as n from public.purchase_orders o
    where o.status = 'issued' and o.kind = 'supply' and o.expected_on < app.today() and o.project_id in (select id from p)
      and exists (select from public.purchase_order_lines l where l.po_id = o.id and not l.is_adjustment and l.qty > (select coalesce(sum(accepted), 0) from public.deliveries d where d.line_id = l.id and d.voided_at is null)) group by 1),
  owed as (
    select m.project_id, sum(m.amount_due - m.amount_received) as amount from public.project_milestones m
    where m.kind = 'payment' and m.reversed_at is null and m.due_date < app.today() and m.amount_received < m.amount_due and m.project_id in (select id from p) group by 1)
  select p.id, coalesce(dp.progress, md.pct), dp.id is not null, coalesce(buy.pct, mp.pct), buy.project_id is not null, ms.pct, coalesce(owed.amount, 0), coalesce(late.n, 0)
  from p left join public.design_project_overview dp on dp.project_id = p.id and dp.status <> 'cancelled'
  left join ms md on md.project_id = p.id and md.phase = 'design' left join ms mp on mp.project_id = p.id and mp.phase = 'procurement' left join ms on ms.project_id = p.id and ms.phase = 'site'
  left join buy on buy.project_id = p.id left join late on late.project_id = p.id left join owed on owed.project_id = p.id $$;

-- The person who deals with the client on this project. The column existed; it had no check that the person is active and in the same workspace.
create function app.check_client_contact() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' or new.client_contact_id is distinct from old.client_contact_id then perform app.check_person(new.client_contact_id, new.is_demo); end if;
  return new;
end $$;
create trigger check_client_contact before insert or update of client_contact_id on projects for each row execute function app.check_client_contact();

revoke all on function app.save_my_profile(text, text, text), app.guess_phase(text), app.set_phase(), app.check_design_project(), app.notify_designer(), app.check_design_stage(), app.sync_design(), app.project_signals(boolean), app.check_client_contact() from public;
grant execute on function app.save_my_profile(text, text, text), app.project_signals(boolean), app.guess_phase(text) to id_cos_app;
