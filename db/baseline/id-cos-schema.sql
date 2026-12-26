-- LOCAL DEVELOPMENT AND TESTS ONLY. Never run against the live project.
-- Replica of the existing "id-cos" Supabase schema (its migrations 0001-0004), rebuilt by reading the
-- live catalogue on 2026-12-26. The original migration files belong to the existing application.
create schema app; create schema app_private;
grant usage on schema app to id_cos_app;
grant usage on schema public to id_cos_app;

create type region as enum ('klang_valley','southern');
create type project_status as enum ('active','on_hold','completed','cancelled');
create type design_type as enum ('project','pre_sales');
create type priority as enum ('low','normal','high','urgent');
create type work_status as enum ('not_started','in_progress','on_hold','completed','cancelled');
create type deliverable_kind as enum ('drawing_2d','model_3d','render_3d','board','document');
create type deliverable_status as enum ('not_started','in_progress','in_review','changes_requested','approved','on_hold','cancelled');

create type recipient_type as enum ('client','site','contractor','supplier','authority');
create type review_decision as enum ('approved','changes_requested');
create type review_level as enum ('design','management');
create type revision_status as enum ('pending_design_review','pending_management','approved','changes_requested');
create type selection_kind as enum ('material','furniture','lighting','fitting');
create type selection_status as enum ('proposed','shortlisted','approved','rejected');
create type transmittal_purpose as enum ('for_information','for_approval','for_construction');

create table app_private.migrations (name text primary key, applied_at timestamptz not null default now());
create table app_private.code_counters (prefix text, year smallint, last_value integer not null, primary key (prefix, year));

create table roles (code text primary key, name text not null, sort smallint not null);
create table role_permissions (role_code text references roles(code), permission_code text, primary key (role_code, permission_code));
create table departments (id uuid primary key default gen_random_uuid(), name text not null unique);
create table employees (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) between 2 and 120),
  email text not null unique check (email = lower(email)),
  phone text, job_title text,
  department_id uuid references departments(id),
  role_code text not null references roles(code),
  design_capacity smallint not null default 5 check (design_capacity between 1 and 50),
  is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table app_private.credentials (
  employee_id uuid primary key references employees(id), password_hash text not null,
  must_change boolean not null default true, failed_attempts smallint not null default 0,
  locked_until timestamptz, updated_at timestamptz not null default now());
create table app_private.sessions (
  token_hash text primary key, employee_id uuid not null references employees(id),
  created_at timestamptz not null default now(), expires_at timestamptz not null);
