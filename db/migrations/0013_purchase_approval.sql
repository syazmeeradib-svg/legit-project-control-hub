-- Purchase approval: request, supplier quotations, recommendation, Finance review, Boss approval (or the coordinator while the Boss is away), order, returns.
-- Adds seven tables and four columns. Orders issued before this stay as they are. From here on an order is issued, or its price raised, only from an approved request.

-- Who does what -------------------------------------------------------------------------------------
update roles set sort = 10 where code = 'viewer';
insert into roles (code, name, sort) values ('procurement', 'Procurement', 7), ('coordinator', 'Project coordinator', 8), ('finance', 'Finance', 9) on conflict (code) do nothing;
insert into role_permissions (role_code, permission_code)
select r, c from (values ('procurement', array['core.projects.view','core.projects.manage','design.view','cost.view','cost.manage']),
  ('coordinator', array['core.projects.view','core.projects.manage','design.view','cost.view','purchase.cover']),
  ('finance', array['core.projects.view','core.projects.manage','design.view','cost.view','purchase.review']),
  ('management', array['purchase.approve'])) v(r, cs), unnest(cs) c on conflict do nothing;
-- The Accounts department already saw every cost, so it reviews too.
create function app.can_review() returns boolean language sql stable security definer set search_path to '' as $$
  select app.has_permission('purchase.review') or exists (select from public.employees e join public.departments d on d.id = e.department_id
    where e.id = app.current_employee_id() and e.is_active and e.role_code <> 'viewer' and d.name = 'Accounts') $$;

-- At or below this amount the Finance review is enough. Zero means everything goes to the Boss.
alter table company_profile add column small_purchase_limit numeric(14,2) not null default 0 check (small_purchase_limit >= 0);
create function app.check_limit() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if app.current_employee_id() is not null and not app.has_permission('purchase.approve') then
    raise exception 'Only the person who approves purchases can change this limit' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger check_limit before update of small_purchase_limit on company_profile for each row when (new.small_purchase_limit is distinct from old.small_purchase_limit) execute function app.check_limit();

create table approval_cover (
  id uuid primary key default gen_random_uuid(),
  boss_id uuid not null references employees(id), cover_id uuid not null references employees(id),
  from_on date not null, to_on date not null,
  created_at timestamptz not null default now(), ended_at timestamptz,
  check (boss_id <> cover_id), check (to_on between from_on and from_on + 90));
create index approval_cover_cover_id_idx on approval_cover (cover_id) where ended_at is null;
create index approval_cover_boss_id_idx on approval_cover (boss_id);
comment on table approval_cover is 'While the Boss is away, the coordinator approves for the Boss. The dates are set by the Boss and end by themselves.';

-- In the demo workspace an admin can try the system as one of the demo people. Such a person must never reach real accounts or the company profile.
create function app.check_actor() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if exists (select from public.employees where id = app.current_employee_id() and is_demo) and not (tg_table_name = 'employees' and coalesce((to_jsonb(new) ->> 'is_demo')::boolean, false)) then
    raise exception 'A demo person cannot change this' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger check_actor before insert or update on employees for each row execute function app.check_actor();
create trigger check_actor before update on company_profile for each row execute function app.check_actor();

