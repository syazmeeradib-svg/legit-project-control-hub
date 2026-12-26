-- Site and files: private file storage, contractor schedule, site checklists, defects with photos, drawing revisions with the client's answer, one handover record.
-- Adds six tables and eighteen columns. Site issues, client changes, quotations and project documents stay in the tables they are in.
-- Files are kept in the database in 512 KB parts, so no paid storage is needed yet. storage_provider says where a file is, so a later move changes one column per file.

insert into role_permissions (role_code, permission_code) values ('project_manager', 'design.review'), ('admin', 'design.review') on conflict do nothing;

/* Tells people once. The previous notice with the same key is closed, so the list shows only what still stands. */
create function app.tell(p_project uuid, p_kind text, p_key text, p_text text, p_people uuid[]) returns void language plpgsql security definer set search_path to '' as $$
begin
  update public.notifications set closed_at = now(), read_at = coalesce(read_at, now()) where project_id = p_project and kind = p_kind and closed_at is null and dedupe_key like p_key || ':%';
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select distinct e.id, p.id, p_kind, p_text || ' (' || p.project_code || ')', p_key || ':' || extract(epoch from clock_timestamp())
  from public.employees e, public.projects p where p.id = p_project and e.id = any(p_people) and e.is_active and (p.is_demo or not e.is_demo) and e.id is distinct from app.current_employee_id() on conflict do nothing;