create index on app_private.sessions (employee_id);
create table clients (
  id uuid primary key default gen_random_uuid(), client_code text not null unique,
  name text not null check (length(trim(name)) between 2 and 160), phone text, email text,
  created_by uuid references employees(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table projects (
  id uuid primary key default gen_random_uuid(), project_code text not null unique,
  client_id uuid not null references clients(id),
  name text not null check (length(trim(name)) between 2 and 160),
  site_location text not null, region region not null, property_type text, scope_summary text,
  built_up_sqft integer check (built_up_sqft > 0), status project_status not null default 'active',
  project_manager_id uuid references employees(id), client_contact_id uuid references employees(id),
  kickoff_date date, created_by uuid references employees(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index on projects (client_id); create index on projects (project_manager_id);
create table activity_log (
  id bigint generated always as identity primary key, module text not null,
  project_id uuid references projects(id), actor_id uuid not null references employees(id),
  action text not null, summary text not null, created_at timestamptz not null default now());
create table design_stage_types (
  code text not null,
  name text not null,
  short_name text not null,
  sort smallint not null,
  weight smallint not null);
create table design_projects (
  id uuid not null default gen_random_uuid(),
  project_id uuid not null,
  design_type design_type not null default 'project'::design_type,
  concept text,
  priority priority not null default 'normal'::priority,
  status work_status not null default 'not_started'::work_status,
  lead_designer_id uuid,
  design_start date,
  design_due date,
  crit_review_date date,
  follow_up_action text,
  completed_at timestamp with time zone,
  archived_at timestamp with time zone,
  created_by uuid,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now());
create table design_project_stages (
  id uuid not null default gen_random_uuid(),
  design_project_id uuid not null,
  stage_code text not null,
  in_scope boolean not null default true,
  status work_status not null default 'not_started'::work_status,
  due_date date,
  completed_on date,
  updated_at timestamp with time zone not null default now());
create table design_deliverables (
  id uuid not null default gen_random_uuid(),
  design_project_id uuid not null,
  stage_code text not null,
  kind deliverable_kind not null,
  title text not null,
  area text,
  drawing_no text,
  is_technical boolean not null default false,
  requires_management_approval boolean not null default true,
  assignee_id uuid,
  due_date date,
  status deliverable_status not null default 'not_started'::deliverable_status,
  current_revision smallint not null default 0,
  created_by uuid,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now());
create table design_revisions (
  id uuid not null default gen_random_uuid(),
  deliverable_id uuid not null,
  revision_no smallint not null,
  file_url text not null,
  notes text,
  status revision_status not null default 'pending_design_review'::revision_status,
  submitted_by uuid not null,
  submitted_at timestamp with time zone not null default now());
create table design_reviews (
  id uuid not null default gen_random_uuid(),
  revision_id uuid not null,
  level review_level not null,
  decision review_decision not null,
  comments text,
  reviewer_id uuid not null,
  reviewed_at timestamp with time zone not null default now());
create table design_selections (
  id uuid not null default gen_random_uuid(),
  design_project_id uuid not null,
  kind selection_kind not null,
  area text not null,
  item_name text not null,
  supplier_name text,
  product_code text,
  finish text,
  dimensions text,
  quantity numeric(12,2),
  unit text,
  reference_url text,
  notes text,
  status selection_status not null default 'proposed'::selection_status,
  decided_by uuid,
  decided_at timestamp with time zone,
  created_by uuid,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now());
create table design_activities (
  id uuid not null default gen_random_uuid(),
  design_project_id uuid not null,
  title text not null,
  activity_date date,
  assignee_id uuid,
  status work_status not null default 'not_started'::work_status,
  created_by uuid,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now());
create table design_transmittals (
  id uuid not null default gen_random_uuid(),
  transmittal_no text not null,
  design_project_id uuid not null,
  recipient_type recipient_type not null,
  recipient_name text not null,
  purpose transmittal_purpose not null,
  notes text,
  issued_by uuid not null,
  issued_at timestamp with time zone not null default now());
create table design_transmittal_items (
  transmittal_id uuid not null,
  revision_id uuid not null);
alter table design_project_stages add constraint design_project_stages_design_project_id_stage_code_key UNIQUE (design_project_id, stage_code);
alter table design_projects add constraint design_projects_project_id_key UNIQUE (project_id);
alter table design_reviews add constraint design_reviews_revision_id_level_key UNIQUE (revision_id, level);
alter table design_revisions add constraint design_revisions_deliverable_id_revision_no_key UNIQUE (deliverable_id, revision_no);
alter table design_stage_types add constraint design_stage_types_sort_key UNIQUE (sort);
alter table design_transmittals add constraint design_transmittals_transmittal_no_key UNIQUE (transmittal_no);
alter table design_activities add constraint design_activities_pkey PRIMARY KEY (id);
alter table design_deliverables add constraint design_deliverables_pkey PRIMARY KEY (id);
alter table design_project_stages add constraint design_project_stages_pkey PRIMARY KEY (id);
alter table design_projects add constraint design_projects_pkey PRIMARY KEY (id);
alter table design_reviews add constraint design_reviews_pkey PRIMARY KEY (id);
alter table design_revisions add constraint design_revisions_pkey PRIMARY KEY (id);
alter table design_selections add constraint design_selections_pkey PRIMARY KEY (id);
alter table design_stage_types add constraint design_stage_types_pkey PRIMARY KEY (code);
alter table design_transmittal_items add constraint design_transmittal_items_pkey PRIMARY KEY (transmittal_id, revision_id);
alter table design_transmittals add constraint design_transmittals_pkey PRIMARY KEY (id);
alter table design_activities add constraint design_activities_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES employees(id);
alter table design_activities add constraint design_activities_created_by_fkey FOREIGN KEY (created_by) REFERENCES employees(id);
alter table design_activities add constraint design_activities_design_project_id_fkey FOREIGN KEY (design_project_id) REFERENCES design_projects(id);
alter table design_deliverables add constraint design_deliverables_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES employees(id);
alter table design_deliverables add constraint design_deliverables_created_by_fkey FOREIGN KEY (created_by) REFERENCES employees(id);
alter table design_deliverables add constraint design_deliverables_design_project_id_stage_code_fkey FOREIGN KEY (design_project_id, stage_code) REFERENCES design_project_stages(design_project_id, stage_code);
alter table design_project_stages add constraint design_project_stages_design_project_id_fkey FOREIGN KEY (design_project_id) REFERENCES design_projects(id);
alter table design_project_stages add constraint design_project_stages_stage_code_fkey FOREIGN KEY (stage_code) REFERENCES design_stage_types(code);
alter table design_projects add constraint design_projects_created_by_fkey FOREIGN KEY (created_by) REFERENCES employees(id);
alter table design_projects add constraint design_projects_lead_designer_id_fkey FOREIGN KEY (lead_designer_id) REFERENCES employees(id);
alter table design_projects add constraint design_projects_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id);
alter table design_reviews add constraint design_reviews_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES employees(id);
alter table design_reviews add constraint design_reviews_revision_id_fkey FOREIGN KEY (revision_id) REFERENCES design_revisions(id);
alter table design_revisions add constraint design_revisions_deliverable_id_fkey FOREIGN KEY (deliverable_id) REFERENCES design_deliverables(id);
alter table design_revisions add constraint design_revisions_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES employees(id);
alter table design_selections add constraint design_selections_created_by_fkey FOREIGN KEY (created_by) REFERENCES employees(id);
alter table design_selections add constraint design_selections_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES employees(id);
alter table design_selections add constraint design_selections_design_project_id_fkey FOREIGN KEY (design_project_id) REFERENCES design_projects(id);
alter table design_transmittal_items add constraint design_transmittal_items_revision_id_fkey FOREIGN KEY (revision_id) REFERENCES design_revisions(id);
alter table design_transmittal_items add constraint design_transmittal_items_transmittal_id_fkey FOREIGN KEY (transmittal_id) REFERENCES design_transmittals(id);
alter table design_transmittals add constraint design_transmittals_design_project_id_fkey FOREIGN KEY (design_project_id) REFERENCES design_projects(id);
alter table design_transmittals add constraint design_transmittals_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES employees(id);
alter table design_activities add constraint design_activities_title_check CHECK (((length(TRIM(BOTH FROM title)) >= 2) AND (length(TRIM(BOTH FROM title)) <= 200)));
alter table design_deliverables add constraint design_deliverables_title_check CHECK (((length(TRIM(BOTH FROM title)) >= 2) AND (length(TRIM(BOTH FROM title)) <= 160)));
alter table design_projects add constraint design_projects_check CHECK (((design_due IS NULL) OR (design_start IS NULL) OR (design_due >= design_start)));
alter table design_projects add constraint design_projects_check1 CHECK (((status = 'completed'::work_status) = (completed_at IS NOT NULL)));
alter table design_projects add constraint design_projects_check2 CHECK (((archived_at IS NULL) OR (status = ANY (ARRAY['completed'::work_status, 'cancelled'::work_status]))));
alter table design_reviews add constraint design_reviews_check CHECK (((decision = 'approved'::review_decision) OR (length(TRIM(BOTH FROM COALESCE(comments, ''::text))) > 0)));
alter table design_revisions add constraint design_revisions_file_url_check CHECK ((file_url ~* '^https?://'::text));
alter table design_revisions add constraint design_revisions_revision_no_check CHECK ((revision_no > 0));
alter table design_selections add constraint design_selections_item_name_check CHECK (((length(TRIM(BOTH FROM item_name)) >= 2) AND (length(TRIM(BOTH FROM item_name)) <= 160)));
alter table design_selections add constraint design_selections_quantity_check CHECK ((quantity > (0)::numeric));
alter table design_selections add constraint design_selections_reference_url_check CHECK ((reference_url ~* '^https?://'::text));
alter table design_stage_types add constraint design_stage_types_weight_check CHECK ((weight > 0));
alter table design_transmittals add constraint design_transmittals_recipient_name_check CHECK (((length(TRIM(BOTH FROM recipient_name)) >= 2) AND (length(TRIM(BOTH FROM recipient_name)) <= 160)));
CREATE INDEX design_deliverables_assignee_id_idx ON public.design_deliverables USING btree (assignee_id);
CREATE INDEX design_selections_design_project_id_idx ON public.design_selections USING btree (design_project_id);
CREATE INDEX design_projects_lead_designer_id_idx ON public.design_projects USING btree (lead_designer_id);
CREATE INDEX design_revisions_status_idx ON public.design_revisions USING btree (status);
CREATE INDEX design_transmittals_design_project_id_idx ON public.design_transmittals USING btree (design_project_id);
CREATE INDEX design_projects_status_idx ON public.design_projects USING btree (status) WHERE (archived_at IS NULL);
CREATE INDEX design_deliverables_design_project_id_idx ON public.design_deliverables USING btree (design_project_id);
CREATE INDEX design_activities_design_project_id_idx ON public.design_activities USING btree (design_project_id);
CREATE UNIQUE INDEX design_deliverables_drawing_no ON public.design_deliverables USING btree (design_project_id, lower(drawing_no));
CREATE INDEX activity_log_module_created_at_idx ON public.activity_log USING btree (module, created_at DESC);
CREATE INDEX activity_log_project_id_created_at_idx ON public.activity_log USING btree (project_id, created_at DESC);

CREATE OR REPLACE FUNCTION app.next_code(p_prefix text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_year smallint := extract(year from app.today());
  v_next integer;
begin
  if app.current_employee_id() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  insert into app_private.code_counters as c (prefix, year, last_value)
  values (p_prefix, v_year, 1)
  on conflict (prefix, year) do update set last_value = c.last_value + 1
  returning last_value into v_next;
  return format('%s-%s-%s', p_prefix, v_year, lpad(v_next::text, 4, '0'));
end
$function$
;
CREATE OR REPLACE FUNCTION app.today()
 RETURNS date
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select (now() at time zone 'Asia/Kuala_Lumpur')::date $function$
;
CREATE OR REPLACE FUNCTION app.current_employee_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select nullif(current_setting('app.employee_id', true), '')::uuid $function$
;
CREATE OR REPLACE FUNCTION app.has_permission(p text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.employees e
    join public.role_permissions rp on rp.role_code = e.role_code
    where e.id = app.current_employee_id() and e.is_active and rp.permission_code = p
  )
$function$
;
CREATE OR REPLACE FUNCTION app.touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ begin new.updated_at := now(); return new; end $function$
;
CREATE OR REPLACE FUNCTION app.keep_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.project_code is distinct from old.project_code then
    raise exception 'Project code cannot be changed' using errcode = '23514';
  end if;
  return new;
end
$function$
;
create trigger touch before update on employees for each row execute function app.touch_updated_at();
create trigger touch before update on clients for each row execute function app.touch_updated_at();
create trigger touch before update on projects for each row execute function app.touch_updated_at();
create trigger keep_code before update on projects for each row execute function app.keep_code();
CREATE OR REPLACE FUNCTION app.can_edit_design(p_design_project_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app.has_permission('design.manage') or (
    app.has_permission('design.contribute') and (
      exists (select from public.design_projects dp
              where dp.id = p_design_project_id and dp.lead_designer_id = app.current_employee_id())
      or exists (select from public.design_deliverables d
                 where d.design_project_id = p_design_project_id and d.assignee_id = app.current_employee_id()
                   and d.status <> 'cancelled')
    ))
$function$
;
CREATE OR REPLACE FUNCTION app.can_edit_deliverable(p_deliverable_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select app.can_edit_design((select design_project_id from public.design_deliverables where id = p_deliverable_id)) $function$
;
CREATE OR REPLACE FUNCTION app.check_deliverable_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status = 'approved' and not exists (
    select from public.design_revisions
    where deliverable_id = new.id and revision_no = new.current_revision and status = 'approved') then
    raise exception 'The current revision is not approved' using errcode = '23514';
  end if;
  if new.design_project_id <> old.design_project_id then
    raise exception 'A drawing cannot move to another project' using errcode = '23514';
  end if;
  -- Once submitted, the approval route is fixed: a designer cannot switch management approval off.
  if new.requires_management_approval <> old.requires_management_approval
     and not app.has_permission('design.manage') then
    raise exception 'Only a design manager can change the approval route' using errcode = '42501';
  end if;
  return new;
end
$function$
;
CREATE OR REPLACE FUNCTION app.check_design_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record;
begin
  select status, submitted_by into r from public.design_revisions where id = new.revision_id for update;
  if r.submitted_by = new.reviewer_id then
    raise exception 'You cannot review your own submission' using errcode = '42501';
  end if;
  if (new.level = 'design' and r.status <> 'pending_design_review')
     or (new.level = 'management' and r.status <> 'pending_management') then
    raise exception 'This revision is not waiting for this review' using errcode = '23514';
  end if;
  return new;
end
$function$
;
CREATE OR REPLACE FUNCTION app.check_revision_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare needs_management boolean;
begin
  if (new.deliverable_id, new.revision_no, new.file_url, new.notes, new.submitted_by, new.submitted_at)
     is distinct from
     (old.deliverable_id, old.revision_no, old.file_url, old.notes, old.submitted_by, old.submitted_at) then
    raise exception 'A submitted revision cannot be edited' using errcode = '23514';
  end if;
  if new.status in ('pending_management', 'approved') then
    if not exists (select from public.design_reviews
                   where revision_id = new.id and level = 'design' and decision = 'approved') then
      raise exception 'Design review is missing' using errcode = '23514';
    end if;
  end if;
  if new.status = 'approved' then
    select requires_management_approval into needs_management
    from public.design_deliverables where id = new.deliverable_id;
    if needs_management and not exists (select from public.design_reviews
                   where revision_id = new.id and level = 'management' and decision = 'approved') then
      raise exception 'Management approval is missing' using errcode = '23514';
    end if;
  end if;
  return new;
end
$function$
;
CREATE OR REPLACE FUNCTION app.start_design_work(p_design_project_id uuid, p_stage_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app.can_edit_design(p_design_project_id) then
    raise exception 'You do not have permission to do this' using errcode = '42501';
  end if;
  update public.design_project_stages set status = 'in_progress', completed_on = null
  where design_project_id = p_design_project_id and stage_code = p_stage_code and status in ('not_started', 'completed');
  update public.design_projects set status = 'in_progress', design_start = coalesce(design_start, least(app.today(), design_due))
  where id = p_design_project_id and status = 'not_started';
end
$function$
;
CREATE TRIGGER touch BEFORE UPDATE ON public.design_projects FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON public.design_project_stages FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON public.design_deliverables FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON public.design_selections FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON public.design_activities FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
CREATE TRIGGER check_review BEFORE INSERT ON public.design_reviews FOR EACH ROW EXECUTE FUNCTION app.check_design_review();
CREATE TRIGGER check_update BEFORE UPDATE ON public.design_revisions FOR EACH ROW EXECUTE FUNCTION app.check_revision_update();
CREATE TRIGGER check_update BEFORE UPDATE ON public.design_deliverables FOR EACH ROW EXECUTE FUNCTION app.check_deliverable_update();
create view design_project_overview with (security_invoker=true) as  SELECT dp.id,
    dp.project_id,
    dp.design_type,
    dp.concept,
    dp.priority,
    dp.status,
    dp.lead_designer_id,
    dp.design_start,
    dp.design_due,
    dp.crit_review_date,
    dp.follow_up_action,
    dp.completed_at,
    dp.archived_at,
    dp.updated_at,
    p.project_code,
    p.name AS project_name,
    p.site_location,
    p.region,
    p.property_type,
    p.scope_summary,
    p.built_up_sqft,
    p.kickoff_date,
    p.project_manager_id,
    p.client_contact_id,
    c.name AS client_name,
    lead.full_name AS lead_designer_name,
    pm.full_name AS project_manager_name,
    cc.full_name AS client_contact_name,
    COALESCE(st.progress, 0) AS progress,
    COALESCE(dl.open_items, 0) AS open_items,
    COALESCE(dl.overdue_items, 0) AS overdue_items,
    COALESCE(dl.in_review, 0) AS in_review,
    ((dp.status <> ALL (ARRAY['completed'::work_status, 'cancelled'::work_status])) AND (dp.design_due < app.today())) AS is_overdue
   FROM (((((((design_projects dp
     JOIN projects p ON ((p.id = dp.project_id)))
     JOIN clients c ON ((c.id = p.client_id)))
     LEFT JOIN employees lead ON ((lead.id = dp.lead_designer_id)))
     LEFT JOIN employees pm ON ((pm.id = p.project_manager_id)))
     LEFT JOIN employees cc ON ((cc.id = p.client_contact_id)))
     LEFT JOIN LATERAL ( SELECT (round(((100.0 * sum(
                CASE s.status
                    WHEN 'completed'::work_status THEN (t.weight)::numeric
                    WHEN 'in_progress'::work_status THEN ((t.weight)::numeric * 0.5)
                    ELSE (0)::numeric
                END)) / (NULLIF(sum(t.weight), 0))::numeric)))::integer AS progress
           FROM (design_project_stages s
             JOIN design_stage_types t ON ((t.code = s.stage_code)))
          WHERE ((s.design_project_id = dp.id) AND s.in_scope AND (s.status <> 'cancelled'::work_status))) st ON (true))
     LEFT JOIN LATERAL ( SELECT (count(*) FILTER (WHERE (d.status <> ALL (ARRAY['approved'::deliverable_status, 'cancelled'::deliverable_status]))))::integer AS open_items,
            (count(*) FILTER (WHERE ((d.status <> ALL (ARRAY['approved'::deliverable_status, 'cancelled'::deliverable_status])) AND (d.due_date < app.today()))))::integer AS overdue_items,
            (count(*) FILTER (WHERE (d.status = 'in_review'::deliverable_status)))::integer AS in_review
           FROM design_deliverables d
          WHERE (d.design_project_id = dp.id)) dl ON (true));
revoke all on all functions in schema app from public; grant execute on all functions in schema app to id_cos_app;

alter table activity_log enable row level security;
alter table clients enable row level security;
alter table departments enable row level security;
alter table design_activities enable row level security;
alter table design_deliverables enable row level security;
alter table design_project_stages enable row level security;
alter table design_projects enable row level security;
alter table design_reviews enable row level security;
alter table design_revisions enable row level security;
alter table design_selections enable row level security;
alter table design_stage_types enable row level security;
alter table design_transmittal_items enable row level security;
alter table design_transmittals enable row level security;
alter table employees enable row level security;
alter table projects enable row level security;
alter table role_permissions enable row level security;
alter table roles enable row level security;
grant insert, select on activity_log to id_cos_app;
grant insert, select, update on clients to id_cos_app;
grant select on departments to id_cos_app;
grant insert, select, update on design_activities to id_cos_app;
grant insert, select, update on design_deliverables to id_cos_app;
grant select on design_project_overview to id_cos_app;
grant insert, select, update on design_project_stages to id_cos_app;
grant insert, select, update on design_projects to id_cos_app;
grant insert, select on design_reviews to id_cos_app;
grant insert, select, update on design_revisions to id_cos_app;
grant insert, select, update on design_selections to id_cos_app;
grant select on design_stage_types to id_cos_app;
grant insert, select on design_transmittal_items to id_cos_app;
grant insert, select on design_transmittals to id_cos_app;
grant insert, select, update on employees to id_cos_app;
grant insert, select, update on projects to id_cos_app;
grant select on role_permissions to id_cos_app;
grant select on roles to id_cos_app;
create policy add on activity_log for INSERT to id_cos_app with check (((actor_id = ( SELECT app.current_employee_id() AS current_employee_id)) AND app.has_permission((module || '.view'::text))));
create policy read on activity_log for SELECT to id_cos_app using (app.has_permission((module || '.view'::text)));
create policy add on clients for INSERT to id_cos_app with check (( SELECT app.has_permission('core.projects.manage'::text) AS has_permission));
create policy edit on clients for UPDATE to id_cos_app using (( SELECT app.has_permission('core.projects.manage'::text) AS has_permission));
create policy read on clients for SELECT to id_cos_app using (( SELECT app.has_permission('core.projects.view'::text) AS has_permission));
create policy read on departments for SELECT to id_cos_app using (true);
create policy add on employees for INSERT to id_cos_app with check (( SELECT app.has_permission('core.team.manage'::text) AS has_permission));
create policy edit on employees for UPDATE to id_cos_app using (( SELECT app.has_permission('core.team.manage'::text) AS has_permission));
create policy read on employees for SELECT to id_cos_app using ((( SELECT app.current_employee_id() AS current_employee_id) IS NOT NULL));
create policy add on projects for INSERT to id_cos_app with check (( SELECT app.has_permission('core.projects.manage'::text) AS has_permission));
create policy edit on projects for UPDATE to id_cos_app using (( SELECT app.has_permission('core.projects.manage'::text) AS has_permission));
create policy read on projects for SELECT to id_cos_app using (( SELECT app.has_permission('core.projects.view'::text) AS has_permission));
create policy read on role_permissions for SELECT to id_cos_app using (true);
create policy read on roles for SELECT to id_cos_app using (true);
create policy add on design_activities for INSERT to id_cos_app with check (app.can_edit_design(design_project_id));
create policy edit on design_activities for UPDATE to id_cos_app using (app.can_edit_design(design_project_id));
create policy read on design_activities for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));
create policy add on design_deliverables for INSERT to id_cos_app with check (app.can_edit_design(design_project_id));
create policy edit on design_deliverables for UPDATE to id_cos_app using ((app.can_edit_design(design_project_id) OR ( SELECT app.has_permission('design.review'::text) AS has_permission) OR ( SELECT app.has_permission('design.approve'::text) AS has_permission)));
create policy read on design_deliverables for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));
create policy add on design_project_stages for INSERT to id_cos_app with check (( SELECT app.has_permission('design.manage'::text) AS has_permission));
create policy edit on design_project_stages for UPDATE to id_cos_app using (app.can_edit_design(design_project_id));
create policy read on design_project_stages for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));
create policy add on design_projects for INSERT to id_cos_app with check (( SELECT app.has_permission('design.manage'::text) AS has_permission));
create policy edit on design_projects for UPDATE to id_cos_app using (( SELECT app.has_permission('design.manage'::text) AS has_permission));
create policy edit_own on design_projects for UPDATE to id_cos_app using ((( SELECT app.has_permission('design.contribute'::text) AS has_permission) AND (lead_designer_id = ( SELECT app.current_employee_id() AS current_employee_id)))) with check ((lead_designer_id = ( SELECT app.current_employee_id() AS current_employee_id)));
create policy read on design_projects for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));
create policy add on design_reviews for INSERT to id_cos_app with check (((reviewer_id = ( SELECT app.current_employee_id() AS current_employee_id)) AND (((level = 'design'::review_level) AND ( SELECT app.has_permission('design.review'::text) AS has_permission)) OR ((level = 'management'::review_level) AND ( SELECT app.has_permission('design.approve'::text) AS has_permission)))));
create policy read on design_reviews for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));
create policy add on design_revisions for INSERT to id_cos_app with check (((submitted_by = ( SELECT app.current_employee_id() AS current_employee_id)) AND (status = 'pending_design_review'::revision_status) AND app.can_edit_deliverable(deliverable_id)));
create policy decide on design_revisions for UPDATE to id_cos_app using ((( SELECT app.has_permission('design.review'::text) AS has_permission) OR ( SELECT app.has_permission('design.approve'::text) AS has_permission)));
create policy read on design_revisions for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));
create policy add on design_selections for INSERT to id_cos_app with check (app.can_edit_design(design_project_id));
create policy edit on design_selections for UPDATE to id_cos_app using (app.can_edit_design(design_project_id));
create policy read on design_selections for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));
create policy read on design_stage_types for SELECT to id_cos_app using (true);
create policy add on design_transmittal_items for INSERT to id_cos_app with check (( SELECT app.has_permission('design.issue'::text) AS has_permission));
create policy read on design_transmittal_items for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));
create policy add on design_transmittals for INSERT to id_cos_app with check (((issued_by = ( SELECT app.current_employee_id() AS current_employee_id)) AND ( SELECT app.has_permission('design.issue'::text) AS has_permission)));
create policy read on design_transmittals for SELECT to id_cos_app using (( SELECT app.has_permission('design.view'::text) AS has_permission));