-- Requests ------------------------------------------------------------------------------------------
create table purchase_requests (
  id uuid primary key default gen_random_uuid(),
  req_no text not null unique,
  project_id uuid not null, is_demo boolean not null default false,
  kind text not null check (kind in ('supply','subcontract','direct')),
  title text not null check (length(trim(title)) between 2 and 160),
  needed_by date, note text check (length(note) <= 1000), task_id uuid,
  extra_po_id uuid,
  status text not null default 'open' check (status in ('open','review','approval','approved','ordered','rejected','cancelled')),
  requested_by uuid not null references employees(id),
  quote_id uuid, reason text check (length(reason) <= 300), over_reason text check (length(over_reason) <= 300),
  recommended_by uuid references employees(id), recommended_at timestamptz,
  reviewed_by uuid references employees(id), reviewed_at timestamptz,
  approved_by uuid references employees(id), approved_at timestamptz, approved_for uuid references employees(id),
  approved_how text check (approved_how in ('boss','cover','limit')),
  last_note text check (length(last_note) <= 300), last_note_by uuid references employees(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (id, project_id), unique (id, is_demo),
  foreign key (project_id, is_demo) references projects (id, is_demo),
  foreign key (task_id, project_id) references project_tasks (id, project_id),
  foreign key (extra_po_id, project_id) references purchase_orders (id, project_id),
  check ((approved_how = 'cover') = (approved_for is not null) or approved_how is null),
  check (status not in ('approved','ordered') or (quote_id is not null and recommended_by is not null and reviewed_by is not null and approved_by is not null)),
  check (reviewed_by is null or reviewed_by not in (requested_by, recommended_by)),
  check (approved_by is null or (approved_by not in (requested_by, recommended_by) and (approved_how = 'limit' or approved_by <> reviewed_by))));
create index purchase_requests_project_id_idx on purchase_requests (project_id, status);
create index purchase_requests_open_idx on purchase_requests (status) where status in ('open','review','approval','approved');
comment on table purchase_requests is 'Holds no price, so whoever asked can follow it. Prices are on the quotations. The status moves only through the functions below.';

create table purchase_request_lines (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null, project_id uuid not null,
  description text not null check (length(trim(description)) between 2 and 200),
  qty numeric(12,2) not null check (qty > 0), unit text not null check (length(trim(unit)) between 1 and 20),
  sort smallint not null default 0, budget_line_id uuid,
  unique (id, request_id),
  foreign key (request_id, project_id) references purchase_requests (id, project_id) on delete cascade,
  foreign key (budget_line_id, project_id) references project_budget_lines (id, project_id));
create index purchase_request_lines_request_id_idx on purchase_request_lines (request_id);
create index purchase_request_lines_budget_line_id_idx on purchase_request_lines (budget_line_id) where budget_line_id is not null;

create table supplier_quotes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null, project_id uuid not null, is_demo boolean not null default false, supplier_id uuid not null,
  ref text check (length(ref) <= 80), quoted_on date, deliver_on date, terms text check (length(terms) <= 200), note text check (length(note) <= 300),
  created_by uuid not null references employees(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (request_id, supplier_id), unique (id, request_id),
  foreign key (request_id, project_id) references purchase_requests (id, project_id) on delete cascade,
  foreign key (request_id, is_demo) references purchase_requests (id, is_demo),
  foreign key (supplier_id, is_demo) references suppliers (id, is_demo));
create index supplier_quotes_supplier_id_idx on supplier_quotes (supplier_id);
create table supplier_quote_lines (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null, request_id uuid not null, project_id uuid not null, line_id uuid not null,
  unit_price numeric(14,2) not null check (unit_price >= 0), tax numeric(14,2) not null default 0 check (tax >= 0),
  unique (quote_id, line_id),
  foreign key (quote_id, request_id) references supplier_quotes (id, request_id) on delete cascade,
  foreign key (line_id, request_id) references purchase_request_lines (id, request_id) on delete cascade);
create index supplier_quote_lines_line_id_idx on supplier_quote_lines (line_id);
alter table purchase_requests add foreign key (quote_id, id) references supplier_quotes (id, request_id);

create table purchase_decisions (
  id bigint generated always as identity primary key,
  request_id uuid not null, project_id uuid not null,
  action text not null check (action in ('recommended','reviewed','approved','sent_back','rejected','taken_back','cancelled','ordered')),
  by_id uuid not null references employees(id), for_id uuid references employees(id),
  note text check (length(note) <= 300), amount numeric(14,2),
  created_at timestamptz not null default now(),
  foreign key (request_id, project_id) references purchase_requests (id, project_id));
create index purchase_decisions_request_id_idx on purchase_decisions (request_id, id);
comment on table purchase_decisions is 'Every step of every round, with the amount at that moment. Written by the functions below only.';

alter table purchase_orders add column request_id uuid, add foreign key (request_id, project_id) references purchase_requests (id, project_id);
create unique index purchase_orders_request_id_key on purchase_orders (request_id) where request_id is not null and status <> 'cancelled';
alter table purchase_order_lines add column request_id uuid, add foreign key (request_id, project_id) references purchase_requests (id, project_id);
create unique index purchase_order_lines_request_id_key on purchase_order_lines (request_id) where request_id is not null;

create table supplier_returns (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null, project_id uuid not null, line_id uuid not null, delivery_id uuid not null,
  qty numeric(12,2) not null check (qty > 0), problem text not null check (length(trim(problem)) between 2 and 300),
  status text not null default 'reported' check (status in ('reported','returned','closed','void')),
  returned_on date, return_ref text check (length(return_ref) <= 80), returned_by uuid references employees(id),
  outcome text check (outcome in ('replaced','credited')), close_note text check (length(close_note) <= 300), closed_at timestamptz, closed_by uuid references employees(id),
  reported_by uuid not null references employees(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (delivery_id, line_id),
  foreign key (delivery_id, line_id) references deliveries (id, line_id),
  foreign key (po_id, project_id) references purchase_orders (id, project_id),
  check ((status = 'closed') = (closed_at is not null)), check ((status = 'closed') = (outcome is not null)), check (status <> 'returned' or returned_on is not null));
create index supplier_returns_po_id_idx on supplier_returns (po_id);
create index supplier_returns_line_id_idx on supplier_returns (line_id);

-- Helpers -------------------------------------------------------------------------------------------
create function app.quote_total(p_quote uuid) returns numeric language sql stable security definer set search_path to '' as $$
  select coalesce(sum(round(l.qty * q.unit_price, 2) + q.tax), 0)::numeric(14,2) from public.supplier_quote_lines q join public.purchase_request_lines l on l.id = q.line_id where q.quote_id = p_quote $$;
/* A person of the demo set must never decide on real money. The other way round is allowed, for testing. */
create function app.check_side(p_demo boolean) returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if app.current_employee_id() is null or exists (select from public.employees where id = app.current_employee_id() and is_demo and not p_demo) then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
end $$;
/* The Boss first. Otherwise a cover that runs today, for a Boss who had no part in this request. */
create function app.approval_right(r public.purchase_requests) returns table (how text, for_id uuid) language sql stable security definer set search_path to '' as $$
  select 'boss', null::uuid where app.has_permission('purchase.approve')
  union all (select 'cover', c.boss_id from public.approval_cover c join public.employees b on b.id = c.boss_id
    where not app.has_permission('purchase.approve') and app.has_permission('purchase.cover') and c.cover_id = app.current_employee_id() and c.ended_at is null and app.today() between c.from_on and c.to_on
      and b.is_active and exists (select from public.role_permissions p where p.role_code = b.role_code and p.permission_code = 'purchase.approve')
      and c.boss_id is distinct from r.requested_by and c.boss_id is distinct from r.recommended_by order by c.from_on limit 1) $$;
create function app.is_purchasing(p_person uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select from public.employees e left join public.departments d on d.id = e.department_id where e.id = p_person and e.is_active and e.role_code <> 'viewer' and (e.role_code = 'procurement' or d.name = 'Admin & Purchasing')) $$;
/* The requests that wait for the signed-in person. Feeds the menu badge, the list and the buttons, so all three always agree. */
create function app.purchase_inbox(p_demo boolean) returns setof uuid language sql stable security definer set search_path to '' as $$
  select r.id from public.purchase_requests r join public.projects p on p.id = r.project_id, (select app.current_employee_id() as id) me
  where r.is_demo = p_demo and p.status <> 'cancelled' and me.id is not null and not exists (select from public.employees where id = me.id and is_demo and not p_demo) and case r.status
    when 'open' then app.is_purchasing(me.id) or (me.id = r.requested_by and app.can_buy())
    when 'approved' then app.is_purchasing(me.id) or (me.id = r.recommended_by and app.can_buy())
    when 'review' then app.can_review() and me.id <> r.requested_by and me.id <> r.recommended_by
    when 'approval' then me.id not in (r.requested_by, r.recommended_by, r.reviewed_by) and exists (select from app.approval_right(r))
    else false end $$;
create function app.notify_request(r public.purchase_requests, p_text text, p_people uuid[]) returns void language plpgsql security definer set search_path to '' as $$
begin
  update public.notifications set closed_at = now(), read_at = coalesce(read_at, now()) where project_id = r.project_id and kind = 'purchase_request' and closed_at is null and dedupe_key like 'req:' || r.id || ':%';
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select distinct e.id, r.project_id, 'purchase_request', p_text || ': ' || r.title || ' (' || (select project_code from public.projects where id = r.project_id) || ')', 'req:' || r.id || ':' || extract(epoch from clock_timestamp())
  from public.employees e where e.id = any(p_people) and e.is_active and (r.is_demo or not e.is_demo) and e.id is distinct from app.current_employee_id() on conflict do nothing;
end $$;
create function app.people_who(p_what text, p_demo boolean) returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(e.id), '{}') from public.employees e left join public.departments d on d.id = e.department_id
  where e.is_active and (p_demo or not e.is_demo) and case p_what
    when 'buy' then app.is_purchasing(e.id)
    when 'review' then e.role_code <> 'viewer' and (d.name = 'Accounts' or exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'purchase.review'))
    when 'approve' then exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'purchase.approve')
      or exists (select from public.approval_cover c where c.cover_id = e.id and c.ended_at is null and app.today() between c.from_on and c.to_on) end $$;

