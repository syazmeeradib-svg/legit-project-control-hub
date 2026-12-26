-- Costs: project budget, suppliers, purchase orders, deliveries and margin.
-- Adds tables, five columns on projects, two views and rules. Changes no existing row.

-- Who may see and commit money ----------------------------------------------------------------------
-- Project data stays open to every working role. Cost and margin do not: the contract value is already open,
-- so anybody who sees the total cost can work out the margin.
insert into role_permissions (role_code, permission_code)
select r, c from unnest(array['admin','management','project_manager']) r, unnest(array['cost.view','cost.manage']) c on conflict do nothing;
create function app.can_see_cost() returns boolean language sql stable security definer set search_path to '' as $$
  select app.has_permission('cost.view') or exists (select from public.employees e join public.departments d on d.id = e.department_id
    where e.id = app.current_employee_id() and e.is_active and e.role_code <> 'viewer' and d.name in ('Accounts','Admin & Purchasing')) $$;
create function app.can_buy() returns boolean language sql stable security definer set search_path to '' as $$
  select app.has_permission('cost.manage') or exists (select from public.employees e join public.departments d on d.id = e.department_id
    where e.id = app.current_employee_id() and e.is_active and e.role_code <> 'viewer' and d.name = 'Admin & Purchasing') $$;

-- Projects ------------------------------------------------------------------------------------------
alter table projects
  add column quotation_ref text check (length(quotation_ref) <= 80),
  add column quotation_date date,
  add column client_sst numeric(14,2) check (client_sst >= 0),
  add column budget_locked_at timestamptz,
  add column budget_locked_by uuid references employees(id),
  add constraint projects_budget_lock_check check ((budget_locked_at is null) = (budget_locked_by is null)),
  add constraint projects_id_is_demo_key unique (id, is_demo);
comment on column projects.client_sst is 'SST contained in the contract value and approved changes. Null means nobody has said yet, and the margin says so.';

create table project_budget_lines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  trade text not null check (length(trim(trade)) between 2 and 40),
  description text not null check (length(trim(description)) between 2 and 200),
  qty numeric(12,2) not null check (qty > 0),
  unit text not null check (length(trim(unit)) between 1 and 20),
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  amount numeric(14,2) not null generated always as (round(qty * unit_cost, 2)) stored,
  provisional boolean not null default false,
  buying_done boolean not null default false,
  change_id uuid,
  original_amount numeric(14,2),
  change_reason text check (length(change_reason) <= 300),
  sort smallint not null default 0, -- keeps rows pasted together in the order they were pasted
  created_by uuid references employees(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (id, project_id),
  foreign key (change_id, project_id) references project_tasks (id, project_id));
create index project_budget_lines_project_id_idx on project_budget_lines (project_id, trade);
create index project_budget_lines_change_id_idx on project_budget_lines (change_id) where change_id is not null;
comment on table project_budget_lines is 'What the company plans to spend. 10 to 30 lines per project, not a full BOQ.';

create table suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 160),
  kind text not null default 'supplier' check (kind in ('supplier','subcontractor')),
  contact text check (length(contact) <= 120), phone text check (length(phone) <= 40), email text check (length(email) <= 160),
  terms text check (length(terms) <= 200),
  is_active boolean not null default true, is_demo boolean not null default false,
  created_by uuid references employees(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (id, is_demo));
create unique index suppliers_name_key on suppliers (is_demo, lower(trim(name)));

create table purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_no text unique,
  project_id uuid not null, is_demo boolean not null default false, supplier_id uuid not null,
  kind text not null check (kind in ('supply','subcontract','direct')),
  status text not null default 'draft' check (status in ('draft','issued','closed','cancelled')),
  expected_on date, task_id uuid,
  receipt_ref text check (length(receipt_ref) <= 80),
  notes text check (length(notes) <= 1000),
  over_reason text check (length(over_reason) <= 300), cancel_reason text check (length(cancel_reason) <= 300),
  issued_by uuid references employees(id), issued_at timestamptz,
  closed_by uuid references employees(id), closed_at timestamptz,
  created_by uuid not null references employees(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (id, project_id),
  foreign key (project_id, is_demo) references projects (id, is_demo),
  foreign key (supplier_id, is_demo) references suppliers (id, is_demo),
  foreign key (task_id, project_id) references project_tasks (id, project_id),
  check (kind <> 'direct' or status = 'draft' or length(trim(coalesce(receipt_ref, ''))) >= 2));