insert into roles values ('admin','Admin',1),('management','Management / COO',2),('design_lead','Design lead',3),('designer','Designer',4),('project_manager','Project manager',5),('client_contact','CC',6),('viewer','Viewer',7);
insert into role_permissions values ('admin','core.projects.manage'),('admin','core.projects.view'),('admin','core.team.manage'),('admin','design.manage'),('admin','design.view'),('client_contact','core.projects.view'),('client_contact','design.view'),('design_lead','core.projects.manage'),('design_lead','core.projects.view'),('design_lead','design.contribute'),('design_lead','design.issue'),('design_lead','design.manage'),('design_lead','design.review'),('design_lead','design.view'),('designer','core.projects.view'),('designer','design.contribute'),('designer','design.view'),('management','core.projects.manage'),('management','core.projects.view'),('management','core.team.manage'),('management','design.approve'),('management','design.issue'),('management','design.manage'),('management','design.review'),('management','design.view'),('project_manager','core.projects.view'),('project_manager','design.view'),('viewer','core.projects.view'),('viewer','design.view');
insert into departments (name) values ('Management'),('Interior Design'),('Project'),('Sales'),('Admin & Purchasing'),('Accounts'),('Human Resources');
insert into design_stage_types values ('site_measurement','Site measurement','Site MS',1,5),('mood_board','Mood board','Mood board',2,10),('floor_plan','Floor plan','Floor plan',3,20),('rcp_mne','RCP & M&E','RCP & M&E',4,15),('model_3d','3D modelling (no render)','3D model',5,20),('render_3d','3D render','3D render',6,15),('detail_ffe','Detail drawing & FF&E selection','DDWG & FF&E',7,15);
insert into app_private.migrations (name) values ('0001_core.sql'),('0002_auth.sql'),('0003_design.sql'),('0004_close_public_api.sql');
