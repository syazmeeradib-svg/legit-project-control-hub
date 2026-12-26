-- The database login of the web app, with only the rights the app uses. No password is in this file.
-- Creates a NEW login, hub_app, next to the one in use, so nothing changes for the running app until Hyperdrive is pointed at it.
-- Safe to run again. Run after the migrations, as a role that may create roles and act as id_cos_owner. PostgreSQL 16 or newer.
-- How to apply and undo: docs/DEPLOY-CLOUDFLARE.md, "Least-rights login".
begin;

do $$ begin
  if not exists (select from pg_roles where rolname = 'hub_app') then create role hub_app nologin noinherit; end if;
  if pg_has_role('hub_app', 'id_cos_owner', 'member') then raise exception 'hub_app must not be a member of id_cos_owner. Revoke that first.'; end if;
  if not pg_has_role(current_user, 'id_cos_owner', 'set') then raise exception 'Run this as a role that may SET ROLE id_cos_owner.'; end if;
end $$;

-- Business data: only after the app switches to id_cos_app inside a transaction, where row-level security applies. Never directly.
grant id_cos_app to hub_app with inherit false, set true;

set local role id_cos_owner;
grant usage on schema public, app_private to hub_app;

-- Sign-in and sessions: exactly the columns lib/auth.ts and lib/attempts.ts touch.
revoke all on app_private.credentials, app_private.sessions, employees, departments, roles, role_permissions from hub_app;
revoke all (employee_id, password_hash, must_change, failed_attempts, locked_until, updated_at) on app_private.credentials from hub_app;
revoke all (id, full_name, email, phone, job_title, department_id, role_code, is_active, is_demo, avatar) on employees from hub_app;
revoke all on company_profile from hub_app;
grant select (employee_id, password_hash, must_change, failed_attempts, locked_until), insert (employee_id, password_hash, must_change),
  update (password_hash, must_change, failed_attempts, locked_until, updated_at) on app_private.credentials to hub_app;
grant select, insert, delete on app_private.sessions to hub_app;
grant select (id, full_name, email, job_title, department_id, role_code, is_active, is_demo, phone, avatar) on employees to hub_app;
grant select on company_profile to hub_app;
grant select on departments, roles, role_permissions to hub_app;

-- Row-level security applies to hub_app because it owns nothing. It must read these before anyone is signed in.
do $$ declare t text; begin
  foreach t in array array['employees','departments','roles','role_permissions','company_profile'] loop
    execute format('drop policy if exists sign_in on public.%I', t);
    execute format('create policy sign_in on public.%I for select to hub_app using (true)', t);
  end loop;
end $$;

commit;