-- Rules on what people type -------------------------------------------------------------------------
create function app.check_request() returns trigger language plpgsql security definer set search_path to '' as $$
declare n integer; v_year smallint := extract(year from app.today()); v_code text := case when new.is_demo then 'DPR' else 'PR' end;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'open' then raise exception 'A new request starts open' using errcode = '23514'; end if;
    perform app.check_side(new.is_demo);
    if new.kind <> 'direct' and new.extra_po_id is null then perform app.check_open_project(new.project_id); end if;
    insert into app_private.code_counters as c (prefix, year, last_value) values (v_code, v_year, 1) on conflict (prefix, year) do update set last_value = c.last_value + 1 returning last_value into n;
    new.req_no := format('%s-%s-%s', v_code, v_year, lpad(n::text, greatest(3, length(n::text)), '0'));
    return new;
  end if;
  if (new.project_id, new.is_demo, new.requested_by, new.req_no, new.extra_po_id) is distinct from (old.project_id, old.is_demo, old.requested_by, old.req_no, old.extra_po_id) then raise exception 'This link cannot change' using errcode = '23514'; end if;
  if old.status <> 'open' and (new.kind, new.title, new.needed_by, new.note, new.task_id) is distinct from (old.kind, old.title, old.needed_by, old.note, old.task_id) then
    raise exception 'This request has moved on. Take it back before changing it' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger check_rules before insert or update on purchase_requests for each row execute function app.check_request();
create function app.after_request() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.extra_po_id is null then perform app.notify_request(new, 'Purchase request', app.people_who('buy', new.is_demo)); end if;
  return null;
end $$;
create trigger notify after insert on purchase_requests for each row execute function app.after_request();

/* Items and quotations change only while the request is open. So a changed price, quantity or supplier always means a new round of approval. */
create function app.check_request_part() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_id uuid := case when tg_op = 'DELETE' then old.request_id else new.request_id end; v_status text;
begin
  if tg_op = 'UPDATE' and new.request_id <> old.request_id then raise exception 'This link cannot change' using errcode = '23514'; end if;
  select status into v_status from public.purchase_requests where id = v_id for update;
  if v_status <> 'open' then raise exception 'This request has moved on. Take it back before changing it' using errcode = '23514'; end if;
  update public.purchase_requests set updated_at = now() where id = v_id; -- a form opened before this change is then out of date
  return case when tg_op = 'DELETE' then old else new end;
