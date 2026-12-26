-- Account safety: every account change is recorded, and only an admin can touch an admin.
create function app.check_account() returns trigger language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id();
begin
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
create trigger check_account before insert or update on employees for each row execute function app.check_account();
create trigger audit after insert or update on employees for each row execute function app.audit_change();

-- Password events are written by the server without the password. Nothing here can be read back as a secret.
create function app.audit_password() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and new.password_hash = old.password_hash then return null; end if;
  insert into public.audit_log (record_type, record_id, action, actor_id, new_values)
  values ('password', new.employee_id::text, lower(tg_op), app.current_employee_id(), jsonb_build_object('password', case when new.must_change then 'one-time password issued' else 'changed own password' end));
  return null;
end $$;
create trigger audit after insert or update on app_private.credentials for each row execute function app.audit_password();
revoke all on function app.check_account(), app.audit_password() from public;

-- Project history stays open to everyone who can view projects. Account history is for people who manage the team.
create policy accounts on audit_log as restrictive for select to id_cos_app
  using (record_type not in ('employees','password') or (select app.has_permission('core.team.manage')));
