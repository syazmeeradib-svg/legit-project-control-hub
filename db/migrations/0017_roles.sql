-- Roles: the Boss decides what each role may do, and can add a role. Everybody can use their own photo.
-- Adds two tables and two columns. Nobody's access changes: every role keeps exactly what it had, and two new permissions say in words what the code used to read from a role's name.
-- Going back: drop the four functions, the policy and the two tables, delete the two new permissions, and put back 0013's is_purchasing and 0012's save_my_profile. A person with a photo goes back to initials first (avatar = null). A role added by the Boss must have no people left in it.

-- One list of everything a role can be allowed to do. `fixed` stays as delivered. `needs` comes along by itself. `not_admin` is money: whoever hands out accounts may not hold it.
create table permissions (
  code text primary key, area text not null, label text not null, note text,
  needs text references permissions(code), fixed boolean not null default false, not_admin boolean not null default false, sort smallint not null
);
insert into permissions (code, area, label, note, needs, fixed, not_admin, sort) values
  ('core.projects.view', 'Projects', 'See projects', 'Every role', null, true, false, 1),
  ('core.projects.manage', 'Projects', 'Edit projects, site work and payment stages', null, null, false, false, 2),
  ('sales.manage', 'Sales', 'Make client quotations', null, null, false, false, 3),
  ('sales.approve', 'Sales', 'Approve client quotations', 'Not their own', 'sales.manage', false, true, 4),
  ('design.view', 'Design', 'See design', 'Every role', null, true, false, 5),
  ('design.contribute', 'Design', 'Work as a designer', 'Shown on the design board', null, false, false, 6),
  ('design.manage', 'Design', 'Plan designs and assign designers', null, null, false, false, 7),
  ('design.review', 'Design', 'Check drawings', 'Not their own', null, false, false, 8),
  ('design.issue', 'Design', 'Issue drawings', null, null, false, false, 9),
  ('design.approve', 'Design', 'Give final approval on drawings', 'Not their own', null, false, false, 10),
  ('cost.view', 'Money', 'See costs, supplier prices and margin', null, null, false, false, 11),
  ('cost.manage', 'Money', 'Make budgets and purchase orders', null, 'cost.view', false, false, 12),
  ('purchase.source', 'Money', 'Collect supplier quotations and recommend one', null, 'cost.manage', false, false, 13),
  ('purchase.review', 'Money', 'Review purchases for Finance', 'Not what they recommended', 'cost.view', false, true, 14),
  ('finance.manage', 'Money', 'Issue invoices, record supplier bills and payments', null, 'cost.view', false, true, 15),
  ('purchase.cover', 'Money', 'Stand in for the Boss on purchases', 'Only on the days the Boss sets', 'cost.view', false, true, 16),
  ('purchase.approve', 'Money', 'Give final approval on purchases and bills', 'The Boss. Use cover when away', 'cost.view', true, true, 17),
  ('core.team.manage', 'System', 'Manage accounts and company details', 'Boss and Admin', null, true, false, 18),
  ('core.roles.manage', 'System', 'Decide what each role may do', 'The Boss', null, true, true, 19);
-- What the code read from the role's name until now.
insert into role_permissions (role_code, permission_code) values ('procurement', 'purchase.source'), ('management', 'core.roles.manage') on conflict do nothing;
alter table role_permissions add foreign key (permission_code) references permissions(code);
alter table roles add column added boolean not null default false, add column updated_at timestamptz not null default now(), add check (length(trim(name)) between 2 and 40);
create unique index roles_name_key on roles (lower(name));
comment on column roles.added is 'Added by the Boss. Only these can be removed.';

create or replace function app.is_purchasing(p_person uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from public.employees e left join public.departments d on d.id = e.department_id where e.id = p_person and e.is_active and e.role_code <> 'viewer'
    and (d.name = 'Admin & Purchasing' or exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'purchase.source'))) $$;

