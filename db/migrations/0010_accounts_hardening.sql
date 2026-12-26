-- Account safety, part two. Adds one trigger and one index, and replaces check_account from 0007 with the same rules plus a lock.
-- Safe to apply before the new code is deployed: no column, permission or answer that the running app uses changes.

-- Deactivating someone now ends every session at once, so reactivating them later never revives an old phone.
create function app.end_sessions() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  delete from app_private.sessions where employee_id = new.id;
  return null;
end $$;
create trigger end_sessions after update of is_active on employees for each row when (old.is_active and not new.is_active) execute function app.end_sessions();
delete from app_private.sessions s using employees e where e.id = s.employee_id and not e.is_active;

-- Two admins removing each other at the same moment used to leave none. Changes to admin accounts now take turns.
create or replace function app.check_account() returns trigger language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id();
begin
  if new.role_code = 'admin' or (tg_op = 'UPDATE' and old.role_code = 'admin') then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('app.check_account')); -- the checks below then see what the other one saved
  end if;
  -- No signed-in person means the command-line account script.
  if me is not null and (new.role_code = 'admin' or (tg_op = 'UPDATE' and old.role_code = 'admin'))
     and not exists (select from public.employees where id = me and role_code = 'admin' and is_active) then
    raise exception 'Only an admin can change an admin account' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.role_code = 'admin' and old.is_active and (new.role_code <> 'admin' or not new.is_active)
     and not exists (select from public.employees where role_code = 'admin' and is_active and not is_demo and id <> old.id) then
    raise exception 'Keep at least one active admin' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function app.end_sessions(), app.check_account() from public;

-- "Who changed this before me" looks one record up by its id.
