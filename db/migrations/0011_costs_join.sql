-- Joins costs (0008) to the integrity rules (0009): closed projects, open orders, and notices that end with their reason.

create function app.check_order_project() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  -- Bills for things already bought still arrive after handover, so those stay possible.
  if new.kind <> 'direct' and (tg_op = 'INSERT' or (old.status = 'draft' and new.status = 'issued')) then perform app.check_open_project(new.project_id); end if;
  return new;
end $$;
create trigger check_order_project before insert or update of status on purchase_orders for each row execute function app.check_order_project();

create function app.check_open_orders() returns trigger language plpgsql security definer set search_path to '' as $$
declare n integer;
begin
  select count(*) into n from public.purchase_orders where project_id = new.id and status = 'issued';
  if n > 0 then raise exception '% purchase order(s) are still open. Close or cancel them before completing the project', n using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_orders before update of status on projects for each row
  when (new.status = 'completed' and old.status <> 'completed') execute function app.check_open_orders();

create or replace function app.refresh_purchase_notices() returns void language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id();
begin
  if me is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('notices:' || me, 0));
  with wanted as materialized (
    select o.project_id, 'Delivery overdue: ' || o.po_no || ' from ' || s.name || ' (' || p.project_code || ')' as title, 'polate:' || o.id || ':' || o.expected_on as key
    from public.purchase_orders o join public.projects p on p.id = o.project_id join public.suppliers s on s.id = o.supplier_id
    where o.status = 'issued' and o.kind = 'supply' and o.expected_on < app.today() and p.status = 'active'
      and (p.project_manager_id = me or o.issued_by = me or exists (select from public.employees e join public.departments d on d.id = e.department_id where e.id = me and d.name = 'Admin & Purchasing'))
      and exists (select from public.purchase_order_lines l where l.po_id = o.id and not l.is_adjustment
        and l.qty > (select coalesce(sum(accepted), 0) from public.deliveries d where d.line_id = l.id and d.voided_at is null))
  ), closed as (
    update public.notifications n set closed_at = now(), read_at = coalesce(n.read_at, now())
    where n.employee_id = me and n.kind = 'purchase_overdue' and n.closed_at is null and not exists (select from wanted w where w.key = n.dedupe_key)
  ), reopened as (
    update public.notifications n set closed_at = null, read_at = null from wanted w where n.employee_id = me and n.closed_at is not null and n.dedupe_key = w.key
  )
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select me, w.project_id, 'purchase_overdue', w.title, w.key from wanted w
  where not exists (select from public.notifications n where n.employee_id = me and n.dedupe_key = w.key) on conflict do nothing;
end $$;

revoke all on function app.check_order_project(), app.check_open_orders() from public;