create index purchase_orders_project_id_idx on purchase_orders (project_id, status);
create index purchase_orders_supplier_id_idx on purchase_orders (supplier_id);
create index purchase_orders_task_id_idx on purchase_orders (task_id) where task_id is not null;
comment on table purchase_orders is 'Holds no price, so everyone who receives goods may read it. Prices are on the lines.';

create table purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null, project_id uuid not null, budget_line_id uuid not null,
  description text not null check (length(trim(description)) between 2 and 200),
  qty numeric(12,2) not null check (qty > 0),
  unit text not null check (length(trim(unit)) between 1 and 20),
  unit_price numeric(14,2) not null, tax numeric(14,2) not null default 0,
  total numeric(14,2) not null generated always as (round(qty * unit_price, 2) + tax) stored,
  is_adjustment boolean not null default false,
  reason text check (length(reason) <= 300),
  sort smallint not null default 0,
  created_by uuid references employees(id), created_at timestamptz not null default now(),
  unique (id, po_id),
  foreign key (po_id, project_id) references purchase_orders (id, project_id) on delete cascade,
  foreign key (budget_line_id, project_id) references project_budget_lines (id, project_id),
  check (case when is_adjustment then qty = 1 and length(trim(coalesce(reason, ''))) >= 3 else unit_price >= 0 and tax >= 0 end));
create index purchase_order_lines_po_id_idx on purchase_order_lines (po_id);
create index purchase_order_lines_budget_line_id_idx on purchase_order_lines (budget_line_id);

create table deliveries (
  id uuid not null, line_id uuid not null,
  po_id uuid not null, project_id uuid not null,
  received_on date not null, do_no text check (length(do_no) <= 80),
  accepted numeric(12,2) not null check (accepted >= 0), rejected numeric(12,2) not null default 0 check (rejected >= 0),
  remark text check (length(remark) <= 300),
  received_by uuid not null references employees(id), created_at timestamptz not null default now(),
  voided_at timestamptz, voided_by uuid references employees(id), void_reason text check (length(void_reason) <= 300),
  primary key (id, line_id),
  foreign key (line_id, po_id) references purchase_order_lines (id, po_id),
  foreign key (po_id, project_id) references purchase_orders (id, project_id),
  check (accepted + rejected > 0),
  check ((voided_at is null) = (voided_by is null)),
  check (voided_at is null or length(trim(coalesce(void_reason, ''))) >= 3));
create index deliveries_line_id_idx on deliveries (line_id);
create index deliveries_po_id_idx on deliveries (po_id);
comment on table deliveries is 'One row per order line received. The id comes from the form, so sending the same form twice records it once.';

-- Figures -------------------------------------------------------------------------------------------
create view purchase_line_costs with (security_invoker = true) as
select l.id, l.po_id, l.project_id, l.budget_line_id, l.total, l.qty, coalesce(d.accepted, 0) as accepted,
  case o.status when 'issued' then l.total
    when 'closed' then case when l.is_adjustment or o.kind <> 'supply' then l.total else round(l.total * coalesce(d.accepted, 0) / l.qty, 2) end
    else 0 end::numeric(14,2) as committed
from purchase_order_lines l join purchase_orders o on o.id = l.po_id
left join lateral (select sum(accepted) as accepted from deliveries where line_id = l.id and voided_at is null) d on true;

create view budget_line_costs with (security_invoker = true) as
select b.id, b.project_id, b.amount, case when b.change_id is null or t.change_state = 'approved' then b.amount else 0 end::numeric(14,2) as budget,
  coalesce(c.committed, 0)::numeric(14,2) as committed,
  case when b.buying_done then coalesce(c.committed, 0)
    else greatest(case when b.change_id is null or t.change_state = 'approved' then b.amount else 0 end, coalesce(c.committed, 0)) end::numeric(14,2) as forecast
from project_budget_lines b left join project_tasks t on t.id = b.change_id
left join lateral (select sum(committed) as committed from purchase_line_costs where budget_line_id = b.id) c on true;

