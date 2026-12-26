-- DEMO DATA for Sales: one project at each step before the order, one lost, and the quotation behind a running project. Every client, price and cost is invented.
-- Runs after demo-site.sql; does nothing if a demo enquiry is already there.
do $demo$
declare
  t0 date := app.today(); who jsonb; x jsonb; l jsonb; r jsonb; pid uuid; q uuid; q2 uuid; lid uuid; cl uuid; k int; i int := 9; v numeric; sales uuid;
  terms constant text := '50% deposit on confirmation, 40% before installation, 10% at handover.';
  excl constant text := 'Appliances, management office deposit, authority fees, and work outside office hours.';
  -- by: sales person, d: days ago it came in, to: how far, lines [area, trade, description, qty, unit, rate, cost]
  plan constant jsonb := '[
    {"n":"Bukit Kemuning Terrace","c":"Encik Suresh","ph":"012-000 0110","loc":"Bukit Kemuning, Shah Alam","cat":"residential","type":"2-storey terrace, 1,900 sqft","by":"nadia","d":2,"budget":120000,"in":150,"scope":"Whole house for a family of five. Warm timber and off-white. Wants a dry and a wet kitchen, and a study for two children. No glossy laminate.","to":"brief"},
    {"n":"Residensi Teratai 09-11","c":"Puan Farhana","ph":"012-000 0111","loc":"Putrajaya","cat":"condominium","type":"Condominium, 1,050 sqft","by":"jason","d":9,"budget":65000,"in":95,"scope":"Living, dining and master bedroom. Japandi, light oak, plenty of closed storage. Ground floor lift is small, so long panels go up in two pieces.","to":"concept"},
    {"n":"Kopi Lorong Cafe","c":"Lorong Kopi Enterprise","ph":"012-000 0112","loc":"Kajang","cat":"commercial","type":"Shoplot, 980 sqft","by":"nadia","d":15,"budget":90000,"in":60,"scope":"Counter, kitchen partition and seating for 32. Dark metal and warm plaster look. Opens before the school holidays.","to":"approval","valid":30,"lines":[
      ["Whole shop","Preliminaries","Site protection, tools and disposal",1,"lot",4200,3100],["Whole shop","Electrical","Power points, lighting circuits and distribution board",1,"lot",14800,10900],["Whole shop","Flooring","Cement-look porcelain tile 600 x 600, supply and lay",860,"sqft",14.5,10.2],
      ["Counter","Carpentry","Service counter with fluted front, 18 mm HMR board",16,"ft run",980,690],["Counter","Countertop and stone","Quartz top 20 mm with drop edge",16,"ft run",420,298],["Kitchen","Ceiling and partition","Moisture-resistant partition, full height",310,"sqft",16.8,11.9],["Seating","Loose furniture","Dining table with four chairs",8,"set",1250,null]]},
    {"n":"Vista Meranti 15-03","c":"Encik Hafiz","ph":"012-000 0113","loc":"Semenyih","cat":"condominium","type":"Condominium, 900 sqft","by":"jason","d":26,"budget":60000,"in":80,"scope":"Kitchen, TV wall and two wardrobes. Client has a quotation from another company at RM52,000.","to":"revised","valid":21,"lines":[
      ["Kitchen","Carpentry","Base and wall cabinets, melamine with ABS edging",22,"ft run",820,585],["Kitchen","Countertop and stone","Quartz countertop 20 mm",13,"ft run",410,290],["Living","Carpentry","TV cabinet with fluted back panel",10,"ft run",890,620],["Bedrooms","Carpentry","Full-height wardrobe, soft-close hinges",15,"ft run",980,690],["Whole unit","Painting and wall finishes","Two coats, two colours",1,"lot",4600,3300]]},
    {"n":"Klinik Sri Bestari","c":"Klinik Sri Bestari Sdn Bhd","ph":"012-000 0114","loc":"Bangi","cat":"commercial","type":"Clinic, 1,600 sqft","by":"nadia","d":48,"budget":null,"in":110,"scope":"Reception, two consultation rooms, treatment room and pharmacy counter. Easy to clean surfaces.","to":"expired","valid":-3,"lines":[
      ["Reception","Carpentry","Reception and pharmacy counter, solid surface top",24,"ft run",1450,1030],["Reception","Ceiling and partition","Plaster ceiling with cove light",620,"sqft",13.5,9.4],["Consultation rooms","Doors and hardware","Flush door with vision panel and lever set",4,"set",1680,1190],["Consultation rooms","Carpentry","Doctor desk with overhead cabinet",2,"set",4900,3450],["Treatment room","Flooring","Homogeneous vinyl sheet with coved skirting",420,"sqft",19.8,14.1],["Whole clinic","Electrical","Power, data and lighting",1,"lot",21500,16200]]},
    {"n":"Laman Impiana Kitchen","c":"Puan Rohana","ph":"012-000 0115","loc":"Rawang","cat":"refurbishment","type":"Kitchen, 210 sqft","by":"jason","d":60,"budget":25000,"in":20,"scope":"Replace the kitchen, keep the tiles.","to":"lost","valid":-14,"lines":[
      ["Kitchen","Demolition and hacking","Take out old cabinets and dispose",1,"lot",1800,1250],["Kitchen","Carpentry","Base and wall cabinets, plywood carcass",24,"ft run",1050,760],["Kitchen","Countertop and stone","Quartz countertop 20 mm",14,"ft run",430,300]]},
    {"code":"DEMO-006","by":"jason","to":"accepted","valid":10,"lines":[
      ["Whole house","Preliminaries","Site protection, tools, cleaning and disposal",1,"lot",12500,9200],["Whole house","Electrical","Rewiring, lighting points and distribution board",1,"lot",31800,23900],["Whole house","Ceiling and partition","Plaster ceiling with shadow gap",2100,"sqft",12,8.4],["Whole house","Painting and wall finishes","Sealer and two coats",1,"lot",14400,10600],
      ["Living","Carpentry","TV wall, timber veneer with stone base",18,"ft run",1450,1020],["Kitchen","Carpentry","Dry and wet kitchen cabinets",38,"ft run",950,675],["Kitchen","Countertop and stone","Quartz countertop and splashback",32,"ft run",460,325],["Bedrooms","Carpentry","Wardrobes, four bedrooms",42,"ft run",1040,735],["Bathrooms","Wet works","Retile three bathrooms",3,"nos",3500,2600]]}]';