end $$;
do $$ declare t text; begin
  foreach t in array array['purchase_request_lines','supplier_quotes','supplier_quote_lines'] loop
    execute format('create trigger check_rules before insert or update or delete on %I for each row execute function app.check_request_part()', t);
  end loop;
  foreach t in array array['approval_cover','purchase_requests','purchase_request_lines','supplier_quotes','supplier_quote_lines','supplier_returns'] loop
    execute format('create trigger audit after insert or update or delete on %I for each row execute function app.audit_change()', t);
  end loop;
  foreach t in array array['purchase_requests','supplier_quotes','supplier_returns'] loop
    execute format('create trigger touch before update on %I for each row execute function app.touch_updated_at()', t);
  end loop;
  foreach t in array array['approval_cover','purchase_requests','purchase_request_lines','supplier_quotes','supplier_quote_lines','purchase_decisions','supplier_returns'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- The steps -----------------------------------------------------------------------------------------
create function app.open_request(p_id uuid, p_status text[]) returns public.purchase_requests language plpgsql security definer set search_path to '' as $$
declare r public.purchase_requests;
begin
  select * into r from public.purchase_requests where id = p_id for update;
  if not found then raise exception 'This request no longer exists' using errcode = '23514'; end if;
  perform app.check_side(r.is_demo);
  if not r.status = any(p_status) then raise exception 'Someone already moved this request on. Load the latest version' using errcode = '23514'; end if;
  return r;
end $$;

create function app.recommend_purchase(p_id uuid, p_quote uuid, p_reason text, p_over text, p_charges jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare r public.purchase_requests := app.open_request(p_id, array['open']); me uuid := app.current_employee_id(); v_over text; v_ref text;
begin
  if not app.can_buy() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if r.kind <> 'direct' and r.extra_po_id is null then perform app.check_open_project(r.project_id); end if;
  select coalesce(ref, '') into v_ref from public.supplier_quotes where id = p_quote and request_id = p_id;
  if not found then raise exception 'Choose one of the quotations on this request' using errcode = '23514'; end if;
  if r.kind = 'direct' and length(trim(v_ref)) < 2 then raise exception 'Enter the receipt or invoice number on the quotation first' using errcode = '23514'; end if;
  if exists (select from public.purchase_request_lines l where l.request_id = p_id and not exists (select from public.supplier_quote_lines q where q.quote_id = p_quote and q.line_id = l.id)) then raise exception 'This quotation has no price for one of the items' using errcode = '23514'; end if;
  if app.quote_total(p_quote) <= 0 then raise exception 'This quotation has no amount' using errcode = '23514'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why this supplier' using errcode = '23514'; end if;
  update public.purchase_request_lines l set budget_line_id = (c.value #>> '{}')::uuid from jsonb_each(coalesce(p_charges, '{}')) c where l.request_id = p_id and l.id::text = c.key;
  if exists (select from public.purchase_request_lines where request_id = p_id and budget_line_id is null) then raise exception 'Charge every item to a budget line' using errcode = '23514'; end if;
  -- Other requests on their way count too. Otherwise two requests could each fit the budget and break it together.
  perform 1 from public.project_budget_lines where id in (select budget_line_id from public.purchase_request_lines where request_id = p_id) order by id for update;
  select string_agg(b.description, ', ' order by b.description) into v_over
  from (select l.budget_line_id, sum(round(l.qty * q.unit_price, 2) + q.tax) as total from public.purchase_request_lines l join public.supplier_quote_lines q on q.line_id = l.id and q.quote_id = p_quote where l.request_id = p_id group by 1) x
  join public.budget_line_costs c on c.id = x.budget_line_id join public.project_budget_lines b on b.id = c.id
  where c.committed + x.total + app.pending_on(b.id, p_id) > c.budget;
  if v_over is not null and length(trim(coalesce(p_over, ''))) < 3 then raise exception '%', v_over using errcode = 'LP002'; end if;
  update public.purchase_requests set status = 'review', quote_id = p_quote, reason = trim(p_reason), over_reason = case when v_over is not null then trim(p_over) end, recommended_by = me, recommended_at = now(), last_note = null, last_note_by = null where id = p_id returning * into r;
  insert into public.purchase_decisions (request_id, project_id, action, by_id, note, amount) values (p_id, r.project_id, 'recommended', me, r.reason, app.quote_total(p_quote));
  perform app.notify_request(r, 'For Finance to review', array(select unnest(app.people_who('review', r.is_demo)) except select unnest(array[r.requested_by, me])));
end $$;
/* Money on this budget line in other requests that were recommended but not ordered yet. */
create function app.pending_on(p_budget uuid, p_except uuid) returns numeric language sql stable security definer set search_path to '' as $$
  select coalesce(sum(round(l.qty * q.unit_price, 2) + q.tax), 0)::numeric(14,2) from public.purchase_request_lines l join public.purchase_requests r on r.id = l.request_id join public.supplier_quote_lines q on q.line_id = l.id and q.quote_id = r.quote_id
  where l.budget_line_id = p_budget and r.id is distinct from p_except and r.status in ('review','approval','approved') $$;

create function app.reopen_request(r public.purchase_requests, p_action text, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id(); v_amount numeric := case when r.quote_id is not null then app.quote_total(r.quote_id) end; n public.purchase_requests;
begin
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say why' using errcode = '23514'; end if;
  -- A price increase has nothing to edit, so it ends here and is asked again from the order.
  update public.purchase_requests set status = case when p_action = 'rejected' then 'rejected' when p_action = 'cancelled' or r.extra_po_id is not null then 'cancelled' else 'open' end,
    quote_id = case when p_action in ('rejected','cancelled') or r.extra_po_id is not null then r.quote_id end, reviewed_by = null, reviewed_at = null, approved_by = null, approved_at = null, approved_for = null, approved_how = null, last_note = trim(p_note), last_note_by = me where id = r.id returning * into n;
  insert into public.purchase_decisions (request_id, project_id, action, by_id, note, amount) values (r.id, r.project_id, p_action, me, trim(p_note), v_amount);
  perform app.notify_request(n, case p_action when 'rejected' then 'Not approved' when 'sent_back' then 'Sent back' when 'taken_back' then 'Taken back' else 'Cancelled' end, array[r.requested_by, r.recommended_by]);
end $$;

create function app.review_purchase(p_id uuid, p_pass boolean, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare r public.purchase_requests := app.open_request(p_id, array['review']); me uuid := app.current_employee_id(); v_amount numeric := app.quote_total(r.quote_id); v_small boolean;
begin
  if not app.can_review() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if me in (r.requested_by, r.recommended_by) then raise exception 'You raised or recommended this request, so someone else reviews it' using errcode = '23514'; end if;
  if not p_pass then perform app.reopen_request(r, 'sent_back', p_note); return; end if;
  select v_amount <= small_purchase_limit into v_small from public.company_profile;
  update public.purchase_requests set status = case when v_small then 'approved' else 'approval' end, reviewed_by = me, reviewed_at = now(),
    approved_by = case when v_small then me end, approved_at = case when v_small then now() end, approved_how = case when v_small then 'limit' end where id = p_id returning * into r;
  insert into public.purchase_decisions (request_id, project_id, action, by_id, note, amount) values (p_id, r.project_id, 'reviewed', me, nullif(trim(p_note), ''), v_amount);
  if v_small then perform app.notify_request(r, 'Approved, ready to order', array[r.requested_by, r.recommended_by] || app.people_who('buy', r.is_demo));
  else perform app.notify_request(r, 'For your approval', array(select unnest(app.people_who('approve', r.is_demo)) except select unnest(array[r.requested_by, r.recommended_by]))); end if;
end $$;

create function app.decide_purchase(p_id uuid, p_what text, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare r public.purchase_requests := app.open_request(p_id, array['approval']); me uuid := app.current_employee_id(); v_how text; v_for uuid;
begin
  select how, for_id into v_how, v_for from app.approval_right(r);
  if v_how is null then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if me in (r.requested_by, r.recommended_by, r.reviewed_by) then raise exception 'You raised, recommended or reviewed this request, so someone else approves it' using errcode = '23514'; end if;
  if p_what = 'back' then perform app.reopen_request(r, 'sent_back', p_note); return; end if;
  if p_what = 'reject' then perform app.reopen_request(r, 'rejected', p_note); return; end if;
  if p_what <> 'approve' then raise exception 'Choose what to do' using errcode = '23514'; end if;
  update public.purchase_requests set status = 'approved', approved_by = me, approved_at = now(), approved_for = v_for, approved_how = v_how where id = p_id returning * into r;
  insert into public.purchase_decisions (request_id, project_id, action, by_id, for_id, note, amount) values (p_id, r.project_id, 'approved', me, v_for, nullif(trim(p_note), ''), app.quote_total(r.quote_id));
  perform app.notify_request(r, 'Approved, ready to order', array[r.requested_by, r.recommended_by] || app.people_who('buy', r.is_demo));
end $$;

create function app.withdraw_purchase(p_id uuid, p_cancel boolean, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare r public.purchase_requests := app.open_request(p_id, case when p_cancel then array['open','review','approval','approved'] else array['review','approval','approved'] end);
begin
  if r.requested_by <> app.current_employee_id() and not app.can_buy() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform app.reopen_request(r, case when p_cancel then 'cancelled' else 'taken_back' end, p_note);
end $$;

/* Turns an approved request into an issued order, or an approved increase into an adjustment. Items, prices and supplier come from what was approved. */
create function app.order_purchase(p_id uuid, p_expected date, p_notes text, p_over text) returns uuid language plpgsql security definer set search_path to '' as $$
declare r public.purchase_requests := app.open_request(p_id, array['approved']); q public.supplier_quotes; me uuid := app.current_employee_id(); v_po uuid := r.extra_po_id;
begin
  if not app.can_buy() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select * into q from public.supplier_quotes where id = r.quote_id;
  if v_po is not null then
    insert into public.purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, is_adjustment, reason, sort, created_by, request_id)
    select v_po, r.project_id, l.budget_line_id, 'Addition', 1, 'lot', app.quote_total(q.id), true, r.reason, 999, me, p_id from public.purchase_request_lines l where l.request_id = p_id;
  else
    if r.kind = 'supply' and p_expected is null then raise exception 'When should the goods arrive?' using errcode = '23514'; end if;
    insert into public.purchase_orders (project_id, is_demo, supplier_id, kind, expected_on, task_id, receipt_ref, notes, created_by, request_id)
    values (r.project_id, r.is_demo, q.supplier_id, r.kind, case when r.kind <> 'direct' then p_expected end, r.task_id, case when r.kind = 'direct' then q.ref end, nullif(trim(p_notes), ''), me, p_id) returning id into v_po;
    insert into public.purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, tax, sort, created_by)
    select v_po, r.project_id, l.budget_line_id, l.description, l.qty, l.unit, x.unit_price, x.tax, l.sort, me from public.purchase_request_lines l join public.supplier_quote_lines x on x.line_id = l.id and x.quote_id = q.id where l.request_id = p_id;
    update public.purchase_orders set status = case kind when 'direct' then 'closed' else 'issued' end, over_reason = coalesce(nullif(trim(p_over), ''), r.over_reason) where id = v_po;
  end if;
  update public.purchase_requests set status = 'ordered' where id = p_id returning * into r;
  insert into public.purchase_decisions (request_id, project_id, action, by_id, amount) values (p_id, r.project_id, 'ordered', me, app.quote_total(q.id));
  perform app.notify_request(r, 'Ordered', array[r.requested_by]);
  return v_po;
end $$;

/* The bill came out higher than the order. The increase goes through the same review and approval as any purchase. */
create function app.request_increase(p_id uuid, p_po uuid, p_budget uuid, p_amount numeric, p_reason text, p_over text) returns void language plpgsql security definer set search_path to '' as $$
declare o public.purchase_orders; v_line uuid; v_quote uuid; me uuid := app.current_employee_id();
begin
  if not app.can_buy() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select * into o from public.purchase_orders where id = p_po for share;
  if o.status is null or o.status not in ('issued','closed') then raise exception 'This order is no longer open' using errcode = '23514'; end if;
  if p_amount <= 0 or not exists (select from public.purchase_order_lines where po_id = p_po and budget_line_id = p_budget) then raise exception 'Choose a budget line of this order and an amount above zero' using errcode = '23514'; end if;
  insert into public.purchase_requests (id, project_id, is_demo, kind, title, extra_po_id, requested_by) values (p_id, o.project_id, o.is_demo, o.kind, 'Price increase on ' || o.po_no, p_po, me);
  insert into public.purchase_request_lines (request_id, project_id, description, qty, unit, budget_line_id) values (p_id, o.project_id, 'Addition to ' || o.po_no, 1, 'lot', p_budget) returning id into v_line;
  insert into public.supplier_quotes (request_id, project_id, is_demo, supplier_id, ref, created_by) values (p_id, o.project_id, o.is_demo, o.supplier_id, coalesce(o.receipt_ref, o.po_no), me) returning id into v_quote;
  insert into public.supplier_quote_lines (quote_id, request_id, project_id, line_id, unit_price) values (v_quote, p_id, o.project_id, v_line, p_amount);
  perform app.recommend_purchase(p_id, v_quote, p_reason, p_over, null);
end $$;

-- Boss away -----------------------------------------------------------------------------------------
create function app.save_cover(p_cover uuid, p_from date, p_to date) returns void language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id();
begin
  if not app.has_permission('purchase.approve') then raise exception 'Only the person who approves purchases can set this' using errcode = '42501'; end if;
  if not exists (select from public.employees e join public.role_permissions p on p.role_code = e.role_code and p.permission_code = 'purchase.cover' where e.id = p_cover and e.is_active and e.is_demo = (select is_demo from public.employees where id = me)) then
    raise exception 'Choose an active Project coordinator' using errcode = '23514';
  end if;
  if p_from < app.today() then raise exception 'The first day is in the past' using errcode = '23514'; end if;
  if p_to < p_from or p_to > p_from + 90 then raise exception 'Choose up to 90 days, the last day after the first' using errcode = '23514'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cover:' || me, 0));
  if exists (select from public.approval_cover where boss_id = me and ended_at is null and from_on <= p_to and to_on >= p_from) then raise exception 'You already set someone for some of these days. End that one first' using errcode = '23514'; end if;
  insert into public.approval_cover (boss_id, cover_id, from_on, to_on) values (me, p_cover, p_from, p_to);
end $$;
create function app.end_cover(p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
begin
  update public.approval_cover set ended_at = now() where id = p_id and ended_at is null and app.has_permission('purchase.approve') and boss_id = app.current_employee_id();
  if not found then raise exception 'Only the person who set this can end it' using errcode = '42501'; end if;
end $$;

-- Returns -------------------------------------------------------------------------------------------
create function app.track_return() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' and new.rejected > 0 then
    insert into public.supplier_returns (po_id, project_id, line_id, delivery_id, qty, problem, reported_by) values (new.po_id, new.project_id, new.line_id, new.id, new.rejected, coalesce(nullif(trim(new.remark), ''), 'Rejected on delivery'), new.received_by);
  elsif tg_op = 'UPDATE' and new.voided_at is not null and old.voided_at is null then
    update public.supplier_returns set status = 'void', closed_at = null, closed_by = null, outcome = null where delivery_id = new.id and line_id = new.line_id;
  end if;
  return null;
end $$;
create trigger track_return after insert or update on deliveries for each row execute function app.track_return();
/* Damage found after the goods were accepted. The delivery is undone and recorded again with the damaged part rejected, so every quantity and cost follows by itself. */
create function app.report_damage(p_new uuid, p_delivery uuid, p_line uuid, p_qty numeric, p_problem text) returns void language plpgsql security definer set search_path to '' as $$
declare d public.deliveries; b public.supplier_returns; me uuid := app.current_employee_id(); v_a uuid := gen_random_uuid();
begin
  if not app.has_permission('core.projects.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_problem, ''))) < 3 then raise exception 'Say what is wrong' using errcode = '23514'; end if;
  if exists (select from public.deliveries where id = p_new) then return; end if; -- sent twice
  perform 1 from public.purchase_orders where id = (select po_id from public.deliveries where id = p_delivery and line_id = p_line) for update;
  select * into d from public.deliveries where id = p_delivery and line_id = p_line and voided_at is null for update;
  if not found then raise exception 'This delivery was undone or no longer exists' using errcode = '23514'; end if;
  perform app.check_side((select is_demo from public.projects where id = d.project_id));
  if p_qty <= 0 or p_qty > d.accepted then raise exception 'Enter a quantity up to what was accepted' using errcode = '23514'; end if;
  select * into b from public.supplier_returns where delivery_id = p_delivery and line_id = p_line;
  update public.deliveries set voided_at = now(), voided_by = me, void_reason = 'Damage found later: ' || left(trim(p_problem), 250) where id = p_delivery and line_id = p_line;
  if d.accepted - p_qty + d.rejected > 0 then
    insert into public.deliveries (id, line_id, po_id, project_id, received_on, do_no, accepted, rejected, remark, received_by) values (v_a, p_line, d.po_id, d.project_id, d.received_on, d.do_no, d.accepted - p_qty, d.rejected, d.remark, d.received_by);
    if b.id is not null then update public.supplier_returns set status = b.status, returned_on = b.returned_on, return_ref = b.return_ref, returned_by = b.returned_by, outcome = b.outcome, close_note = b.close_note, closed_at = b.closed_at, closed_by = b.closed_by, reported_by = b.reported_by where delivery_id = v_a and line_id = p_line; end if;
  end if;
  insert into public.deliveries (id, line_id, po_id, project_id, received_on, do_no, accepted, rejected, remark, received_by) values (p_new, p_line, d.po_id, d.project_id, d.received_on, d.do_no, 0, p_qty, trim(p_problem), me);
end $$;
create function app.move_return(p_id uuid, p_to text, p_on date, p_ref text, p_outcome text, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare t public.supplier_returns; me uuid := app.current_employee_id();
begin
  if not app.has_permission('core.projects.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select * into t from public.supplier_returns where id = p_id for update;
  if not found or t.status = 'void' then raise exception 'This return no longer exists' using errcode = '23514'; end if;
  perform app.check_side((select is_demo from public.projects where id = t.project_id));
  if p_to = 'returned' and t.status = 'reported' then
    if p_on is null or p_on > app.today() then raise exception 'Enter the day the goods went back' using errcode = '23514'; end if;
    update public.supplier_returns set status = 'returned', returned_on = p_on, return_ref = nullif(trim(p_ref), ''), returned_by = me where id = p_id;
  elsif p_to = 'closed' and t.status in ('reported','returned') then
    if not app.can_buy() then raise exception 'Purchasing closes a return' using errcode = '42501'; end if;
    if p_outcome = 'replaced' and exists (select from public.purchase_order_lines l where l.id = t.line_id and l.qty > (select coalesce(sum(accepted), 0) from public.deliveries where line_id = l.id and voided_at is null)) then raise exception 'The replacement has not all arrived yet. Record the delivery first' using errcode = '23514'; end if;
    update public.supplier_returns set status = 'closed', outcome = p_outcome, close_note = nullif(trim(p_note), ''), closed_at = now(), closed_by = me where id = p_id;
  elsif p_to = 'reopen' and t.status in ('returned','closed') then
    update public.supplier_returns set status = 'reported', returned_on = null, return_ref = null, returned_by = null, outcome = null, close_note = null, closed_at = null, closed_by = null where id = p_id;
  else raise exception 'Someone already moved this return on. Load the latest version' using errcode = '23514'; end if;
end $$;
insert into supplier_returns (po_id, project_id, line_id, delivery_id, qty, problem, reported_by)
select po_id, project_id, line_id, id, rejected, coalesce(nullif(trim(remark), ''), 'Rejected on delivery'), received_by from deliveries where rejected > 0 and voided_at is null;

-- Orders take only what was approved. Same functions as before with the marked lines added -----------
CREATE OR REPLACE FUNCTION app.check_purchase()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := app.current_employee_id(); v_over text; v_code text; v_project text; v_year smallint := extract(year from app.today()); n integer;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.po_no is not null or new.issued_at is not null or new.closed_at is not null then raise exception 'A new order starts as a draft' using errcode = '23514'; end if;
    return new;
  end if;
  if (new.project_id, new.is_demo, new.created_by, new.request_id) is distinct from (old.project_id, old.is_demo, old.created_by, old.request_id) then raise exception 'This link cannot change' using errcode = '23514'; end if;
  if old.status <> 'draft' and (new.supplier_id, new.kind, new.receipt_ref, new.over_reason, new.task_id) is distinct from (old.supplier_id, old.kind, old.receipt_ref, old.over_reason, old.task_id) then
    raise exception 'An issued order cannot be edited' using errcode = '23514';
  end if;
  if new.status = old.status then
    if (new.po_no, new.issued_at, new.issued_by, new.closed_at, new.closed_by) is distinct from (old.po_no, old.issued_at, old.issued_by, old.closed_at, old.closed_by) then raise exception 'Set by issuing the order' using errcode = '23514'; end if;
    if old.status in ('closed','cancelled') then raise exception 'This order is finished' using errcode = '23514'; end if;
    return new;
  end if;
  if not ((old.status = 'draft' and new.status = case new.kind when 'direct' then 'closed' else 'issued' end) or (old.status in ('draft','issued') and new.status = 'cancelled') or (old.status = 'issued' and new.status = 'closed')) then
    raise exception 'This status change is not allowed' using errcode = '23514';
  end if;
  if new.status = 'cancelled' then
    if exists (select from public.deliveries where po_id = new.id and voided_at is null) then raise exception 'Goods have arrived on this order' using errcode = '23514'; end if;
    if old.status = 'issued' and length(trim(coalesce(new.cancel_reason, ''))) < 3 then raise exception 'Say why' using errcode = '23514'; end if;
    return new;
  end if;
  if old.status = 'draft' then
    -- Added in 0013: the approved supplier and amount, budget line by budget line.
    if new.request_id is null then raise exception 'An order needs an approved request first' using errcode = '23514'; end if;
    if not exists (select from public.purchase_requests r join public.supplier_quotes q on q.id = r.quote_id where r.id = new.request_id and r.project_id = new.project_id and r.status = 'approved' and r.extra_po_id is null and r.kind = new.kind and q.supplier_id = new.supplier_id)
       or exists (select from (select budget_line_id, sum(total) as t from public.purchase_order_lines where po_id = new.id group by 1) o
         full join (select l.budget_line_id, sum(round(l.qty * x.unit_price, 2) + x.tax) as t from public.purchase_request_lines l join public.purchase_requests r on r.id = l.request_id join public.supplier_quote_lines x on x.line_id = l.id and x.quote_id = r.quote_id where r.id = new.request_id group by 1) a
         using (budget_line_id) where o.t is distinct from a.t) then
      raise exception 'This order differs from what was approved' using errcode = '23514';
    end if;
    -- Locking the budget lines makes two orders issued together take turns.
    perform 1 from public.project_budget_lines where id in (select budget_line_id from public.purchase_order_lines where po_id = new.id) order by id for update;
    if not found then raise exception 'Add at least one line' using errcode = '23514'; end if;
    select string_agg(b.description, ', ' order by b.description) into v_over
    from (select budget_line_id, sum(total) as total from public.purchase_order_lines where po_id = new.id group by 1) x
    join public.project_budget_lines b on b.id = x.budget_line_id join public.budget_line_costs c on c.id = b.id
    where x.total > 0 and c.committed + x.total > c.budget;
    if v_over is not null and length(trim(coalesce(new.over_reason, ''))) < 3 then raise exception '%', v_over using errcode = 'LP002'; end if;
    if v_over is null then new.over_reason := null; end if;
    v_code := case when new.is_demo then 'DPO' else 'PO' end;
    insert into app_private.code_counters as c (prefix, year, last_value) values (v_code, v_year, 1)
      on conflict (prefix, year) do update set last_value = c.last_value + 1 returning last_value into n;
    new.po_no := format('%s-%s-%s', v_code, v_year, lpad(n::text, greatest(3, length(n::text)), '0'));
    new.issued_at := now(); new.issued_by := me;
    if v_over is not null then
      select name into v_project from public.projects where id = new.project_id;
      insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
      select e.id, new.project_id, 'purchase_over', 'Order over budget: ' || new.po_no || ' (' || v_project || ')', 'poover:' || new.id
      from public.employees e where e.role_code in ('admin','management') and e.is_active and not e.is_demo and e.id is distinct from me on conflict do nothing;
    end if;
    if new.task_id is not null and new.status = 'issued' then
      update public.project_tasks set status = case when status in ('not_started','on_hold') then 'in_progress'::public.work_status else status end, waiting_for = null,
        due_date = coalesce(new.expected_on, due_date), outside_company = (select name from public.suppliers where id = new.supplier_id)
      where id = new.task_id and status not in ('completed','cancelled');
    end if;
  end if;
  if new.status = 'closed' then
    -- Only what arrived will count, so a reduction may not be larger than that. Otherwise the budget would gain money.
    if new.kind = 'supply' and exists (select from public.purchase_order_lines l where l.po_id = new.id group by l.budget_line_id
      having sum(case when l.is_adjustment then l.total else round(l.total * (select coalesce(sum(d.accepted), 0) from public.deliveries d where d.line_id = l.id and d.voided_at is null) / l.qty, 2) end) < 0) then
      raise exception 'The reductions are larger than what arrived. Adjust the price upwards first, or cancel the order if nothing arrived' using errcode = '23514';
    end if;
    new.closed_at := now(); new.closed_by := me;
    update public.project_tasks set status = 'completed', completed_at = now(), waiting_for = null where id = new.task_id and status not in ('completed','cancelled');
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION app.check_purchase_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_status text; v_no text; v_line text; v_po uuid := case when tg_op = 'DELETE' then old.po_id else new.po_id end;
begin
  select status, po_no into v_status, v_no from public.purchase_orders where id = v_po for update;
  if tg_op = 'DELETE' then
    if v_status is null or v_status = 'draft' then return old; end if; -- null: the draft itself is being deleted
    raise exception 'An issued order cannot be edited' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.po_id <> old.po_id then raise exception 'This link cannot change' using errcode = '23514'; end if;
  if v_status = 'draft' and not new.is_adjustment then return new; end if;
  if tg_op = 'INSERT' and new.is_adjustment and v_status in ('issued','closed') then
    perform 1 from public.project_budget_lines where id = new.budget_line_id for update;
    -- Added in 0013: more money needs approval, less money does not.
    if new.unit_price + new.tax > 0 and not exists (select from public.purchase_requests r join public.purchase_request_lines l on l.request_id = r.id where r.id = new.request_id and r.status = 'approved' and r.extra_po_id = new.po_id and l.budget_line_id = new.budget_line_id and app.quote_total(r.quote_id) = new.unit_price + new.tax) then
      raise exception 'A higher price needs an approved request first' using errcode = '23514';
    end if;
    if new.unit_price + new.tax < 0 and new.unit_price + new.tax + (select coalesce(sum(committed), 0) from public.purchase_line_costs where po_id = v_po and budget_line_id = new.budget_line_id) < 0 then
      raise exception 'The order total cannot go below zero' using errcode = '23514';
    end if;
    -- The adjustment carries its own reason. Management still hears about it when it takes the line over budget.
    select b.description into v_line from public.project_budget_lines b join public.budget_line_costs c on c.id = b.id where b.id = new.budget_line_id and new.unit_price + new.tax > 0 and c.committed + new.unit_price + new.tax > c.budget;
    if v_line is not null then
      insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
      select e.id, new.project_id, 'purchase_over', 'Price adjustment over budget: ' || v_no || ' (' || (select name from public.projects where id = new.project_id) || ')', 'poadjust:' || new.id
      from public.employees e where e.role_code in ('admin','management') and e.is_active and not e.is_demo and e.id is distinct from app.current_employee_id() on conflict do nothing;
    end if;
    return new;
  end if;
  raise exception 'An issued order can only take an adjustment' using errcode = '23514';
end $function$;

-- Access --------------------------------------------------------------------------------------------
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('can_review','check_actor','check_limit','quote_total','check_side','approval_right','is_purchasing','purchase_inbox','notify_request','people_who','check_request','after_request','check_request_part',
    'open_request','recommend_purchase','pending_on','reopen_request','review_purchase','decide_purchase','withdraw_purchase','order_purchase','request_increase','save_cover','end_cover','track_return','report_damage','move_return') loop
    execute format('revoke all on function %s from public', f);
  end loop;
end $$;
grant execute on function app.can_review(), app.purchase_inbox(boolean), app.people_who(text, boolean), app.recommend_purchase(uuid, uuid, text, text, jsonb), app.review_purchase(uuid, boolean, text), app.decide_purchase(uuid, text, text), app.withdraw_purchase(uuid, boolean, text),
  app.order_purchase(uuid, date, text, text), app.request_increase(uuid, uuid, uuid, numeric, text, text), app.save_cover(uuid, date, date), app.end_cover(uuid), app.report_damage(uuid, uuid, uuid, numeric, text), app.move_return(uuid, text, date, text, text, text) to id_cos_app;
grant select on approval_cover, purchase_requests, purchase_request_lines, supplier_quotes, supplier_quote_lines, purchase_decisions, supplier_returns to id_cos_app;
-- Column by column: the app can describe a request, never set who approved it.
grant insert (id, project_id, is_demo, kind, title, needed_by, note, task_id, requested_by), update (kind, title, needed_by, note, task_id) on purchase_requests to id_cos_app;
grant insert (id, request_id, project_id, description, qty, unit, sort), update (description, qty, unit, sort), delete on purchase_request_lines to id_cos_app;
grant insert, delete, update (supplier_id, ref, quoted_on, deliver_on, terms, note) on supplier_quotes to id_cos_app;
grant insert, delete, update (unit_price, tax) on supplier_quote_lines to id_cos_app;

create policy read on approval_cover for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy read on purchase_requests for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy add on purchase_requests for insert to id_cos_app with check (requested_by = (select app.current_employee_id()) and (select app.has_permission('core.projects.manage')));
create policy edit on purchase_requests for update to id_cos_app using ((requested_by = (select app.current_employee_id()) and (select app.has_permission('core.projects.manage'))) or (select app.can_buy()));
create policy read on purchase_request_lines for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy write on purchase_request_lines to id_cos_app using ((select app.can_buy()) or ((select app.has_permission('core.projects.manage')) and exists (select from purchase_requests r where r.id = request_id and r.requested_by = (select app.current_employee_id()))));
create policy read on supplier_quotes for select to id_cos_app using ((select app.can_see_cost()));
create policy write on supplier_quotes to id_cos_app using ((select app.can_buy())) with check ((select app.can_buy()));
create policy read on supplier_quote_lines for select to id_cos_app using ((select app.can_see_cost()));
create policy write on supplier_quote_lines to id_cos_app using ((select app.can_buy())) with check ((select app.can_buy()));
create policy read on purchase_decisions for select to id_cos_app using ((select app.can_see_cost()));
create policy read on supplier_returns for select to id_cos_app using ((select app.has_permission('core.projects.view')));
alter policy costs on audit_log using (record_type not in ('project_budget_lines','purchase_order_lines','supplier_quotes','supplier_quote_lines') or (select app.can_see_cost()));

do $$ declare r text; begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on approval_cover, purchase_requests, purchase_request_lines, supplier_quotes, supplier_quote_lines, purchase_decisions, supplier_returns from %I', r);
  end loop;
end $$;