create view project_costs with (security_invoker = true) as
select p.id, p.project_code, p.name, p.is_demo, p.status, p.stage, p.contract_value, p.client_sst, p.quotation_ref, p.quotation_date, p.budget_locked_at,
  c.changes, r.revenue, coalesce(b.lines, 0) as lines, b.original, b.budget, coalesce(b.committed, 0)::numeric(14,2) as committed, b.forecast,
  coalesce(b.over_lines, 0) as over_lines, coalesce(b.provisional_open, 0) as provisional_open,
  case when b.lines > 0 and r.revenue > 0 then (r.revenue - b.forecast)::numeric(14,2) end as margin,
  case when b.lines > 0 and r.revenue > 0 then round(100 * (r.revenue - b.forecast) / r.revenue, 1) end as margin_pct
from projects p
left join lateral (select coalesce(sum(amount_due), 0)::numeric(14,2) as changes from project_milestones where project_id = p.id and change_id is not null) c on true
left join lateral (select (p.contract_value + c.changes - coalesce(p.client_sst, 0))::numeric(14,2) as revenue) r on true
left join lateral (select count(*)::integer as lines, sum(l.original_amount) as original, sum(x.budget) as budget, sum(x.committed) as committed, sum(x.forecast) as forecast,
    (count(*) filter (where x.committed > x.budget))::integer as over_lines, (count(*) filter (where l.provisional and not l.buying_done))::integer as provisional_open
  from project_budget_lines l join budget_line_costs x on x.id = l.id where l.project_id = p.id) b on true
where (select app.can_see_cost());

-- What was ordered and what arrived, without prices, for the people who receive goods on site.
create function app.purchase_items(p_demo boolean, p_project uuid default null) returns table (id uuid, po_id uuid, project_id uuid, description text, qty numeric, unit text, accepted numeric, rejected numeric, sort smallint)
language sql stable security definer set search_path to '' as $$
  select l.id, l.po_id, l.project_id, l.description, l.qty, l.unit, coalesce(d.accepted, 0), coalesce(d.rejected, 0), l.sort
  from public.purchase_order_lines l join public.purchase_orders o on o.id = l.po_id
  left join lateral (select sum(accepted) as accepted, sum(rejected) as rejected from public.deliveries where line_id = l.id and voided_at is null) d on true
  where o.is_demo = p_demo and (p_project is null or o.project_id = p_project) and not l.is_adjustment and o.status <> 'draft' and app.has_permission('core.projects.view')
  order by l.sort, l.created_at $$;

-- Rules ---------------------------------------------------------------------------------------------
create function app.check_budget_line() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_locked boolean; v_pid uuid := case when tg_op = 'DELETE' then old.project_id else new.project_id end;
begin
  select budget_locked_at is not null into v_locked from public.projects where id = v_pid for share;
  if tg_op = 'DELETE' then
    if v_locked then raise exception 'A locked budget keeps its lines' using errcode = '23514'; end if;
    return old;
  end if;
  if new.change_id is not null and not exists (select from public.project_tasks where id = new.change_id and category::text = 'change_request') then
    raise exception 'Not a client change request' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    new.original_amount := case when v_locked then 0 end;
    if v_locked and length(trim(coalesce(new.change_reason, ''))) < 3 then raise exception 'The budget is locked, say why' using errcode = 'LP003'; end if;
    return new;
  end if;
  if new.project_id <> old.project_id then raise exception 'This link cannot change' using errcode = '23514'; end if;
  if new.original_amount is distinct from old.original_amount and pg_trigger_depth() < 2 then raise exception 'The agreed budget cannot be edited' using errcode = '23514'; end if;
  if v_locked and pg_trigger_depth() < 2 and (round(new.qty * new.unit_cost, 2) <> old.amount or new.change_id is distinct from old.change_id) and length(trim(coalesce(new.change_reason, ''))) < 3 then
    raise exception 'The budget is locked, say why' using errcode = 'LP003';
  end if;
  return new;
end $$;
create trigger check_rules before insert or update or delete on project_budget_lines for each row execute function app.check_budget_line();

