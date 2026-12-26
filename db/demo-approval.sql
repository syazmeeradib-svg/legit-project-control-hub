-- DEMO DATA for purchase approval: a Boss, Finance, a coordinator, and one request at each step. Every person, supplier and amount is invented.
-- Runs after demo-design.sql; does nothing if a demo request at the approval step is already there.
do $demo$
declare
  t0 date := app.today(); x jsonb; q jsonb; i jsonb; p record; r uuid; quote uuid; best uuid; lid uuid; charges jsonb; k int;
  -- project, asked by, title, kind, needed in days, items [text, qty, unit, budget line], quotations [supplier, unit prices, delivers in days], chosen, why, how far
  plan constant jsonb := '[
    {"p":"DEMO-001","by":"mei","t":"Quartz countertop","k":"supply","d":24,"i":[["Quartz countertop, 20 mm",42,"ft run","Quartz countertop"]],"q":[["Batu Kuarza Utama (Demo)",[305],10],["Stone Gallery Puchong (Demo)",[298],24],["Marmar Jaya Cheras (Demo)",[340],7]],"c":0,"w":"Slab in stock. The cheapest one needs three weeks, after the installation date.","to":"approval"},
    {"p":"DEMO-001","by":"hana","t":"Split units and piping","k":"subcontract","d":18,"i":[["Split units, supply and install",7,"set","Split units and piping"],["Copper piping and trunking",1,"lot","Split units and piping"]],"q":[["Elektrik Maju (Demo)",[4850,6200],16],["Sejuk Teknik Bangi (Demo)",[4700,6900],18]],"c":1,"w":"Lowest total, and one team for units and piping.","to":"review"},
    {"p":"DEMO-002","by":"farah","t":"Sofa and dining set","k":"supply","d":20,"i":[["Three-seater sofa, warm grey",1,"set","Sofa and dining set"],["Dining table with six chairs",1,"set","Sofa and dining set"]],"q":[["Rumah Perabot Semenyih (Demo)",[4600,4300],14],["Kedai Perabot Kajang Baru (Demo)",[4900,4650],10]],"c":0,"w":"Lowest total, client approved the fabric sample.","to":"cover"},
    {"p":"DEMO-004","by":"farah","t":"Display joinery","k":"subcontract","d":21,"i":[["Display shelves, oak laminate",6,"nos","Display joinery"],["Cashier counter",1,"nos","Display joinery"]],"q":[],"to":"open"},
    {"p":"DEMO-007","by":"danial","t":"Kitchen cabinet","k":"subcontract","d":16,"i":[["Kitchen cabinet, melamine finish",28,"ft run","Kitchen cabinet"]],"q":[["Kilang Kabinet Serdang (Demo)",[655],15]],"to":"open"},
    {"p":"DEMO-007","by":"danial","t":"Quartz countertop","k":"supply","d":22,"i":[["Quartz countertop, light grey",24,"ft run","Quartz countertop"]],"q":[["Batu Kuarza Utama (Demo)",[285],12]],"c":0,"w":"Same supplier as the other site.","to":"back"}]';
  who jsonb;
begin
  if not exists (select from public.projects where is_demo) or exists (select from public.purchase_requests where is_demo and status in ('open','approval')) then return; end if;
  insert into public.employees (full_name, email, role_code, job_title, is_demo, avatar) values ('Razak Ismail (Demo)', 'demo.razak@demo.invalid', 'management', 'Director', true, 'b15'), ('Siti Kamariah (Demo)', 'demo.siti@demo.invalid', 'finance', 'Finance Executive', true, 'b11'),
    ('Iqbal Hassan (Demo)', 'demo.iqbal@demo.invalid', 'coordinator', 'Project Coordinator', true, 'b08') on conflict (email) do nothing;
  update public.employees set department_id = (select id from public.departments where name = 'Admin & Purchasing') where email = 'demo.aina@demo.invalid';
  select jsonb_object_agg(split_part(split_part(email, '@', 1), '.', 2), id) into who from public.employees where is_demo;
  delete from public.purchase_orders where is_demo and status = 'draft'; -- the demo draft from before approvals; the first request above replaces it
  insert into public.approval_cover (boss_id, cover_id, from_on, to_on) values ((who->>'razak')::uuid, (who->>'iqbal')::uuid, t0 - 1, t0 + 13);
  for x in select value from jsonb_array_elements(plan) loop
    select * into p from public.projects where project_code = x->>'p' and is_demo; continue when not found;
    perform set_config('app.employee_id', who->>(x->>'by'), true);
    insert into public.purchase_requests (project_id, is_demo, kind, title, needed_by, requested_by) values (p.id, true, x->>'k', x->>'t', t0 + (x->>'d')::int, (who->>(x->>'by'))::uuid) returning id into r;
    k := 0; charges := '{}'; best := null;
    for i in select value from jsonb_array_elements(x->'i') loop
      insert into public.purchase_request_lines (request_id, project_id, description, qty, unit, sort) values (r, p.id, i->>0, (i->>1)::numeric, i->>2, k) returning id into lid; k := k + 1;
      charges := charges || jsonb_build_object(lid, (select b.id from public.project_budget_lines b where b.project_id = p.id and b.description = i->>3 limit 1));
    end loop;
    perform set_config('app.employee_id', who->>'aina', true); k := 0;
    for q in select value from jsonb_array_elements(x->'q') loop
      insert into public.suppliers (name, kind, is_demo, created_by) select q->>0, case when x->>'k' = 'subcontract' then 'subcontractor' else 'supplier' end, true, (who->>'aina')::uuid where not exists (select from public.suppliers where is_demo and name = q->>0);
      insert into public.supplier_quotes (request_id, project_id, is_demo, supplier_id, ref, quoted_on, deliver_on, created_by) values (r, p.id, true, (select id from public.suppliers where is_demo and name = q->>0), 'QT-DEMO-' || (200 + 7 * k + length(x->>'t')), t0 - 2, t0 + (q->>2)::int, (who->>'aina')::uuid) returning id into quote;
      insert into public.supplier_quote_lines (quote_id, request_id, project_id, line_id, unit_price) select quote, r, p.id, l.id, (q->1->>l.sort::int)::numeric from public.purchase_request_lines l where l.request_id = r;
      if k = (x->>'c')::int then best := quote; end if; k := k + 1;
    end loop;
    continue when best is null;
    perform app.recommend_purchase(r, best, x->>'w', null, charges); continue when x->>'to' = 'review';
    perform set_config('app.employee_id', who->>'siti', true);
    if x->>'to' = 'back' then perform app.review_purchase(r, false, 'Only one quotation. Get a second one before we commit.'); continue; end if;
    perform app.review_purchase(r, true, 'Within budget.'); continue when x->>'to' = 'approval';
    perform set_config('app.employee_id', who->>'iqbal', true); perform app.decide_purchase(r, 'approve', null);
  end loop;
end $demo$;