end $$;
create function app.can_edit_site(p_project uuid) returns void language plpgsql security definer set search_path to '' as $$
begin
  if not app.has_permission('core.projects.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform app.check_side((select is_demo from public.projects where id = p_project));
end $$;

-- Contractors on site ---------------------------------------------------------------------------------
create table site_contractors (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null, is_demo boolean not null default false,
  trade text not null check (length(trim(trade)) between 2 and 60),
  supplier_id uuid, contact text check (length(contact) <= 120), note text check (length(note) <= 500),
  created_by uuid not null references employees(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (id, project_id),
  foreign key (project_id, is_demo) references projects (id, is_demo),
  foreign key (supplier_id, is_demo) references suppliers (id, is_demo));
create unique index site_contractors_trade_key on site_contractors (project_id, lower(trim(trade)));
create index site_contractors_supplier_id_idx on site_contractors (supplier_id) where supplier_id is not null;
comment on table site_contractors is 'One row per trade on a project. No supplier means the company''s own team.';
create table contractor_dates (
  id uuid primary key default gen_random_uuid(),
  contractor_id uuid not null, project_id uuid not null,
  step text not null check (step in ('site_walk','measurement','fabrication','delivery','installation','inspection','handover')), sort smallint not null,
  in_scope boolean not null default true, start_on date, due_on date, done_on date, done_by uuid references employees(id), updated_at timestamptz not null default now(),
  unique (contractor_id, step),
  foreign key (contractor_id, project_id) references site_contractors (id, project_id) on delete cascade,
  check (start_on <= due_on), check ((done_on is null) = (done_by is null)), check (in_scope or done_on is null));
create index contractor_dates_open_idx on contractor_dates (project_id, due_on) where done_on is null and in_scope;

create function app.add_contractor_steps() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  insert into public.contractor_dates (contractor_id, project_id, step, sort) select new.id, new.project_id, s, n from unnest(array['site_walk','measurement','fabrication','delivery','installation','inspection','handover']) with ordinality u(s, n);
  return null;
end $$;
create trigger add_steps after insert on site_contractors for each row execute function app.add_contractor_steps();
create function app.check_contractor() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'DELETE' then
    if exists (select from public.contractor_dates where contractor_id = old.id and done_on is not null) or exists (select from public.defects where contractor_id = old.id) then
      raise exception 'This contractor already has finished steps or defects, so the record stays' using errcode = '23514';
    end if;
    return old;
  end if;
  perform app.check_side((select is_demo from public.projects where id = new.project_id));
  if tg_op = 'UPDATE' and new.project_id <> old.project_id then raise exception 'This link cannot change' using errcode = '23514'; end if;
  perform app.check_open_project(new.project_id);
  return new;
end $$;
create trigger check_contractor before insert or update or delete on site_contractors for each row execute function app.check_contractor();
/* The steps follow each other: installation cannot be finished before delivery. A step the job does not have is marked as not needed. */
create function app.check_contractor_date() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_name text; n integer;
begin
  perform app.check_side((select is_demo from public.projects where id = new.project_id));
  if (new.contractor_id, new.project_id, new.step, new.sort) is distinct from (old.contractor_id, old.project_id, old.step, old.sort) then raise exception 'This link cannot change' using errcode = '23514'; end if;
  perform app.check_open_project(new.project_id);
  if old.done_on is null and new.done_on is not null then
    if new.done_on > app.today() then raise exception 'The day it was finished cannot be in the future' using errcode = '23514'; end if;
    select replace(step, '_', ' ') into v_name from public.contractor_dates where contractor_id = new.contractor_id and sort < new.sort and in_scope and done_on is null order by sort limit 1;
    if found then raise exception 'Finish % first, or mark it as not needed', v_name using errcode = '23514'; end if;
    if new.step = 'handover' then
      select count(*) into n from public.defects where contractor_id = new.contractor_id and status in ('open','fixed');
      if n > 0 then raise exception '% defect(s) of this contractor are still open', n using errcode = '23514'; end if;
    end if;
    new.done_by := app.current_employee_id();
  elsif old.done_on is not null and new.done_on is null then
    select replace(step, '_', ' ') into v_name from public.contractor_dates where contractor_id = new.contractor_id and sort > new.sort and done_on is not null order by sort desc limit 1;
    if found then raise exception 'The later step % is finished. Undo that one first', v_name using errcode = '23514'; end if;
    new.done_by := null;
  end if;
  return new;
end $$;
create trigger check_date before update on contractor_dates for each row execute function app.check_contractor_date();

-- Checklists: before work starts, and before the keys go to the client ----------------------------------
create table site_checks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  list text not null check (list in ('start','handover')),
  label text not null check (length(trim(label)) between 2 and 160), sort smallint not null default 100,
  state text not null default 'open' check (state in ('open','ready','not_needed')), note text check (length(note) <= 300),
  by_id uuid references employees(id), at timestamptz,
  created_by uuid references employees(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((state = 'open') = (at is null)));
create unique index site_checks_label_key on site_checks (project_id, list, lower(trim(label)));
create function app.start_checks(p_project uuid, p_list text) returns void language plpgsql security definer set search_path to '' as $$
begin
  perform app.can_edit_site(p_project); perform app.check_open_project(p_project);
  insert into public.site_checks (project_id, list, label, sort, created_by)
  select p_project, p_list, x.label, x.n, app.current_employee_id() from (select label, n from unnest(case p_list
    when 'start' then array['Renovation permit or building management approval','Renovation deposit paid','Approved drawings issued to site','First materials ordered with a delivery date','Water and electricity ready on site','Keys, access cards and working hours confirmed','Common area protection and neighbours informed','Contractor insurance and worker registration checked']
      || case when (select category::text in ('commercial','retail') from public.projects where id = p_project) then array['BOMBA and local authority submission checked'] else '{}' end
    when 'handover' then array['All rooms cleaned','Electrical, plumbing and air-conditioning tested with the client','Keys and access cards returned','Warranty cards and manuals given','As-built drawings given','Final account agreed with the client','Renovation deposit claimed back'] end) with ordinality u(label, n)) x
  where not exists (select from public.site_checks c where c.project_id = p_project and c.list = p_list) on conflict do nothing;
end $$;
create function app.check_site_check() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform app.check_side((select is_demo from public.projects where id = new.project_id));
  if tg_op = 'UPDATE' and (new.project_id, new.list) is distinct from (old.project_id, old.list) then raise exception 'This link cannot change' using errcode = '23514'; end if;
  if new.list = 'handover' and exists (select from public.handovers where project_id = new.project_id and signed_on is not null) then raise exception 'The handover is signed. Reopen it first' using errcode = '23514'; end if;
  perform app.check_open_project(new.project_id);
  if tg_op = 'INSERT' or new.state <> old.state then new.by_id := case when new.state <> 'open' then app.current_employee_id() end; new.at := case when new.state <> 'open' then now() end; end if;
  return new;
end $$;
create trigger check_row before insert or update on site_checks for each row execute function app.check_site_check();

-- Defects ----------------------------------------------------------------------------------------------
create table defects (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id), no smallint not null,
  title text not null check (length(trim(title)) between 2 and 160), place text check (length(place) <= 120), detail text check (length(detail) <= 1000),
  major boolean not null default false, found_by text not null default 'us' check (found_by in ('us','client')),
  contractor_id uuid, task_id uuid, due_on date,
  status text not null default 'open' check (status in ('open','fixed','closed','cancelled')),
  raised_by uuid not null references employees(id), fixed_by uuid references employees(id), fixed_on date, closed_by uuid references employees(id), closed_on date,
  last_note text check (length(last_note) <= 300), last_note_by uuid references employees(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (id, project_id), unique (project_id, no),
  foreign key (contractor_id, project_id) references site_contractors (id, project_id),
  foreign key (task_id, project_id) references project_tasks (id, project_id),
  check ((status in ('closed','cancelled')) = (closed_on is not null)), check (status not in ('fixed','closed') or fixed_on is not null));
create index defects_open_idx on defects (project_id, due_on) where status in ('open','fixed');
create index defects_contractor_id_idx on defects (contractor_id) where contractor_id is not null;
create index defects_task_id_idx on defects (task_id) where task_id is not null;
comment on table defects is 'Wrong or unfinished work found on site. The status moves only through app.move_defect(). Closing needs a photo taken after the fix. May be raised after completion, during the defect liability period.';
create function app.check_defect() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform app.check_side((select is_demo from public.projects where id = new.project_id));
  if exists (select from public.projects where id = new.project_id and status = 'cancelled') then raise exception 'This project is cancelled' using errcode = '23514'; end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('defects:' || new.project_id, 0));
    select coalesce(max(no), 0) + 1 into new.no from public.defects where project_id = new.project_id;
    new.status := 'open'; new.raised_by := app.current_employee_id();
  elsif new.project_id <> old.project_id or new.no <> old.no then raise exception 'This link cannot change' using errcode = '23514';
  elsif old.status in ('closed','cancelled') and new.status = old.status then raise exception 'This defect is closed. Reopen it first' using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_defect before insert or update on defects for each row execute function app.check_defect();
create function app.after_defect() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform app.tell(new.project_id, 'defect', 'defect:' || new.id, case when new.major then 'Major defect: ' else 'Defect: ' end || new.title, array(select project_manager_id from public.projects where id = new.project_id));
  return null;
end $$;
create trigger after_defect after insert on defects for each row execute function app.after_defect();

-- Handover ---------------------------------------------------------------------------------------------
create table handovers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references projects(id),
  planned_on date, liability_until date, note text check (length(note) <= 1000),
  signed_on date, received_by text check (length(trim(received_by)) between 2 and 160), signed_by uuid references employees(id), minor_open smallint,
  created_by uuid not null references employees(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((signed_on is null) = (received_by is null)), check ((signed_on is null) = (signed_by is null)), check (liability_until > signed_on));
comment on column handovers.liability_until is 'Typed for each project from its contract. The system never assumes a defect liability period.';

create function app.move_defect(p_id uuid, p_to text, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare d public.defects; me uuid := app.current_employee_id(); v_note text := nullif(trim(p_note), ''); v_pm uuid;
begin
  select * into d from public.defects where id = p_id for update;
  if not found then raise exception 'This defect no longer exists' using errcode = '23514'; end if;
  perform app.can_edit_site(d.project_id); select project_manager_id into v_pm from public.projects where id = d.project_id;
  if p_to = 'fixed' and d.status = 'open' then
    update public.defects set status = 'fixed', fixed_on = app.today(), fixed_by = me, last_note = v_note, last_note_by = case when v_note is not null then me end where id = p_id;
    perform app.tell(d.project_id, 'defect', 'defect:' || d.id, 'Fixed, please check: ' || d.title, array[v_pm, d.raised_by]);
  elsif p_to = 'closed' and d.status = 'fixed' then
    if not exists (select from public.project_documents where defect_id = p_id and phase = 'after' and ready_at is not null and removed_at is null) then raise exception 'Add a photo taken after the fix first' using errcode = '23514'; end if;
    update public.defects set status = 'closed', closed_on = app.today(), closed_by = me, last_note = v_note, last_note_by = case when v_note is not null then me end where id = p_id;
    perform app.tell(d.project_id, 'defect', 'defect:' || d.id, '', '{}');
  elsif p_to = 'open' and d.status in ('fixed','closed','cancelled') then
    if v_note is null then raise exception 'Say what is still wrong' using errcode = '23514'; end if;
    if d.contractor_id is not null and d.status <> 'fixed' and exists (select from public.contractor_dates where contractor_id = d.contractor_id and step = 'handover' and done_on is not null) and exists (select from public.projects where id = d.project_id and status in ('active','on_hold')) then
      raise exception 'This contractor has already handed over. Undo that step first' using errcode = '23514'; end if;
    update public.defects set status = 'open', fixed_on = null, fixed_by = null, closed_on = null, closed_by = null, last_note = v_note, last_note_by = me where id = p_id;
    perform app.tell(d.project_id, 'defect', 'defect:' || d.id, 'Not fixed yet: ' || d.title, array[v_pm, d.fixed_by, d.raised_by]);
  elsif p_to = 'cancelled' and d.status in ('open','fixed') then
    if v_note is null then raise exception 'Say why this is not a defect' using errcode = '23514'; end if;
    update public.defects set status = 'cancelled', closed_on = app.today(), closed_by = me, last_note = v_note, last_note_by = me where id = p_id;
    perform app.tell(d.project_id, 'defect', 'defect:' || d.id, '', '{}');
  else raise exception 'Someone has already changed this defect. Load the page again' using errcode = '23514'; end if;
end $$;

create function app.check_handover() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform app.check_side((select is_demo from public.projects where id = new.project_id));
  if tg_op = 'INSERT' then perform app.check_open_project(new.project_id);
  elsif new.project_id <> old.project_id then raise exception 'This link cannot change' using errcode = '23514';
  elsif old.signed_on is not null and new.signed_on is not null then raise exception 'The handover is signed. Reopen it first' using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_handover before insert or update on handovers for each row execute function app.check_handover();
/* Minor defects may stay open and are counted on the record. A major one stops the handover. */
create function app.sign_handover(p_project uuid, p_on date, p_received text, p_until date) returns void language plpgsql security definer set search_path to '' as $$
declare n integer;
begin
  perform app.can_edit_site(p_project); perform 1 from public.projects where id = p_project for update; perform app.check_open_project(p_project);
  if p_on is null or p_on > app.today() then raise exception 'Enter the day the client signed' using errcode = '23514'; end if;
  if length(trim(coalesce(p_received, ''))) < 2 then raise exception 'Enter who received the keys on the client''s side' using errcode = '23514'; end if;
  select count(*) into n from public.defects where project_id = p_project and major and status in ('open','fixed');
  if n > 0 then raise exception '% major defect(s) are still open', n using errcode = '23514'; end if;
  if not exists (select from public.site_checks where project_id = p_project and list = 'handover') then raise exception 'Start the handover checklist first' using errcode = '23514'; end if;
  select count(*) into n from public.site_checks where project_id = p_project and list = 'handover' and state = 'open';
  if n > 0 then raise exception '% handover check(s) are still open', n using errcode = '23514'; end if;
  select count(*) into n from public.defects where project_id = p_project and status in ('open','fixed');
  insert into public.handovers (project_id, signed_on, received_by, signed_by, liability_until, minor_open, created_by) values (p_project, p_on, trim(p_received), app.current_employee_id(), p_until, n, app.current_employee_id())
  on conflict (project_id) do update set signed_on = excluded.signed_on, received_by = excluded.received_by, signed_by = excluded.signed_by, liability_until = coalesce(excluded.liability_until, public.handovers.liability_until), minor_open = excluded.minor_open;
end $$;
create function app.reopen_handover(p_project uuid, p_reason text) returns void language plpgsql security definer set search_path to '' as $$
begin
  perform app.can_edit_site(p_project); perform app.check_open_project(p_project);
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Give the reason' using errcode = '23514'; end if;
  update public.handovers set signed_on = null, received_by = null, signed_by = null, minor_open = null where project_id = p_project and signed_on is not null;
  if not found then raise exception 'This handover is not signed' using errcode = '23514'; end if;
end $$;

-- Files --------------------------------------------------------------------------------------------------
alter table project_documents drop constraint project_documents_storage_provider_check, add constraint project_documents_storage_provider_check check (storage_provider in ('supabase','google_drive','database')),
  add column defect_id uuid, add column phase text check (phase in ('before','after')), add column task_id uuid, add column quote_id uuid references supplier_quotes(id) on delete cascade,
  add column parts smallint, add column ready_at timestamptz, add column removed_at timestamptz, add column removed_by uuid references employees(id),
  add constraint project_documents_id_project_id_key unique (id, project_id),
  add foreign key (defect_id, project_id) references defects (id, project_id), add foreign key (task_id, project_id) references project_tasks (id, project_id),
  add check ((defect_id is null) = (phase is null)), add check (num_nonnulls(defect_id, task_id, quote_id) <= 1);
create index project_documents_defect_id_idx on project_documents (defect_id) where defect_id is not null;
create index project_documents_task_id_idx on project_documents (task_id) where task_id is not null;
create index project_documents_quote_id_idx on project_documents (quote_id) where quote_id is not null;
create table file_parts (
  file_id uuid not null references project_documents(id) on delete cascade, n smallint not null check (n >= 0), data bytea not null, primary key (file_id, n));
alter table file_parts alter column data set storage external; -- photos and PDFs do not get smaller, so the database should not try
comment on table file_parts is 'Part 0 is the small preview of a photo. Parts 1 and up are the file itself, 512 KB each.';

create function app.file_space() returns table (used bigint, room bigint) language sql stable security definer set search_path to '' as $$
  select coalesce(sum(byte_size), 0)::bigint, 300 * 1048576::bigint from public.project_documents where storage_provider = 'database' and removed_at is null $$;
create function app.check_file() returns trigger language plpgsql security definer set search_path to '' as $$
declare s record;
begin
  if new.storage_provider <> 'database' then return new; end if;
  perform app.check_side((select is_demo from public.projects where id = new.project_id));
  delete from public.project_documents where storage_provider = 'database' and ready_at is null and created_at < now() - interval '1 day'; -- uploads that never finished
  if new.byte_size is null or new.byte_size > 10 * 1048576 then raise exception 'A file can be up to 10 MB. Share a larger one as a Google Drive link' using errcode = '23514'; end if;
  if new.mime_type is null or new.mime_type not in ('image/jpeg','image/png','image/webp','application/pdf','image/vnd.dwg') then raise exception 'Use a photo, a PDF or a DWG file' using errcode = '23514'; end if;
  if new.defect_id is not null and new.mime_type not like 'image/%' then raise exception 'Use a photo here' using errcode = '23514'; end if;
  if exists (select from public.defects where id = new.defect_id and status in ('closed','cancelled')) then raise exception 'This defect is closed. Reopen it first' using errcode = '23514'; end if;
  if new.quote_id is not null and not exists (select from public.supplier_quotes where id = new.quote_id and project_id = new.project_id) then raise exception 'This quotation no longer exists' using errcode = '23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('files', 0));
  select * into s from app.file_space();
  if s.used + new.byte_size > s.room then raise exception 'The file storage is full (% MB). Remove files that are no longer needed', s.room / 1048576 using errcode = '23514'; end if;
  new.uploaded_by := app.current_employee_id(); new.storage_ref := new.id::text; new.parts := ceil(new.byte_size / 524288.0); new.ready_at := null; new.removed_at := null; new.removed_by := null; new.version := 1; new.supersedes_id := null;
  return new;
end $$;
create trigger check_file before insert on project_documents for each row execute function app.check_file();
/* Saves one part. Sending the same part twice changes nothing, so a weak signal can simply try again. Returns true once the whole file is here. */
create function app.put_part(p_file uuid, p_n integer, p_data bytea) returns boolean language plpgsql security definer set search_path to '' as $$
declare f public.project_documents; v_size bigint;
begin
  select * into f from public.project_documents where id = p_file and storage_provider = 'database' and removed_at is null for update;
  if not found or f.uploaded_by is distinct from app.current_employee_id() then raise exception 'This upload no longer exists' using errcode = '23514'; end if;
  if f.ready_at is not null then return true; end if;
  if p_n < 0 or p_n > f.parts or length(p_data) = 0 or length(p_data) > (case p_n when 0 then 81920 else 524288 end) then raise exception 'This part of the file does not fit' using errcode = '23514'; end if;
  if p_n > 0 and length(p_data) <> least(524288, f.byte_size - (p_n - 1) * 524288) then raise exception 'This part of the file is not complete' using errcode = '23514'; end if;
  insert into public.file_parts values (p_file, p_n, p_data) on conflict do nothing;
  if (select count(*) from public.file_parts where file_id = p_file and n > 0) < f.parts then return false; end if;
  update public.project_documents set ready_at = now() where id = p_file;
  return true;
end $$;
create function app.remove_file(p_file uuid) returns void language plpgsql security definer set search_path to '' as $$
declare f public.project_documents;
begin
  select * into f from public.project_documents where id = p_file and removed_at is null for update;
  if not found then return; end if;
  perform app.can_edit_site(f.project_id);
  if f.uploaded_by <> app.current_employee_id() and not app.has_permission('design.manage') then raise exception 'Only the person who added it, or a project manager, can remove this file' using errcode = '42501'; end if;
  if exists (select from public.design_revisions where file_id = p_file) then raise exception 'This file is a drawing revision, so it stays' using errcode = '23514'; end if;
  if exists (select from public.defects where id = f.defect_id and status in ('closed','cancelled')) then raise exception 'This photo is proof of a closed defect, so it stays' using errcode = '23514'; end if;
  if exists (select from public.supplier_quotes q join public.purchase_requests r on r.id = q.request_id where q.id = f.quote_id and r.status <> 'open') then raise exception 'This quotation was already sent for approval, so its file stays' using errcode = '23514'; end if;
  if f.folder = 'handover' and exists (select from public.handovers where project_id = f.project_id and signed_on is not null) then raise exception 'The handover is signed, so this file stays' using errcode = '23514'; end if;
  update public.project_documents set removed_at = now(), removed_by = app.current_employee_id() where id = p_file;
  delete from public.file_parts where file_id = p_file;
end $$;

-- Drawings -------------------------------------------------------------------------------------------------
alter table design_revisions alter column file_url drop not null, add column file_id uuid references project_documents(id), add constraint design_revisions_file_check check (num_nonnulls(file_url, file_id) = 1),
  add column client_answer text check (client_answer in ('approved','changes')), add column client_name text check (length(trim(client_name)) between 2 and 160), add column client_on date, add column client_note text check (length(client_note) <= 1000), add column client_noted_by uuid references employees(id),
  add check ((client_answer is null) = (client_name is null)), add check ((client_answer is null) = (client_on is null)), add check (client_answer is distinct from 'changes' or client_note is not null);
create unique index design_revisions_file_id_key on design_revisions (file_id) where file_id is not null;
create or replace function app.check_revision_update() returns trigger language plpgsql security definer set search_path to '' as $$
declare needs_management boolean;
begin
  if (new.deliverable_id, new.revision_no, new.file_url, new.file_id, new.notes, new.submitted_by, new.submitted_at) is distinct from (old.deliverable_id, old.revision_no, old.file_url, old.file_id, old.notes, old.submitted_by, old.submitted_at) then
    raise exception 'A submitted revision cannot be edited' using errcode = '23514';
  end if;
  if (new.client_answer, new.client_name, new.client_on, new.client_note, new.client_noted_by) is distinct from (old.client_answer, old.client_name, old.client_on, old.client_note, old.client_noted_by) and (old.client_answer is not null or new.status <> 'approved') then
    raise exception 'The client''s answer is already recorded, or the drawing is not checked yet' using errcode = '23514';
  end if;
  if new.status in ('pending_management', 'approved') then
    if not exists (select from public.design_reviews where revision_id = new.id and level = 'design' and decision = 'approved') then raise exception 'Design review is missing' using errcode = '23514'; end if;
  end if;
  if new.status = 'approved' then
    select requires_management_approval into needs_management from public.design_deliverables where id = new.deliverable_id;
    if needs_management and not exists (select from public.design_reviews where revision_id = new.id and level = 'management' and decision = 'approved') then raise exception 'Management approval is missing' using errcode = '23514'; end if;
  end if;
  return new;
end $$;

create function app.drawing_project(p_deliverable uuid) returns uuid language sql stable security definer set search_path to '' as $$
  select g.project_id from public.design_deliverables d join public.design_projects g on g.id = d.design_project_id where d.id = p_deliverable $$;
/* A new revision. The file may be one already uploaded here, or a link. */
create function app.submit_drawing(p_id uuid, p_deliverable uuid, p_file uuid, p_url text, p_notes text) returns void language plpgsql security definer set search_path to '' as $$
declare d public.design_deliverables; v_project uuid := app.drawing_project(p_deliverable); v_demo boolean; me uuid := app.current_employee_id();
begin
  if exists (select from public.design_revisions where id = p_id) then return; end if; -- sent twice
  select * into d from public.design_deliverables where id = p_deliverable for update;
  if not found or d.status = 'cancelled' then raise exception 'This drawing no longer exists' using errcode = '23514'; end if;
  if not app.can_edit_deliverable(p_deliverable) then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select is_demo into v_demo from public.projects where id = v_project; perform app.check_side(v_demo); perform app.check_open_project(v_project);
  if exists (select from public.design_revisions where deliverable_id = p_deliverable and status in ('pending_design_review','pending_management')) then raise exception 'Revision % is still being checked', d.current_revision using errcode = '23514'; end if;
  if p_file is not null and not exists (select from public.project_documents where id = p_file and project_id = v_project and folder = 'design_drawings' and ready_at is not null and removed_at is null) then raise exception 'The file has not finished uploading' using errcode = '23514'; end if;
  insert into public.design_revisions (id, deliverable_id, revision_no, file_url, file_id, notes, submitted_by) values (p_id, p_deliverable, d.current_revision + 1, nullif(trim(p_url), ''), p_file, nullif(trim(p_notes), ''), me);
  update public.design_deliverables set current_revision = d.current_revision + 1, status = 'in_review' where id = p_deliverable;
  perform app.tell(v_project, 'drawing', 'drawing:' || p_deliverable, 'Drawing to check: ' || d.title, array(select e.id from public.employees e join public.role_permissions p on p.role_code = e.role_code and p.permission_code = 'design.review' where e.is_demo = v_demo and e.role_code <> 'admin'));
end $$;
create function app.review_drawing(p_revision uuid, p_ok boolean, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare r public.design_revisions; d public.design_deliverables; v_level public.review_level; v_next public.revision_status; v_project uuid; me uuid := app.current_employee_id();
begin
  select * into r from public.design_revisions where id = p_revision for update;
  if not found or r.status not in ('pending_design_review','pending_management') then raise exception 'This revision is not waiting for a check' using errcode = '23514'; end if;
  select * into d from public.design_deliverables where id = r.deliverable_id for update; v_project := app.drawing_project(d.id);
  v_level := case when r.status = 'pending_management' then 'management' else 'design' end;
  if not app.has_permission(case v_level when 'management' then 'design.approve' else 'design.review' end) then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform app.check_side((select is_demo from public.projects where id = v_project));
  if not p_ok and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say what has to change' using errcode = '23514'; end if;
  insert into public.design_reviews (revision_id, level, decision, comments, reviewer_id) values (p_revision, v_level, case when p_ok then 'approved' else 'changes_requested' end::public.review_decision, nullif(trim(p_note), ''), me);
  v_next := case when not p_ok then 'changes_requested' when v_level = 'design' and d.requires_management_approval then 'pending_management' else 'approved' end;
  update public.design_revisions set status = v_next where id = p_revision;
  if v_next <> 'pending_management' then update public.design_deliverables set status = case when p_ok then 'approved' else 'changes_requested' end::public.deliverable_status where id = d.id; end if;
  perform app.tell(v_project, 'drawing', 'drawing:' || d.id, case v_next when 'approved' then 'Checked, ready for the client: ' when 'changes_requested' then 'Drawing needs changes: ' else 'Drawing for your approval: ' end || d.title,
    case when v_next = 'pending_management' then array(select e.id from public.employees e join public.role_permissions p on p.role_code = e.role_code and p.permission_code = 'design.approve' where e.is_demo = (select is_demo from public.projects where id = v_project)) else array[r.submitted_by, d.assignee_id] end);
end $$;
/* What the client said about a checked revision. Once approved, it is the one the site builds from. */
create function app.client_answer(p_revision uuid, p_ok boolean, p_name text, p_on date, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare r public.design_revisions; d public.design_deliverables; v_project uuid;
begin
  select * into r from public.design_revisions where id = p_revision for update;
  if not found or r.status <> 'approved' or r.client_answer is not null then raise exception 'This revision is not waiting for the client' using errcode = '23514'; end if;
  select * into d from public.design_deliverables where id = r.deliverable_id for update; v_project := app.drawing_project(d.id);
  if r.revision_no <> d.current_revision then raise exception 'There is a newer revision' using errcode = '23514'; end if;
  perform app.can_edit_site(v_project);
  if p_on is null or p_on > app.today() or p_on < (r.submitted_at at time zone 'Asia/Kuala_Lumpur')::date then raise exception 'Enter the day the client answered' using errcode = '23514'; end if;
  if not p_ok and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Write what the client wants changed' using errcode = '23514'; end if;
  update public.design_revisions set client_answer = case when p_ok then 'approved' else 'changes' end, client_name = trim(p_name), client_on = p_on, client_note = nullif(trim(p_note), ''), client_noted_by = app.current_employee_id() where id = p_revision;
  if not p_ok then update public.design_deliverables set status = 'changes_requested' where id = d.id; end if;
  perform app.tell(v_project, 'drawing', 'drawing:' || d.id, case when p_ok then 'Client approved: ' else 'Client wants changes: ' end || d.title, array[r.submitted_by, d.assignee_id] || array(select project_manager_id from public.projects where id = v_project));
end $$;

-- Access -----------------------------------------------------------------------------------------------------
do $$ declare t text; r text; f regprocedure; begin
  foreach t in array array['site_contractors','contractor_dates','site_checks','defects','handovers','file_parts'] loop
    execute format('alter table %I enable row level security', t);
    if t not in ('file_parts') then
      execute format('create trigger touch before update on %I for each row execute function app.touch_updated_at()', t);
      execute format('create trigger audit after insert or update or delete on %I for each row execute function app.audit_change()', t);
      execute format('create policy read on %I for select to id_cos_app using ((select app.has_permission(''core.projects.view'')))', t);
    end if;
    for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop execute format('revoke all on %I from %I', t, r); end loop;
  end loop;
  foreach t in array array['site_contractors','contractor_dates','site_checks','defects','handovers'] loop
    execute format('create policy edit on %I for update to id_cos_app using ((select app.has_permission(''core.projects.manage'')))', t);
    if t <> 'contractor_dates' then execute format('create policy add on %I for insert to id_cos_app with check ((select app.has_permission(''core.projects.manage'')))', t); end if;
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('tell','can_edit_site','add_contractor_steps','check_contractor','check_contractor_date','start_checks','check_site_check','check_defect','after_defect','move_defect','check_handover','sign_handover','reopen_handover',
    'file_space','check_file','put_part','remove_file','drawing_project','submit_drawing','review_drawing','client_answer') loop execute format('revoke all on function %s from public', f); end loop;
end $$;
drop trigger audit on contractor_dates;
create trigger audit after update on contractor_dates for each row execute function app.audit_change();
-- Uploading is in the activity list. The field history keeps only what was taken away.
drop trigger audit on project_documents;
create trigger audit after update on project_documents for each row when (old.removed_at is distinct from new.removed_at) execute function app.audit_change();
create trigger audit_delete after delete on project_documents for each row when (old.ready_at is not null) execute function app.audit_change();

create policy remove on site_contractors for delete to id_cos_app using ((select app.has_permission('core.projects.manage')));
grant select on site_contractors, contractor_dates, site_checks, defects, handovers, file_parts to id_cos_app;
grant insert (id, project_id, is_demo, trade, supplier_id, contact, note, created_by), update (trade, supplier_id, contact, note), delete on site_contractors to id_cos_app;
grant update (in_scope, start_on, due_on, done_on, done_by) on contractor_dates to id_cos_app;
grant insert (id, project_id, list, label, created_by), update (state, note) on site_checks to id_cos_app;
grant insert (id, project_id, title, place, detail, major, found_by, contractor_id, task_id, due_on, raised_by), update (title, place, detail, major, found_by, contractor_id, due_on) on defects to id_cos_app;
grant insert (project_id, planned_on, liability_until, note, created_by), update (planned_on, liability_until, note) on handovers to id_cos_app;
revoke update on project_documents from id_cos_app; -- nothing used it; a file is only added or removed
-- Prices and contracts stay with the people who may see costs, and with whoever added the file.
alter policy read on project_documents using ((select app.has_permission('core.projects.view')) and ((quote_id is null and folder not in ('quotation_contract','payment_documents')) or (select app.can_see_cost()) or uploaded_by = (select app.current_employee_id())));
alter policy add on project_documents with check ((select app.has_permission('core.projects.manage')) and uploaded_by = (select app.current_employee_id()) and (quote_id is null or (select app.can_buy())));
create policy read on file_parts for select to id_cos_app using (exists (select from project_documents d where d.id = file_id and d.removed_at is null));
alter policy costs on audit_log using ((record_type not in ('project_budget_lines','purchase_order_lines','supplier_quotes','supplier_quote_lines') and not (record_type = 'project_documents' and (coalesce(new_values, old_values) ->> 'quote_id' is not null or coalesce(old_values, new_values) ->> 'quote_id' is not null))) or (select app.can_see_cost()));
grant execute on function app.start_checks(uuid, text), app.move_defect(uuid, text, text), app.sign_handover(uuid, date, text, date), app.reopen_handover(uuid, text), app.file_space(), app.put_part(uuid, integer, bytea), app.remove_file(uuid),
  app.submit_drawing(uuid, uuid, uuid, text, text), app.review_drawing(uuid, boolean, text), app.client_answer(uuid, boolean, text, date, text) to id_cos_app;

-- Same as before, plus the two kinds for site.
create or replace function app.refresh_my_notifications() returns void language plpgsql security definer set search_path to '' as $function$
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
    union all -- the next open step of each contractor, for the project manager
    select s.project_id, case when s.due_on < app.today() then 'site_overdue' else 'site_due' end, case when s.due_on < app.today() then 'Contractor late: ' else 'Contractor due soon: ' end || s.trade || ', ' || replace(s.step, '_', ' ') || ' (' || p.project_code || ')', 'step:' || s.id || ':' || s.due_on || case when s.due_on < app.today() then ':late' else '' end, null
    from (select distinct on (x.contractor_id) x.id, x.project_id, x.step, x.due_on, c.trade from public.contractor_dates x join public.site_contractors c on c.id = x.contractor_id where x.in_scope and x.done_on is null order by x.contractor_id, x.sort) s join public.projects p on p.id = s.project_id
    where p.status = 'active' and s.due_on <= app.today() + 3 and p.project_manager_id = me
    union all
    select d.project_id, 'defect_overdue', 'Defect late: ' || d.title || ' (' || p.project_code || ')', 'defectlate:' || d.id || ':' || d.due_on, null
    from public.defects d join public.projects p on p.id = d.project_id where d.status = 'open' and d.due_on < app.today() and p.status <> 'cancelled' and p.project_manager_id = me
  ), closed as (
    update public.notifications n set closed_at = now(), read_at = coalesce(n.read_at, now())
    where n.employee_id = me and n.closed_at is null and case
      when n.kind in ('task_due','task_overdue','milestone_overdue','payment_due','payment_overdue','site_due','site_overdue','defect_overdue') then not exists (select from wanted w where w.key = n.dedupe_key)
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
end $function$;