create function app.check_budget_lock() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if (new.budget_locked_at, new.budget_locked_by, new.client_sst) is not distinct from (old.budget_locked_at, old.budget_locked_by, old.client_sst) then return new; end if;
  if app.current_employee_id() is not null and not app.can_buy() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if (new.budget_locked_at, new.budget_locked_by) is distinct from (old.budget_locked_at, old.budget_locked_by) then
    if old.budget_locked_at is not null then raise exception 'The budget is already locked' using errcode = '23514'; end if;
    -- A client change nobody has approved is not part of what was agreed.
    update public.project_budget_lines b set original_amount = case when b.change_id is null or exists (select from public.project_tasks t where t.id = b.change_id and t.change_state = 'approved') then b.amount else 0 end where b.project_id = new.id;
    if not found then raise exception 'Add budget lines first' using errcode = '23514'; end if;
  end if;
  return new;
end $$;
create trigger check_budget_lock before update on projects for each row execute function app.check_budget_lock();

create function app.check_purchase() returns trigger language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id(); v_over text; v_code text; v_project text; v_year smallint := extract(year from app.today()); n integer;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.po_no is not null or new.issued_at is not null or new.closed_at is not null then raise exception 'A new order starts as a draft' using errcode = '23514'; end if;
    return new;
  end if;
  if (new.project_id, new.is_demo, new.created_by) is distinct from (old.project_id, old.is_demo, old.created_by) then raise exception 'This link cannot change' using errcode = '23514'; end if;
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
end $$;
create trigger check_rules before insert or update on purchase_orders for each row execute function app.check_purchase();

create function app.check_purchase_line() returns trigger language plpgsql security definer set search_path to '' as $$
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
end $$;
create trigger check_rules before insert or update or delete on purchase_order_lines for each row execute function app.check_purchase_line();

create function app.check_delivery() returns trigger language plpgsql security definer set search_path to '' as $$
declare l record; v_have numeric;
begin
  select x.po_id, x.project_id, x.qty, x.is_adjustment, o.status, o.kind into l
  from public.purchase_order_lines x join public.purchase_orders o on o.id = x.po_id where x.id = new.line_id for update of o;
  if (new.po_id, new.project_id) is distinct from (l.po_id, l.project_id) then raise exception 'This item is not on this order' using errcode = '23514'; end if;
  if l.status is distinct from 'issued' then raise exception 'This order is not open' using errcode = '23514'; end if;
  if tg_op = 'UPDATE' then
    if old.voided_at is not null or new.voided_at is null
       or (new.id, new.line_id, new.po_id, new.project_id, new.received_on, new.do_no, new.accepted, new.rejected, new.remark, new.received_by, new.created_at)
          is distinct from (old.id, old.line_id, old.po_id, old.project_id, old.received_on, old.do_no, old.accepted, old.rejected, old.remark, old.received_by, old.created_at) then
      raise exception 'A delivery can only be voided' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.voided_at is not null or l.is_adjustment or l.kind <> 'supply' then raise exception 'Nothing to receive on this line' using errcode = '23514'; end if;
  if new.received_on > app.today() then raise exception 'Received date is in the future' using errcode = '23514'; end if;
  select coalesce(sum(accepted), 0) into v_have from public.deliveries where line_id = new.line_id and voided_at is null;
  if v_have + new.accepted > l.qty then raise exception 'More than ordered' using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_rules before insert or update on deliveries for each row execute function app.check_delivery();

-- The linked procurement item finishes when everything has arrived, and reopens if a delivery is voided.
create function app.after_delivery() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_task uuid; v_full boolean;
begin
  select task_id into v_task from public.purchase_orders where id = new.po_id;
  if v_task is null then return null; end if;
  select bool_and(l.qty <= (select coalesce(sum(accepted), 0) from public.deliveries d where d.line_id = l.id and d.voided_at is null)) into v_full
  from public.purchase_order_lines l where l.po_id = new.po_id and not l.is_adjustment;
  if v_full then update public.project_tasks set status = 'completed', completed_at = now(), waiting_for = null where id = v_task and status not in ('completed','cancelled');
  elsif tg_op = 'UPDATE' then update public.project_tasks set status = 'in_progress', completed_at = null where id = v_task and status = 'completed'; end if;
  return null;
end $$;
create trigger finish_task after insert or update on deliveries for each row execute function app.after_delivery();

do $$ declare t text; begin
  foreach t in array array['project_budget_lines','suppliers','purchase_orders','purchase_order_lines','deliveries'] loop
    execute format('create trigger audit after insert or update or delete on %I for each row execute function app.audit_change()', t);
    execute format('alter table %I enable row level security', t);
  end loop;
  foreach t in array array['project_budget_lines','suppliers','purchase_orders'] loop
    execute format('create trigger touch before update on %I for each row execute function app.touch_updated_at()', t);
  end loop;
