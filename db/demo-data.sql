-- DEMO DATA. Fictional people, clients and projects, all flagged is_demo and coded DEMO-nnn. Dates are relative to the day it runs.
-- Used by npm run db:seed-demo. Refuses to run twice. In a project: milestones are [title, weight, start, due, done], tasks [title, category, person, due, status, priority, milestone].
do $demo$
declare
  t0 date := app.today(); e jsonb := '{}'; ms uuid[]; u uuid; cl uuid; pid uuid; hana uuid; k int; i int := 0; ok boolean; p jsonb; x jsonb; r record; amt numeric;
  people constant jsonb := '{"hana":["Hana Iskandar (Demo)","project_manager","Project Manager"],"ravi":["Ravi Menon (Demo)","project_manager","Project Manager"],"mei":["Mei Ling Tan (Demo)","designer","Senior Designer"],"danial":["Danial Rosli (Demo)","designer","Interior Designer"],"farah":["Farah Nabila (Demo)","designer","Interior Designer"],"zul":["Zulkifli Omar (Demo)","project_manager","Site Supervisor"],"aina":["Aina Sofea (Demo)","client_contact","Purchasing"]}';
  stages constant jsonb := '[["40% deposit",0.4],["30% before installation",0.3],["25% substantial completion",0.25],["5% final balance",0.05]]';
  projects constant jsonb := '[
{"name":"Bukit Seraya Bungalow","client":"Keluarga Rahman","loc":"Bukit Seraya, Shah Alam","region":"klang_valley","cat":"residential","type":"3-storey bungalow","stage":"construction","pm":"hana","value":485000,"sqft":3850,"start":-96,"target":58,"ms":[["Design approval",20,-96,-60,-58],["Wet works and hacking",20,-56,-22,-20],["M&E first fix",20,-20,6,null],["Carpentry installation",25,8,40,null],["Finishing and handover",15,42,58,null]],"tasks":[["Close ceiling after BOMBA sprinkler check","task","zul",4,"in_progress","high",2],["Conduit route for KNX panel","task","zul",-6,"completed","normal",2],["DB relocation inspection","task","zul",-2,"completed","normal",2],["Hairline crack at master bath wall","site_issue","zul",2,"in_progress","urgent",null],["Confirm quartz slab lot number","procurement","aina",5,"in_progress","high",3]],"paid":[194000,0,0,0],"payDue":[-90,7,40,58],"design":[["Kitchen detail drawing",3,"in_progress"],["Wardrobe shop drawing",9,"in_progress"]],"locked":true,"moved":[2,9,"building_management","Management office approved the sprinkler shutdown late"],"change":["Add two power points at pantry","approved",1650]},
{"name":"Residensi Lumina 18-06","client":"Cik Wong","loc":"Cyberjaya","region":"klang_valley","cat":"condominium","type":"Condominium, 1,180 sqft","stage":"installation","pm":"ravi","value":88500,"sqft":1180,"start":-74,"target":-5,"ms":[["Design approval",25,-74,-52,-50],["Fabrication",30,-48,-20,-14],["Installation on site",30,-12,-7,null],["Handover",15,-6,-5,null]],"tasks":[["Install TV cabinet and fluted panel","task","zul",-7,"completed","high",2],["Replace scratched wardrobe door","site_issue","zul",-3,"in_progress","high",2],["Soft-close hinges, missing 6 pcs","procurement","aina",-4,"in_progress","urgent",2]],"paid":[35400,26550,0,0],"payDue":[-70,-14,-5,6],"locked":true,"moved":[2,5,"material","Hinges short by 6 pcs"]},
{"name":"Menara Karya Level 9","client":"Karya Digital Sdn Bhd","loc":"Bangsar South, Kuala Lumpur","region":"klang_valley","cat":"commercial","type":"Office fit-out","stage":"design_approval","pm":"hana","value":620000,"sqft":5200,"start":-32,"target":104,"ms":[["Concept and space plan",15,-32,-12,-11],["Working drawings",20,-10,12,null],["Authority submission",15,14,36,null],["Fit-out works",35,38,92,null],["Testing and handover",15,93,104,null]],"tasks":[["RCP and lighting layout, revision B","design","mei",1,"in_progress","high",1],["Client sign-off on workstation layout","client_approval","hana",-1,"on_hold","high",1],["Acoustic panel sample to client","procurement","aina",8,"not_started","normal",null],["Furniture arrangement plan","design","mei",-4,"completed","normal",1]],"paid":[248000,0,0,0],"payDue":[-28,38,92,104],"design":[["Reflected ceiling plan",1,"in_progress"],["Reception 3D render",6,"in_progress"],["Pantry detail",14,"not_started"]],"change":["Extra meeting room partition","priced",8400]},
{"name":"Sutera Atelier Boutique","client":"Sutera Atelier","loc":"Johor Bahru","region":"southern","cat":"retail","type":"Retail shoplot","stage":"procurement","pm":"ravi","value":146000,"sqft":1420,"start":-41,"target":27,"ms":[["Design approval",25,-41,-21,-19],["Material procurement",25,-18,-2,null],["Shopfront and carpentry",35,0,21,null],["Handover",15,22,27,null]],"tasks":[["Order brass garment rails","procurement","aina",-8,"completed","high",1],["Terrazzo tile delivery from supplier","procurement","aina",3,"in_progress","urgent",1],["Shopfront glass measurement","task","zul",2,"in_progress","normal",2]],"paid":[58400,20000,0,0],"payDue":[-38,4,21,27]},
{"name":"Taman Melur Refurbishment","client":"Puan Salmah","loc":"Kajang","region":"klang_valley","cat":"refurbishment","type":"2-storey terrace","stage":"rectification","pm":"ravi","value":72000,"sqft":1650,"start":-88,"target":6,"ms":[["Design approval",20,-88,-72,-72],["Renovation works",50,-70,-18,-16],["Defect rectification",20,-14,3,null],["Handover",10,4,6,null]],"tasks":[["Touch up PU paint at pantry","site_issue","zul",1,"in_progress","normal",2],["Regrout guest bath","site_issue","zul",-1,"completed","normal",2],["Handover file and warranty cards","task","hana",5,"not_started","normal",3]],"paid":[28800,21600,18000,0],"payDue":[-85,-30,-4,6]},
{"name":"Damai Heights Semi-D","client":"Encik Lim","loc":"Semenyih","region":"klang_valley","cat":"residential","type":"2-storey semi-D","stage":"design_development","pm":"hana","value":215000,"sqft":2780,"start":-12,"target":122,"ms":[["Concept and moodboard",10,-12,2,null],["Working drawings",20,3,28,null],["Site works",40,30,88,null],["Installation",20,89,114,null],["Handover",10,115,122,null]],"tasks":[["Moodboard, Japandi with dark timber","design","danial",-2,"completed","normal",0],["Floor plan option A and B","design","danial",1,"in_progress","high",0],["Site measurement check","task","zul",-7,"completed","normal",0]],"paid":[86000,0,0,0],"payDue":[-10,30,88,122],"design":[["Floor plan options",1,"in_progress"],["Living room 3D model",12,"not_started"]]},
{"name":"Seri Cempaka Kitchen","client":"Keluarga Aziz","loc":"Putrajaya","region":"klang_valley","cat":"refurbishment","type":"Kitchen and dining","stage":"site_preparation","pm":"ravi","value":54000,"sqft":420,"start":-19,"target":33,"ms":[["Design approval",25,-19,-5,-5],["Hacking and wet works",30,-3,11,null],["Cabinet installation",35,14,28,null],["Handover",10,29,33,null]],"tasks":[["Hack existing worktop","task","zul",-1,"completed","normal",1],["Waterproofing test 24 hours","task","zul",6,"not_started","high",1],["Sink model approval","client_approval","farah",3,"on_hold","normal",2]],"paid":[21600,0,0,0],"payDue":[-16,13,28,33]},
{"name":"Harbour View Studio","client":"Encik Prakash","loc":"Iskandar Puteri","region":"southern","cat":"condominium","type":"Studio, 640 sqft","stage":"planning","status":"on_hold","pm":"hana","value":41600,"sqft":640,"start":10,"target":80,"ms":[["Design approval",30,10,30,null],["Works",55,31,74,null],["Handover",15,75,80,null]],"tasks":[["Waiting for vacant possession letter","client_approval","farah",12,"on_hold","normal",null]],"paid":[0,0,0,0],"payDue":[10,31,74,80],"hold":"client"},
{"name":"Persiaran Kenanga Condo","client":"Cik Nurul","loc":"Bangi","region":"klang_valley","cat":"condominium","type":"Condominium, 960 sqft","stage":"handover","status":"completed","pm":"ravi","value":68000,"sqft":960,"start":-140,"target":-24,"doneOn":-26,"ms":[["Design approval",25,-140,-118,-119],["Works",60,-116,-34,-33],["Handover",15,-33,-24,-26]],"tasks":[],"paid":[27200,20400,17000,3400],"payDue":[-136,-60,-34,-24]}]';
begin
  if exists (select from public.projects where is_demo) then raise exception 'Demo data already present'; end if;
  for r in select * from jsonb_each(people) loop
    insert into employees (full_name, email, role_code, job_title, is_demo) values (r.value->>0, 'demo.' || r.key || '@demo.invalid', r.value->>1, r.value->>2, true) returning id into u;
    e := e || jsonb_build_object(r.key, u);
  end loop;
  hana := (e->>'hana')::uuid; perform set_config('app.employee_id', hana::text, true);
  for p in select value from jsonb_array_elements(projects) loop
    i := i + 1; ms := '{}';
    insert into clients (client_code, name, is_demo) values ('DEMO-C' || i, (p->>'client') || ' (Demo)', true) returning id into cl;
    insert into public.projects (project_code, client_id, name, site_location, region, property_type, built_up_sqft, status, stage, category, contract_value, kickoff_date, target_date, completed_on, project_manager_id, created_by, is_demo, hold_cause, hold_note, scope_summary)
    values ('DEMO-' || lpad(i::text, 3, '0'), cl, p->>'name', p->>'loc', (p->>'region')::region, p->>'type', (p->>'sqft')::numeric, coalesce(p->>'status', 'active')::project_status, (p->>'stage')::project_stage, (p->>'cat')::project_category,
      (p->>'value')::numeric, t0 + (p->>'start')::int, t0 + (p->>'target')::int, t0 + (p->>'doneOn')::int, (e->>(p->>'pm'))::uuid, hana, true, (p->>'hold')::delay_cause, case when p ? 'hold' then 'Vacant possession letter' end, 'DEMO DATA. Fictional project for interface testing.')
    returning id into pid;
    insert into project_members (project_id, employee_id, responsibility, added_by)
      select pid, (e->>w)::uuid, people->w->>2, hana from (select p->>'pm' w union select t.value->>2 from jsonb_array_elements(p->'tasks') t) s;
    for r in select value v, ordinality - 1 n from jsonb_array_elements(p->'ms') with ordinality loop
      insert into project_milestones (project_id, title, sort, weight, start_date, due_date, completed_on, verified_by, created_by)
      values (pid, r.v->>0, r.n, (r.v->>1)::numeric, t0 + (r.v->>2)::int, t0 + (r.v->>3)::int - case when (p->'moved'->>0)::int = r.n then (p->'moved'->>1)::int else 0 end,
        t0 + (r.v->>4)::int, case when r.v->>4 is not null then (e->>(p->>'pm'))::uuid end, hana) returning id into u;
      ms := ms || u;
    end loop;
    for k in 0..3 loop
      insert into project_milestones (project_id, kind, title, sort, due_date, amount_due, amount_received, created_by)
      values (pid, 'payment', stages->k->>0, k, t0 + (p->'payDue'->>k)::int, round((p->>'value')::numeric * (stages->k->>1)::numeric, 2), 0, hana) returning id into u;
      amt := (p->'paid'->>k)::numeric;
      if amt > 0 then insert into payment_receipts (id, project_id, milestone_id, amount, received_on, method, reference, recorded_by)
        values (gen_random_uuid(), pid, u, amt, t0 + least((p->'payDue'->>k)::int + 1, 0), 'bank_transfer', 'DEMO-' || i || k, hana); end if;
    end loop;
    if p ? 'locked' then update public.projects set programme_locked_at = now(), programme_locked_by = hana where id = pid; end if;
    if p ? 'moved' then
      k := (p->'moved'->>0)::int; perform set_config('app.delay_cause', p->'moved'->>2, true), set_config('app.delay_note', p->'moved'->>3, true);
      update project_milestones set due_date = t0 + (p->'ms'->k->>3)::int where id = ms[k + 1];
    end if;
    for x in select value from jsonb_array_elements(p->'tasks') loop
      insert into project_tasks (project_id, milestone_id, category, title, assignee_id, due_date, priority, status, completed_at, created_by)
      values (pid, ms[(x->>6)::int + 1], (x->>1)::work_category, x->>0, (e->>(x->>2))::uuid, t0 + (x->>3)::int, (x->>5)::priority, (x->>4)::work_status,
        case when x->>4 = 'completed' then (t0 + (x->>3)::int)::timestamp at time zone 'UTC' end, hana);
    end loop;
    for x in select value from jsonb_array_elements(coalesce(p->'design', '[]')) loop
      insert into project_tasks (project_id, category, title, assignee_id, due_date, status, created_by) values (pid, 'design', x->>0, (e->>'danial')::uuid, t0 + (x->>1)::int, (x->>2)::work_status, hana);
    end loop;
    if p ? 'change' then
      x := p->'change'; ok := x->>1 = 'approved';
      insert into project_tasks (project_id, category, title, assignee_id, due_date, created_by, change_state, change_amount, approved_by_client, approved_on, approval_evidence)
      values (pid, 'change_request', x->>0, (e->>(p->>'pm'))::uuid, t0 + 5, hana, (x->>1)::change_state, (x->>2)::numeric, case when ok then p->>'client' end, case when ok then t0 - 2 end, case when ok then 'WhatsApp message from the client' end) returning id into u;
      if ok then insert into project_milestones (project_id, kind, title, sort, due_date, amount_due, amount_received, change_id, created_by) values (pid, 'payment', 'Change: ' || (x->>0), 100, t0 + 14, (x->>2)::numeric, 0, u, hana); end if;
    end if;
  end loop;
  insert into activity_log (module, project_id, actor_id, action, summary, created_at)
  select 'core.projects', q.id, (e->>who)::uuid, act, txt, now() - make_interval(mins => m) from (values
    ('DEMO-001','zul','site.report','submitted a site report: M&E first fix 70% on Level 2',36), ('DEMO-003','mei','design.upload','uploaded revised drawings: RCP revision B',132),
    ('DEMO-004','aina','procurement.update','updated delivery status: terrazzo tile leaves warehouse this week',300), ('DEMO-005','zul','site.resolved','marked a defect resolved: guest bath regrouted',1200),
    ('DEMO-005','ravi','payment.received','recorded a client payment: RM18,000',1620), ('DEMO-007','zul','task.completed','completed a task: hack existing worktop',1800),
    ('DEMO-006','danial','design.upload','completed the moodboard: Japandi with dark timber',2940)) v(code, who, act, txt, m) join public.projects q on q.project_code = v.code;
end $demo$;