begin
  if not exists (select from public.projects where is_demo) or exists (select from public.client_quotes where is_demo) then return; end if;
  select jsonb_object_agg(split_part(split_part(email, '@', 1), '.', 2), id) into who from public.employees where is_demo;
  for x in select value from jsonb_array_elements(plan) loop
    sales := (who->>(x->>'by'))::uuid; perform set_config('app.employee_id', sales::text, true);
    if x ? 'code' then
      select id, contract_value into pid, v from public.projects where project_code = x->>'code' and is_demo; continue when not found or v is distinct from 215000;
      update public.projects set contract_value = null where id = pid;
    else
      i := i + 1;
      insert into public.clients (client_code, name, phone, is_demo) values ('DEMO-C' || i, (x->>'c') || ' (Demo)', x->>'ph', true) returning id into cl;
      insert into public.projects (project_code, client_id, name, site_location, region, category, property_type, status, stage, client_contact_id, target_date, client_budget, scope_summary, created_by, created_at, is_demo)
      values ('DEMO-' || lpad(i::text, 3, '0'), cl, x->>'n', x->>'loc', 'klang_valley', (x->>'cat')::public.project_category, x->>'type', 'proposal', 'planning', sales, t0 + (x->>'in')::int, (x->>'budget')::numeric, x->>'scope', sales, now() - (x->>'d')::int * interval '1 day', true) returning id into pid;
      insert into public.activity_log (module, project_id, actor_id, action, summary, created_at) values ('core.projects', pid, sales, 'enquiry.created', 'took a new enquiry: ' || (x->>'n'), now() - (x->>'d')::int * interval '1 day');
      if x->>'to' <> 'brief' then
        insert into public.design_projects (project_id, lead_designer_id, design_start, design_due, created_by) values (pid, (who->>'farah')::uuid, t0 - (x->>'d')::int + 2, t0 - (x->>'d')::int + 16, (who->>'hana')::uuid) returning id into lid;
        insert into public.design_project_stages (design_project_id, stage_code, due_date) select lid, code, t0 - (x->>'d')::int + 16 from public.design_stage_types where is_active;
        update public.design_project_stages set status = case when x->>'to' = 'concept' then 'in_progress' else 'completed' end::public.work_status, completed_on = case when x->>'to' <> 'concept' then least(due_date, t0) end where design_project_id = lid and stage_code = (select code from public.design_stage_types where is_active order by sort limit 1);
      end if;
    end if;
    continue when not x ? 'lines';
    insert into public.client_quotes (project_id, is_demo, valid_until, terms, exclusions, prepared_by) values (pid, true, t0 + 30, terms, excl, sales) returning id into q; k := 0;
    for l in select value from jsonb_array_elements(x->'lines') loop
      insert into public.client_quote_lines (quote_id, project_id, sort, area, trade, description, qty, unit, rate) values (q, pid, k, l->>0, l->>1, l->>2, (l->>3)::numeric, l->>4, (l->>5)::numeric) returning id into lid; k := k + 1;
      if l->>6 is not null then insert into public.client_quote_costs (line_id, quote_id, project_id, unit_cost, updated_by) values (lid, q, pid, (l->>6)::numeric, (who->>'aina')::uuid); end if;
    end loop;
    if x ? 'code' and app.client_quote_total(q) <> 215000 then raise exception 'The demo quotation of % comes to %', x->>'code', app.client_quote_total(q); end if;
    perform app.submit_client_quote(q); continue when x->>'to' = 'approval';
    perform set_config('app.employee_id', who->>'razak', true); perform app.decide_client_quote(q, true, null);
    perform set_config('app.employee_id', sales::text, true); perform app.send_client_quote(q, t0);
    -- Moved back in time, so the pipeline shows quotations of different ages.
    k := case x->>'to' when 'accepted' then 20 when 'revised' then 12 when 'expired' then 33 else 40 end;
    if x->>'to' = 'accepted' then perform app.answer_client_quote(q, true, t0, 'Encik Lim', 'Signed quotation, in Documents', null, 'none', null, null); end if;
    update public.client_quotes set created_at = now() - (k + 2) * interval '1 day', submitted_at = now() - (k + 1) * interval '1 day', approved_at = now() - (k + 1) * interval '1 day', sent_on = t0 - k, answered_on = case when status = 'accepted' then t0 - 14 end where id = q;
    update public.client_quote_decisions set created_at = now() - case action when 'accepted' then 14 when 'sent' then k else k + 1 end * interval '1 day' where quote_id = q;
    if x->>'to' = 'accepted' then update public.projects set quotation_date = t0 - k, confirmed_on = t0 - 14 where id = pid; end if;
    if x->>'to' = 'revised' then -- the client asked for less, so a second round is with them while a third is being corrected
      q2 := gen_random_uuid(); perform app.revise_client_quote(q, q2); update public.client_quotes set discount = 1500, note = 'Wardrobe carcass changed to melamine, as agreed on site.', valid_until = t0 + 21 where id = q2;
      update public.client_quote_lines set rate = 890 where quote_id = q2 and area = 'Bedrooms'; update public.client_quote_costs c set unit_cost = 640 from public.client_quote_lines z where z.id = c.line_id and c.quote_id = q2 and z.area = 'Bedrooms';
      perform app.submit_client_quote(q2); perform set_config('app.employee_id', who->>'razak', true); perform app.decide_client_quote(q2, true, 'Hold the discount at RM1,500.'); perform set_config('app.employee_id', sales::text, true); perform app.send_client_quote(q2, t0);
    end if;
    -- "Valid until" is fixed once a quotation is sent, so for the demo it is set with the rule off for a moment.
    if x->>'to' in ('expired', 'lost') then alter table public.client_quotes disable trigger check_rules; update public.client_quotes set valid_until = t0 + (x->>'valid')::int where id = q; alter table public.client_quotes enable trigger check_rules; end if;
    if x->>'to' = 'lost' then perform app.lose_enquiry(pid, 'price', 'Went with a cabinet maker without design service.'); update public.projects set lost_on = t0 - 10 where id = pid; end if;
    delete from public.notifications where project_id = pid and kind = 'quote';
  end loop;
  perform set_config('app.employee_id', '', true);
end $demo$;