create function app.role_state(p_code text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', r.name, 'may', coalesce((select jsonb_agg(p.permission_code order by p.permission_code) from public.role_permissions p where p.role_code = r.code), '[]')) from public.roles r where r.code = p_code $$;

/* Adds a role (no code) or changes one. Real people only: roles are shared by live and demo data, so nobody can change them from the demo side. */
create function app.save_role(p_code text, p_name text, p_may text[], p_version text) returns text language plpgsql security definer set search_path = '' as $$
declare r public.roles; v_code text := p_code; v_name text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_may text[]; v_old jsonb; v_new jsonb;
begin
  perform app.check_side(false);
  if not app.has_permission('core.roles.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if length(v_name) not between 2 and 40 then raise exception 'Give the role a name of 2 to 40 characters' using errcode = '23514'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('app.roles'));
  if exists (select from public.roles where lower(name) = lower(v_name) and code is distinct from p_code) then raise exception 'Another role already has this name' using errcode = '23514'; end if;
  if p_code is null then
    v_code := 'r_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
    insert into public.roles (code, name, sort, added) values (v_code, v_name, 9, true);
  else
    select * into r from public.roles where code = p_code for update;
    if not found then raise exception 'This role no longer exists' using errcode = 'P0002'; end if;
    if to_char(r.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') is distinct from p_version then raise exception 'Somebody changed this role a moment ago. Close this and open it again' using errcode = '40001'; end if;
    v_old := app.role_state(p_code);
    update public.roles set name = v_name, updated_at = clock_timestamp() where code = p_code;
  end if;
  if v_code not in ('management', 'viewer') then
    -- What was asked for, and whatever that needs.
    with recursive w as (select p.code, p.needs from public.permissions p where p.code = any(coalesce(p_may, '{}')) and not p.fixed union select p.code, p.needs from public.permissions p join w on w.needs = p.code)
    select coalesce(array_agg(distinct code), '{}') into v_may from w;
    if v_code = 'admin' and exists (select from public.permissions where code = any(v_may) and not_admin) then raise exception 'Admin hands out accounts, so it cannot also approve or pay' using errcode = '23514'; end if;
    delete from public.role_permissions x using public.permissions p where x.role_code = v_code and p.code = x.permission_code and not p.fixed and not x.permission_code = any(v_may);
    insert into public.role_permissions (role_code, permission_code) select v_code, unnest(v_may) on conflict do nothing;
    if p_code is null then insert into public.role_permissions (role_code, permission_code) values (v_code, 'core.projects.view'), (v_code, 'design.view') on conflict do nothing; end if;
  end if;
  v_new := app.role_state(v_code);
  if v_old is distinct from v_new then
    insert into public.audit_log (record_type, record_id, action, actor_id, old_values, new_values) values ('roles', v_code, case when p_code is null then 'insert' else 'update' end, app.current_employee_id(), v_old, v_new);
  end if;
  return v_code;
end $$;

create function app.remove_role(p_code text) returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb := app.role_state(p_code);
begin
  perform app.check_side(false);
  if not app.has_permission('core.roles.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('app.roles'));
  if not exists (select from public.roles where code = p_code and added) then raise exception 'Only a role that was added here can be removed' using errcode = '23514'; end if;
  if exists (select from public.employees where role_code = p_code) then raise exception 'People still have this role. Give them another role first' using errcode = '23514'; end if;
  delete from public.role_permissions where role_code = p_code;
  delete from public.roles where code = p_code;
  insert into public.audit_log (record_type, record_id, action, actor_id, old_values) values ('roles', p_code, 'delete', app.current_employee_id(), v_old);
end $$;

-- A person's own photo. The browser makes it a small square first, so a row stays under 60 KB. A new photo gets a new id, so an old copy is never shown.
create table employee_photos (
  id uuid primary key default gen_random_uuid(), employee_id uuid not null unique references employees(id) on delete cascade,
  image bytea not null check (octet_length(image) between 100 and 60000 and substring(image from 1 for 3) = '\xffd8ff'::bytea), created_at timestamptz not null default now()
);
alter table employees drop constraint employees_avatar_check, add constraint employees_avatar_check check (avatar ~ '^(b(0[1-9]|1[0-6])|photo:[0-9a-f-]{36})$');

create function app.save_my_photo(p_image bytea) returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := app.current_employee_id(); v text;
begin
  perform app.check_side(true);
  delete from public.employee_photos where employee_id = me;
  insert into public.employee_photos (employee_id, image) values (me, p_image) returning 'photo:' || id into v;
  update public.employees set avatar = v where id = me and is_active;
  if not found then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  return v;
end $$;

/* As before, and a photo that is no longer used is deleted. */
create or replace function app.save_my_profile(p_name text, p_phone text, p_avatar text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := app.current_employee_id();
begin
  if p_avatar like 'photo:%' and not exists (select from public.employee_photos where employee_id = me and 'photo:' || id = p_avatar) then raise exception 'Choose your photo again' using errcode = '23514'; end if;
  update public.employees set full_name = p_name, phone = p_phone, avatar = p_avatar where id = me and is_active;
  if p_avatar is null or p_avatar not like 'photo:%' then delete from public.employee_photos where employee_id = me; end if;
end $$;

alter table permissions enable row level security; alter table employee_photos enable row level security;
revoke all on permissions, employee_photos from public; grant select on permissions, employee_photos to id_cos_app;
create policy read on permissions for select to id_cos_app using (true);
create policy read on employee_photos for select to id_cos_app using ((select app.current_employee_id()) is not null);
drop policy accounts on audit_log;
create policy accounts on audit_log as restrictive for select to id_cos_app using (record_type not in ('employees','password','roles') or (select app.has_permission('core.team.manage')));
do $$ declare f text; r text; t text; begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('is_purchasing','role_state','save_role','remove_role','save_my_photo','save_my_profile') loop execute format('revoke all on function %s from public', f);
    for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop execute format('revoke all on function %s from %I', f, r); end loop; end loop;
  foreach t in array array['permissions','employee_photos'] loop for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop execute format('revoke all on %I from %I', t, r); end loop; end loop;
end $$;
grant execute on function app.save_role(text, text, text[], text), app.remove_role(text), app.save_my_photo(bytea), app.save_my_profile(text, text, text) to id_cos_app;