end $$;

-- Late deliveries reach the project manager, the person who ordered and the purchasing department.
create function app.refresh_purchase_notices() returns void language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id();
begin
  if me is null then return; end if;
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select me, o.project_id, 'purchase_overdue', 'Delivery overdue: ' || o.po_no || ' from ' || s.name || ' (' || p.project_code || ')', 'polate:' || o.id || ':' || o.expected_on
  from public.purchase_orders o join public.projects p on p.id = o.project_id join public.suppliers s on s.id = o.supplier_id
  where o.status = 'issued' and o.kind = 'supply' and o.expected_on < app.today() and p.status = 'active'
    and (p.project_manager_id = me or o.issued_by = me or exists (select from public.employees e join public.departments d on d.id = e.department_id where e.id = me and d.name = 'Admin & Purchasing'))
    and exists (select from public.purchase_order_lines l where l.po_id = o.id and not l.is_adjustment
      and l.qty > (select coalesce(sum(accepted), 0) from public.deliveries d where d.line_id = l.id and d.voided_at is null))
  on conflict do nothing;
end $$;

-- Access --------------------------------------------------------------------------------------------
revoke all on function app.can_see_cost(), app.can_buy(), app.purchase_items(boolean, uuid), app.refresh_purchase_notices(), app.check_budget_line(), app.check_budget_lock(), app.check_purchase(), app.check_purchase_line(), app.check_delivery(), app.after_delivery() from public;
grant execute on function app.can_see_cost(), app.can_buy(), app.purchase_items(boolean, uuid), app.refresh_purchase_notices() to id_cos_app;
grant select on purchase_line_costs, budget_line_costs, project_costs to id_cos_app;
grant select, insert, update on suppliers, deliveries to id_cos_app;
grant select, insert, update, delete on project_budget_lines, purchase_orders, purchase_order_lines to id_cos_app;

create policy read on suppliers for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy add on suppliers for insert to id_cos_app with check ((select app.can_buy()));
create policy edit on suppliers for update to id_cos_app using ((select app.can_buy()));
create policy read on project_budget_lines for select to id_cos_app using ((select app.can_see_cost()));
create policy add on project_budget_lines for insert to id_cos_app with check ((select app.can_buy()));
create policy edit on project_budget_lines for update to id_cos_app using ((select app.can_buy()));
create policy remove on project_budget_lines for delete to id_cos_app using ((select app.can_buy()));
create policy read on purchase_orders for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy add on purchase_orders for insert to id_cos_app with check (created_by = (select app.current_employee_id()) and (select app.can_buy()));
create policy edit on purchase_orders for update to id_cos_app using ((select app.can_buy()));
create policy remove on purchase_orders for delete to id_cos_app using (status = 'draft' and (select app.can_buy()));
create policy read on purchase_order_lines for select to id_cos_app using ((select app.can_see_cost()));
create policy add on purchase_order_lines for insert to id_cos_app with check ((select app.can_buy()));
create policy edit on purchase_order_lines for update to id_cos_app using ((select app.can_buy()));
create policy remove on purchase_order_lines for delete to id_cos_app using ((select app.can_buy()));
-- Anyone who works on site may record what arrived. Undoing it is theirs or a buyer's.
create policy read on deliveries for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy add on deliveries for insert to id_cos_app with check (received_by = (select app.current_employee_id()) and (select app.has_permission('core.projects.manage')));
create policy void on deliveries for update to id_cos_app using (received_by = (select app.current_employee_id()) or (select app.can_buy()))
  with check (voided_by = (select app.current_employee_id()) and (select app.has_permission('core.projects.manage')));
-- The history stores whole rows, so prices would leak through it without this.
create policy costs on audit_log as restrictive for select to id_cos_app
  using (record_type not in ('project_budget_lines','purchase_order_lines') or (select app.can_see_cost()));

do $$ declare r text; begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on project_budget_lines, suppliers, purchase_orders, purchase_order_lines, deliveries, purchase_line_costs, budget_line_costs, project_costs from %I', r);
  end loop;
end $$;
