-- DEMO DATA for the command centre: fictional sales people, one more designer, block pictures and the design stages of the DEMO projects.
-- Runs after demo-data.sql; does nothing if demo designs are already there.
do $demo$
declare
  t0 date := app.today(); r record; p record; d uuid; who uuid; hana uuid; s record;
  -- [project, designer, stages finished, is the next one under way, start, due]
  plan constant jsonb := '[["DEMO-001","mei",6,true,-94,9],["DEMO-002","farah",7,true,-72,2],["DEMO-003","mei",4,true,-30,12],["DEMO-004","danial",5,true,-40,6],["DEMO-005","farah",8,false,-86,-60],
    ["DEMO-006","mei",1,true,-11,28],["DEMO-007","danial",6,true,-18,4],["DEMO-008","farah",0,false,10,44],["DEMO-009","danial",8,false,-138,-110]]';
begin
  if exists (select from public.design_projects x join public.projects q on q.id = x.project_id where q.is_demo) or not exists (select from public.projects where is_demo) then return; end if;
  select id into hana from employees where email = 'demo.hana@demo.invalid'; perform set_config('app.employee_id', hana::text, true);
  insert into employees (full_name, email, role_code, job_title, is_demo) values ('Nadia Rahim (Demo)', 'demo.nadia@demo.invalid', 'client_contact', 'Sales Executive', true), ('Jason Teo (Demo)', 'demo.jason@demo.invalid', 'client_contact', 'Sales Executive', true),
    ('Amir Hakim (Demo)', 'demo.amir@demo.invalid', 'designer', 'Junior Designer', true) on conflict (email) do nothing;
  update employees e set avatar = v.a, design_capacity = v.c from (values ('hana','b03',5),('ravi','b06',5),('mei','b02',3),('danial','b01',4),('farah','b04',4),('zul','b09',5),('aina','b05',5),('nadia','b11',5),('jason','b10',5),('amir','b12',3)) v(k, a, c) where e.email = 'demo.' || v.k || '@demo.invalid';
  update projects set client_contact_id = (select id from employees where email = case when right(project_code, 1)::int % 2 = 1 then 'demo.nadia@demo.invalid' else 'demo.jason@demo.invalid' end) where is_demo and client_contact_id is null;
  for r in select value v from jsonb_array_elements(plan) loop
    select id into p from projects where project_code = r.v->>0 and is_demo; continue when not found;
    select id into who from employees where email = 'demo.' || (r.v->>1) || '@demo.invalid';
    insert into design_projects (project_id, lead_designer_id, design_start, design_due, created_by) values (p.id, who, t0 + (r.v->>4)::int, t0 + (r.v->>5)::int, hana) returning id into d;
    for s in select code, sort, sum(weight) over (order by sort) as upto from design_stage_types where is_active order by sort loop
      insert into design_project_stages (design_project_id, stage_code, due_date) values (d, s.code, t0 + (r.v->>4)::int + round(((r.v->>5)::int - (r.v->>4)::int) * s.upto / 100.0)::int);
      if s.sort <= (r.v->>2)::int then update design_project_stages set status = 'completed', completed_on = least(due_date, t0) where design_project_id = d and stage_code = s.code;
      elsif s.sort = (r.v->>2)::int + 1 and (r.v->>3)::boolean then update design_project_stages set status = 'in_progress' where design_project_id = d and stage_code = s.code; end if;
    end loop;
  end loop;
end $demo$;
