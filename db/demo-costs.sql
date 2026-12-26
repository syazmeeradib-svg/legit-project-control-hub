-- DEMO DATA for the Costs module. Adds fictional budgets, suppliers and orders to the existing DEMO projects.
-- Every amount is invented. Runs after demo-data.sql; does nothing if demo budgets are already there.
do $demo$
declare
  t0 date := app.today(); who uuid; pm uuid; p record; l jsonb; o jsonb; x jsonb; bid uuid; po uuid; lid uuid; did uuid; sup uuid; tid uuid; k int; names jsonb;
  suppliers constant jsonb := '[["Kilang Kabinet Serdang (Demo)","subcontractor","Encik Hafiz","30 days"],["Syarikat Jubin Kajang (Demo)","supplier","Puan Lina","Cash on delivery"],["Elektrik Maju (Demo)","subcontractor","Mr Kumar","14 days"],["Batu Kuarza Utama (Demo)","supplier","Ms Chong","50% deposit"],["Kedai Perkakas Semenyih (Demo)","supplier",null,"Cash"]]';
  -- [trade, description, qty, unit, unit cost, provisional]; orders use the line number; amounts are per unit.
  plan constant jsonb := '[
  {"code":"DEMO-001","lock":true,"quote":"Q-DEMO-101","sst":0,"lines":[["Wet works","Hacking, screed and waterproofing",1,"lot",48000,false],["Flooring","Porcelain tile 600 x 600",3100,"sqft",9.5,false],["Electrical","Wiring and points",1,"lot",39500,false],["Ceiling and partition","Plaster ceiling",2900,"sqft",6.8,false],["Carpentry","Kitchen cabinet and island",46,"ft run",780,false],["Carpentry","Wardrobes, five bedrooms",74,"ft run",620,false],["Countertop and stone","Quartz countertop",42,"ft run",310,true],["Painting and wall finishes","Painting",1,"lot",18500,false],["Air-conditioning","Split units and piping",1,"lot",42000,false],["Doors and hardware","Doors, locks and hinges",1,"lot",31000,false],["Preliminaries","Site protection and disposal",1,"lot",22000,false]],
   "orders":[{"kind":"subcontract","sup":0,"due":30,"items":[[4,"Kitchen cabinet and island, shop drawing KC-01",46,"ft run",770,0],[5,"Wardrobes W1 to W5",74,"ft run",610,0]]},{"kind":"supply","sup":1,"due":-4,"items":[[1,"Porcelain tile 600 x 600, matt beige",3100,"sqft",9.2,0]],"got":[2100,40]},{"kind":"subcontract","sup":2,"due":9,"items":[[2,"Wiring and points, all levels",1,"lot",39500,0]]},{"kind":"direct","sup":4,"ref":"INV-DEMO-77","items":[[0,"Waterproofing membrane",12,"set",285,0]]},{"kind":"supply","sup":3,"due":24,"draft":true,"items":[[6,"Quartz countertop, 20 mm",42,"ft run",325,0]]}]},
  {"code":"DEMO-002","lock":true,"quote":"Q-DEMO-108","sst":0,"lines":[["Carpentry","Built-in cabinets",58,"ft run",560,false],["Electrical","Lighting points",24,"point",85,false],["Painting and wall finishes","Painting",1,"lot",5200,false],["Loose furniture","Sofa and dining set",1,"lot",9800,true],["Flooring","Vinyl plank",1180,"sqft",8.2,false],["Preliminaries","Protection and management deposit",1,"lot",4800,false]],
   "orders":[{"kind":"subcontract","sup":0,"due":3,"over":"Client added a study desk, change request to follow","items":[[0,"Built-in cabinets",58,"ft run",610,0]]},{"kind":"direct","sup":4,"ref":"INV-DEMO-81","items":[[1,"Downlight fittings",24,"nos",46,0]]}]},
  {"code":"DEMO-004","lock":false,"quote":"Q-DEMO-112","sst":null,"lines":[["Flooring","Terrazzo tile",1250,"sqft",21,false],["Glass and metal","Shopfront",1,"lot",28000,false],["Carpentry","Display joinery",1,"lot",36500,false],["Electrical","Track lighting",1,"lot",9200,true]],
   "orders":[{"kind":"supply","sup":1,"due":4,"items":[[0,"Terrazzo tile 800 x 800",1250,"sqft",20.5,0]]}]},
  {"code":"DEMO-007","lock":true,"quote":"Q-DEMO-120","sst":0,"lines":[["Carpentry","Kitchen cabinet",28,"ft run",640,false],["Countertop and stone","Quartz countertop",24,"ft run",290,false],["Wet works","Hacking and tiling",1,"lot",8600,false],["Electrical","Wiring and points",1,"lot",4600,false]],"orders":[]}]';
begin
  set local client_min_messages = warning;
  select id into who from public.employees where is_demo and email = 'demo.hana@demo.invalid';
  if who is null or exists (select from public.project_budget_lines b join public.projects q on q.id = b.project_id where q.is_demo) then return; end if;
  perform set_config('app.employee_id', who::text, true);
  names := '[]';
  for x in select value from jsonb_array_elements(suppliers) loop
    insert into public.suppliers (name, kind, contact, terms, is_demo, created_by) values (x->>0, x->>1, x->>2, x->>3, true, who) returning id into sup; names := names || to_jsonb(sup);
  end loop;
  for l in select value from jsonb_array_elements(plan) loop
    select * into p from public.projects where project_code = l->>'code' and is_demo; continue when not found;
    create temp table if not exists demo_line (n int, id uuid) on commit drop; delete from demo_line; k := 0;
    for x in select value from jsonb_array_elements(l->'lines') loop
      insert into public.project_budget_lines (project_id, trade, description, qty, unit, unit_cost, provisional, created_by) values (p.id, x->>0, x->>1, (x->>2)::numeric, x->>3, (x->>4)::numeric, (x->>5)::boolean, who) returning id into bid;
      insert into demo_line values (k, bid); k := k + 1;
    end loop;
    update public.projects set quotation_ref = l->>'quote', quotation_date = kickoff_date - 14, client_sst = (l->>'sst')::numeric, budget_locked_at = case when (l->>'lock')::boolean then now() end, budget_locked_by = case when (l->>'lock')::boolean then who end where id = p.id;
    for o in select value from jsonb_array_elements(l->'orders') loop
      insert into public.purchase_orders (project_id, is_demo, supplier_id, kind, expected_on, receipt_ref, created_by) values (p.id, true, (names->>(o->>'sup')::int)::uuid, o->>'kind', t0 + (o->>'due')::int, o->>'ref', who) returning id into po;
      k := 0;
      for x in select value from jsonb_array_elements(o->'items') loop
        insert into public.purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, tax, sort, created_by) select po, p.id, d.id, x->>1, (x->>2)::numeric, x->>3, (x->>4)::numeric, (x->>5)::numeric, k, who from demo_line d where d.n = (x->>0)::int returning id into lid; k := k + 1;
      end loop;
      if not coalesce((o->>'draft')::boolean, false) then
        update public.purchase_orders set status = case when o->>'kind' = 'direct' then 'closed' else 'issued' end, over_reason = o->>'over' where id = po;
        if o ? 'got' then insert into public.deliveries (id, line_id, po_id, project_id, received_on, do_no, accepted, rejected, remark, received_by) values (gen_random_uuid(), lid, po, p.id, t0 - 5, 'DO-DEMO-9', (o->'got'->>0)::numeric, (o->'got'->>1)::numeric, 'Two boxes chipped', who); end if;
      end if;
    end loop;
  end loop;
end $demo$;
