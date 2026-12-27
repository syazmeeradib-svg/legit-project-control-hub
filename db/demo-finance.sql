-- DEMO DATA for invoices, supplier bills and payments. Every number and amount is invented, the SST rate included: it only shows how the switch works.
-- Runs after demo-sales.sql; does nothing if a demo invoice is already there. An entry that no longer fits, because someone changed the demo project, is left out.
do $demo$
declare
  t0 date := app.today(); who jsonb; x jsonb; m record; o record; b uuid; v numeric;
  -- of: share of the order billed; d: billed days ago; due: days from now; keep: retention %; paid: share paid of what is payable.
  plan constant jsonb := '[
    {"p":"DEMO-001","s":"Kilang Kabinet Serdang (Demo)","no":"KKS-1182","of":0.5,"d":44,"due":-14,"keep":0,"paid":1,"note":"50% deposit for fabrication"},
    {"p":"DEMO-001","s":"Elektrik Maju (Demo)","no":"EM/2026/077","of":0.4,"d":30,"due":-16,"keep":5,"paid":1,"note":"First fix, level 1 and 2"},
    {"p":"DEMO-001","s":"Syarikat Jubin Kajang (Demo)","no":"SJK 20931","of":"arrived","d":5,"due":-2,"keep":0,"paid":0.5},
    {"p":"DEMO-002","s":"Kilang Kabinet Serdang (Demo)","no":"KKS-1204","of":0.4,"d":36,"due":-6,"keep":5,"paid":1,"note":"Carcass delivered to site"},
    {"p":"DEMO-002","s":"Kilang Kabinet Serdang (Demo)","no":"KKS-1219","of":0.35,"d":8,"due":4,"keep":5,"paid":0,"note":"Doors and hardware"},
    {"p":"DEMO-004","s":"Syarikat Jubin Kajang (Demo)","no":"SJK 20958","of":0.5,"d":1,"due":2,"keep":0,"paid":0,"why":"Supplier wants a 50% deposit before the tiles leave the factory"}]';
begin
  if not exists (select from public.projects where is_demo) or exists (select from public.client_invoices where is_demo) then return; end if;
  select jsonb_object_agg(split_part(split_part(email, '@', 1), '.', 2), id) into who from public.employees where is_demo;
  perform set_config('app.employee_id', who->>'siti', true);
  perform app.save_project_billing(id, true, 8, 0, null, 50) from public.projects where project_code = 'DEMO-007' and is_demo;
  perform app.save_project_billing(id, false, 0, 5, 5, 50) from public.projects where project_code = 'DEMO-003' and is_demo;
  -- Every stage that is due, or due within two weeks, was invoiced 14 days before.
  for m in select s.id, s.due_date from public.project_milestones s join public.projects p on p.id = s.project_id where p.is_demo and p.status in ('active','completed') and p.project_code <= 'DEMO-009' and s.kind = 'payment' and s.change_id is null and s.reversed_at is null and s.due_date <= t0 + 14 order by s.due_date, p.project_code loop
    begin perform app.issue_invoice(gen_random_uuid(), m.id, null, null, m.due_date - 14, m.due_date, 0, null, null, null); exception when others then raise notice 'demo invoice left out: %', sqlerrm; end;
  end loop;
  -- One progress claim with retention: work done up to 50% of the contract, 40% already claimed as the deposit.
  begin
    select s.id, round(p.contract_value * 0.1, 2) as claim into m from public.project_milestones s join public.projects p on p.id = s.project_id where p.project_code = 'DEMO-003' and p.is_demo and s.title = '30% before installation' and s.amount_received = 0;
    if found then perform app.issue_invoice(gen_random_uuid(), m.id, m.claim, 'Progress claim no. 1', t0 - 3, t0 + 11, null, 50, null, 'Work done up to the end of last week, as measured on site with the client.'); end if;
  exception when others then raise notice 'demo claim left out: %', sqlerrm; end;
  for x in select value from jsonb_array_elements(plan) loop
    begin
      select z.id into o from public.purchase_orders z join public.projects p on p.id = z.project_id join public.suppliers s on s.id = z.supplier_id where p.is_demo and p.project_code = x->>'p' and s.name = x->>'s' and z.kind <> 'direct' and z.status in ('issued','closed') order by z.created_at limit 1; continue when not found;
      b := gen_random_uuid(); perform set_config('app.employee_id', who->>'siti', true);
      perform app.record_bill(b, o.id, x->>'no', t0 - (x->>'d')::int, t0 + (x->>'due')::int,
        (select jsonb_agg(jsonb_build_object('line', l.id, 'amount', round(case when x->>'of' = 'arrived' then l.total * c.accepted / l.qty else l.total * (x->>'of')::numeric end, 2))) from public.purchase_order_lines l join public.purchase_line_costs c on c.id = l.id where l.po_id = o.id and not l.is_adjustment),
        round((select sum(total) from public.purchase_order_lines where po_id = o.id and not is_adjustment) * case when x->>'of' = 'arrived' then 0 else (x->>'of')::numeric end * (x->>'keep')::numeric / 100, 2), x->>'why', x->>'note');
      select round(app.bill_balance(y) * (x->>'paid')::numeric, 2) into v from public.supplier_bills y where y.id = b;
      if v > 0 then perform app.pay_bill(gen_random_uuid(), b, v, least(t0 - 1, t0 + (x->>'due')::int - 2), 'bank_transfer', 'DEMO-' || upper(left(b::text, 6))); end if;
    exception when others then raise notice 'demo bill left out: %', sqlerrm; end;
  end loop;
end $demo$;
