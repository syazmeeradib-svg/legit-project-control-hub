-- Sales: a project starts as an enquiry, gets a quotation with its BOQ, the Boss approves it, the client answers, and an accepted quotation sets the contract value and the cost budget.
-- Adds four tables and eight columns. Client changes, payments, the budget and files stay in the tables they are in. The step in the pipeline is worked out, never typed.
-- Going back: a project that is still an enquiry becomes 'active', then the four tables, the columns and the functions can be dropped. The unused value stays in project_status, which does no harm.

-- Not confirmed by the client yet, so it is not counted as a running, late or paying project. Compared as text in this file: a new value cannot be used in the transaction that adds it.
alter type project_status add value if not exists 'proposal' before 'active';

insert into role_permissions (role_code, permission_code) values ('client_contact', 'sales.manage'), ('admin', 'sales.manage'), ('management', 'sales.manage'), ('management', 'sales.approve') on conflict do nothing;

alter table projects add column client_budget numeric(14,2) check (client_budget >= 0), add column confirmed_on date,
  add column lost_reason text check (lost_reason in ('price','other_company','postponed','no_reply','not_our_scope','other')), add column lost_note text check (length(lost_note) <= 300), add column lost_on date,
  add constraint projects_lost_check check ((lost_reason is null) = (lost_on is null) and (lost_note is null or lost_reason is not null));
comment on column projects.client_budget is 'What the client said they can spend, noted at the enquiry. Not a price and not used in any total.';

-- Prices to the client. The cost of the same line is in its own table, so a salesperson can quote without seeing it.
create table client_quotes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null, is_demo boolean not null default false, revision smallint not null default 0,
  status text not null default 'draft' check (status in ('draft','approval','approved','sent','accepted','declined','replaced','withdrawn')),
  valid_until date, discount numeric(14,2) not null default 0 check (discount >= 0), sst numeric(14,2) not null default 0 check (sst >= 0),
  terms text check (length(terms) <= 2000), exclusions text check (length(exclusions) <= 2000), note text check (length(note) <= 1000),
  prepared_by uuid not null references employees(id), submitted_by uuid references employees(id), submitted_at timestamptz,
  approved_by uuid references employees(id), approved_at timestamptz, approved_for uuid references employees(id),
  sent_on date, sent_by uuid references employees(id),
  answered_on date, answered_by text check (length(answered_by) <= 120), answer_evidence text check (length(answer_evidence) <= 300), decline_reason text check (length(decline_reason) <= 300), answer_noted_by uuid references employees(id),
  last_note text check (length(last_note) <= 300), last_note_by uuid references employees(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (project_id, revision), unique (id, project_id),
  foreign key (project_id, is_demo) references projects (id, is_demo),
  check ((approved_by is null) = (approved_at is null)), check (status not in ('approved','sent','accepted') or approved_by is not null), check (status not in ('sent','accepted','declined') or sent_on is not null),
  check ((status in ('accepted','declined')) = (answered_on is not null)), check (status <> 'accepted' or (answered_by is not null and answer_evidence is not null)), check (approved_by is distinct from prepared_by and approved_by is distinct from submitted_by or approved_by is null));
create unique index client_quotes_one_working on client_quotes (project_id) where status in ('draft','approval','approved');
create unique index client_quotes_one_sent on client_quotes (project_id) where status = 'sent';
create unique index client_quotes_one_accepted on client_quotes (project_id) where status = 'accepted';
comment on table client_quotes is 'One row per revision. Nothing in it changes after it leaves draft except the step it is at.';

create table client_quote_lines (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null, project_id uuid not null, sort smallint not null default 0,
  area text not null check (length(trim(area)) between 1 and 80), trade text not null check (length(trim(trade)) between 2 and 40),
  description text not null check (length(trim(description)) between 2 and 500),
  qty numeric(12,2) not null check (qty > 0), unit text not null check (length(trim(unit)) between 1 and 20), rate numeric(14,2) not null check (rate >= 0),
  amount numeric(14,2) not null generated always as (round(qty * rate, 2)) stored,
  unique (id, quote_id),
  foreign key (quote_id, project_id) references client_quotes (id, project_id));
create index client_quote_lines_quote_id_idx on client_quote_lines (quote_id, sort);
create table client_quote_costs (
  line_id uuid primary key, quote_id uuid not null, project_id uuid not null, unit_cost numeric(14,2) not null check (unit_cost >= 0),
  updated_by uuid not null references employees(id), updated_at timestamptz not null default now(),
  foreign key (line_id, quote_id) references client_quote_lines (id, quote_id) on delete cascade,
  foreign key (quote_id, project_id) references client_quotes (id, project_id));
create index client_quote_costs_quote_id_idx on client_quote_costs (quote_id);
comment on table client_quote_costs is 'What each line is expected to cost the company. Read only by people who may see costs.';

create table client_quote_decisions (
  id bigint generated always as identity primary key, quote_id uuid not null, project_id uuid not null,
  action text not null check (action in ('submitted','approved','sent_back','taken_back','sent','accepted','declined','replaced','withdrawn','undone')),
  by_id uuid not null references employees(id), for_id uuid references employees(id), note text check (length(note) <= 300), amount numeric(14,2), created_at timestamptz not null default now(),
  foreign key (quote_id, project_id) references client_quotes (id, project_id));
create index client_quote_decisions_quote_id_idx on client_quote_decisions (quote_id, id);
create index client_quote_decisions_project_id_idx on client_quote_decisions (project_id);

-- What an accepted quotation put in the budget and the payment plan, so a wrongly recorded answer can be taken out again.
alter table project_budget_lines add column quote_id uuid, add constraint project_budget_lines_quote_fkey foreign key (quote_id, project_id) references client_quotes (id, project_id);
alter table project_milestones add column quote_id uuid, add constraint project_milestones_quote_fkey foreign key (quote_id, project_id) references client_quotes (id, project_id);
create index project_budget_lines_quote_id_idx on project_budget_lines (quote_id) where quote_id is not null;
create index project_milestones_quote_id_idx on project_milestones (quote_id) where quote_id is not null;

-- Who ----------------------------------------------------------------------------------------------
create function app.can_see_quotes() returns boolean language sql stable security definer set search_path to '' as $$ select app.has_permission('sales.manage') or app.can_see_cost() $$;
create function app.can_cost_quotes() returns boolean language sql stable security definer set search_path to '' as $$ select app.can_see_cost() and (app.can_buy() or app.has_permission('sales.manage')) $$;
/* The Boss first. Otherwise a cover that runs today, for a Boss who had no part in this quotation. */
create function app.client_quote_right(q public.client_quotes) returns table (how text, for_id uuid) language sql stable security definer set search_path to '' as $$
  select 'boss', null::uuid where app.has_permission('sales.approve')
  union all (select 'cover', c.boss_id from public.approval_cover c join public.employees b on b.id = c.boss_id
    where not app.has_permission('sales.approve') and app.has_permission('purchase.cover') and c.cover_id = app.current_employee_id() and c.ended_at is null and app.today() between c.from_on and c.to_on
      and b.is_active and exists (select from public.role_permissions p where p.role_code = b.role_code and p.permission_code = 'sales.approve') and b.is_demo = q.is_demo and c.boss_id not in (q.prepared_by, q.submitted_by) order by c.created_at limit 1) $$;
create function app.client_quote_total(p_quote uuid) returns numeric language sql stable security definer set search_path to '' as $$
  select (coalesce((select sum(amount) from public.client_quote_lines where quote_id = q.id), 0) - q.discount + q.sst)::numeric(14,2) from public.client_quotes q where q.id = p_quote $$;
create function app.client_quote_no(p_code text, p_revision integer) returns text language sql immutable set search_path to '' as $$ select 'Q-' || p_code || case when p_revision > 0 then ' Rev ' || p_revision else '' end $$;
/* Quotations where the next step is mine: to approve, to correct after it came back, or to send. */
create function app.client_quote_inbox(p_demo boolean) returns setof uuid language sql stable security definer set search_path to '' as $$
  select q.id from public.client_quotes q join public.projects p on p.id = q.project_id, (select app.current_employee_id() as id) me
  where q.is_demo = p_demo and p.status::text <> 'cancelled' and me.id is not null and not exists (select from public.employees where id = me.id and is_demo and not p_demo) and case q.status
    when 'approval' then me.id not in (q.prepared_by, q.submitted_by) and exists (select from app.client_quote_right(q))
    when 'approved' then me.id in (q.prepared_by, q.submitted_by)
    when 'draft' then me.id = q.prepared_by and q.last_note is not null
    else false end $$;
create function app.quote_approvers(q public.client_quotes) returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(e.id), '{}') from public.employees e where e.is_active and e.is_demo = q.is_demo and e.id not in (q.prepared_by, q.submitted_by) and (
    exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'sales.approve')
    or exists (select from public.approval_cover c where c.cover_id = e.id and c.ended_at is null and app.today() between c.from_on and c.to_on)) $$;

-- Rules --------------------------------------------------------------------------------------------
create function app.check_client_quote() returns trigger language plpgsql security definer set search_path to '' as $$
declare p record;
begin
  if tg_op = 'INSERT' then
    perform app.check_side(new.is_demo);
    select status::text as status, contract_value into p from public.projects where id = new.project_id for no key update;
    if p.status in ('completed','cancelled') then raise exception 'This project is %. Reopen the project first', p.status using errcode = '23514'; end if;
    if p.contract_value is not null then raise exception 'This project already has a contract value. Price extra work as a client change' using errcode = '23514'; end if;
    if new.status <> 'draft' then raise exception 'A new quotation starts as a draft' using errcode = '23514'; end if;
    select coalesce(max(revision) + 1, 0) into new.revision from public.client_quotes where project_id = new.project_id;
    return new;
  end if;
  if (new.project_id, new.is_demo, new.revision, new.prepared_by) is distinct from (old.project_id, old.is_demo, old.revision, old.prepared_by) then raise exception 'This link cannot change' using errcode = '23514'; end if;
  if old.status <> 'draft' and (new.valid_until, new.discount, new.sst, new.terms, new.exclusions, new.note) is distinct from (old.valid_until, old.discount, old.sst, old.terms, old.exclusions, old.note) then
    raise exception 'This quotation has moved on. Take it back or make a revision before changing it' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger check_rules before insert or update on client_quotes for each row execute function app.check_client_quote();

/* Prices change only in a draft, so a changed price always means a new round of approval. Costs may still be filled in until the client answers. */
create function app.check_client_quote_part() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_id uuid := case when tg_op = 'DELETE' then old.quote_id else new.quote_id end; v_status text;
begin
  if tg_op = 'UPDATE' and new.quote_id <> old.quote_id then raise exception 'This link cannot change' using errcode = '23514'; end if;
  select status into v_status from public.client_quotes where id = v_id for share;
  if tg_table_name = 'client_quote_lines' and v_status <> 'draft' then raise exception 'This quotation has moved on. Take it back or make a revision before changing it' using errcode = '23514'; end if;
  if tg_table_name = 'client_quote_costs' and v_status not in ('draft','approval','approved','sent') then raise exception 'The client has answered this quotation, so its costs stay as they were' using errcode = '23514'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger check_rules before insert or update or delete on client_quote_lines for each row execute function app.check_client_quote_part();
create trigger check_rules before insert or update or delete on client_quote_costs for each row execute function app.check_client_quote_part();

/* An enquiry has no contract value. It becomes a running project by an accepted quotation, or by hand when the price was agreed outside this system. */
create function app.check_enquiry() returns trigger language plpgsql security definer set search_path to '' as $$
declare s text := new.status::text; o text := case when tg_op = 'UPDATE' then old.status::text end; v_total numeric;
begin
  if s = 'proposal' and new.contract_value is not null then raise exception 'An enquiry has no contract value yet. It comes from the accepted quotation' using errcode = '23514'; end if;
  if s <> 'cancelled' and new.lost_reason is not null then new.lost_reason := null; new.lost_note := null; new.lost_on := null; end if;
  if tg_op = 'INSERT' then return new; end if;
  if o = 'proposal' and s in ('on_hold','completed') then raise exception 'The client has not confirmed this project yet' using errcode = '23514'; end if;
  if o = 'proposal' and s = 'cancelled' and new.lost_reason is null then raise exception 'Use Mark as lost, and say why' using errcode = '23514'; end if;
  if o = 'proposal' and s = 'active' then
    if exists (select from public.client_quotes where project_id = new.id and status in ('draft','approval','approved','sent')) and not exists (select from public.client_quotes where project_id = new.id and status = 'accepted') then
      raise exception 'There is an open quotation. Record the client''s answer on it, or withdraw it first' using errcode = '23514'; end if;
    new.confirmed_on := coalesce(new.confirmed_on, app.today());
  end if;
  if o <> 'proposal' and s = 'proposal' then
    if o not in ('active','cancelled') or new.contract_value is not null or exists (select from public.payment_receipts where project_id = new.id and voided_at is null) or exists (select from public.purchase_requests where project_id = new.id and status <> 'cancelled') or exists (select from public.purchase_orders where project_id = new.id and status <> 'cancelled') then
      raise exception 'This project has a contract value, payments or purchases, so it cannot go back to an enquiry' using errcode = '23514'; end if;
    new.confirmed_on := null;
  end if;
  if (new.contract_value, new.client_sst, new.quotation_ref) is distinct from (old.contract_value, old.client_sst, old.quotation_ref) then
    select app.client_quote_total(id) into v_total from public.client_quotes where project_id = new.id and status = 'accepted';
    if found and new.contract_value is distinct from v_total then raise exception 'The contract value comes from the accepted quotation. Price extra work as a client change' using errcode = '23514'; end if;
  end if;
  return new;
end $$;
create trigger check_enquiry before insert or update of status, contract_value, client_sst, quotation_ref, lost_reason on projects for each row execute function app.check_enquiry();

/* Same as before, plus: the SST of an accepted quotation reaches the project through the client's answer, which Sales records. */
create or replace function app.check_budget_lock() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if (new.budget_locked_at, new.budget_locked_by, new.client_sst) is not distinct from (old.budget_locked_at, old.budget_locked_by, old.client_sst) then return new; end if;
  if app.current_employee_id() is not null and not app.can_buy() and ((new.budget_locked_at, new.budget_locked_by) is distinct from (old.budget_locked_at, old.budget_locked_by)
    or not (exists (select from public.client_quotes q where q.project_id = new.id and q.status = 'accepted' and q.sst = new.client_sst) or new.client_sst is null and new.status::text = 'proposal')) then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if (new.budget_locked_at, new.budget_locked_by) is distinct from (old.budget_locked_at, old.budget_locked_by) then
    if old.budget_locked_at is not null then raise exception 'The budget is already locked' using errcode = '23514'; end if;
    -- A client change nobody has approved is not part of what was agreed.
    update public.project_budget_lines b set original_amount = case when b.change_id is null or exists (select from public.project_tasks t where t.id = b.change_id and t.change_state = 'approved') then b.amount else 0 end where b.project_id = new.id;
    if not found then raise exception 'Add budget lines first' using errcode = '23514'; end if;
  end if;
  return new;
end $$;

create function app.check_confirmed() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if exists (select from public.projects where id = new.project_id and status::text = 'proposal') then raise exception 'The client has not confirmed this project yet, so nothing can be ordered for it' using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_confirmed before insert on purchase_requests for each row execute function app.check_confirmed();

create trigger audit after insert or update or delete on client_quotes for each row execute function app.audit_change();
create trigger touch before update on client_quotes for each row execute function app.touch_updated_at();
create trigger touch before update on client_quote_costs for each row execute function app.touch_updated_at();

-- The steps -----------------------------------------------------------------------------------------
create function app.open_client_quote(p_id uuid, p_status text[]) returns public.client_quotes language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes;
begin
  select * into q from public.client_quotes where id = p_id for update;
  if not found then raise exception 'This quotation no longer exists' using errcode = '23514'; end if;
  perform app.check_side(q.is_demo);
  if not q.status = any(p_status) then raise exception 'Someone already moved this quotation on. Load the latest version' using errcode = '23514'; end if;
  return q;
end $$;
create function app.note_client_quote(q public.client_quotes, p_action text, p_note text, p_for uuid, p_text text, p_people uuid[]) returns void language plpgsql security definer set search_path to '' as $$
begin
  insert into public.client_quote_decisions (quote_id, project_id, action, by_id, for_id, note, amount) values (q.id, q.project_id, p_action, app.current_employee_id(), p_for, nullif(trim(p_note), ''), app.client_quote_total(q.id));
  if p_text is not null then perform app.tell(q.project_id, 'quote', 'quote:' || q.id, p_text, p_people); end if;
end $$;

create function app.submit_client_quote(p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes := app.open_client_quote(p_id, array['draft']); n integer;
begin
  if not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select count(*) into n from public.client_quote_lines where quote_id = p_id;
  if n = 0 then raise exception 'Add at least one line to the BOQ first' using errcode = '23514'; end if;
  if app.client_quote_total(p_id) - q.sst <= 0 then raise exception 'The total has to be above zero' using errcode = '23514'; end if;
  if q.valid_until is null or q.valid_until < app.today() then raise exception 'Set a valid-until date that has not passed' using errcode = '23514'; end if;
  update public.client_quotes set status = 'approval', submitted_by = app.current_employee_id(), submitted_at = now(), last_note = null, last_note_by = null where id = p_id returning * into q;
  perform app.note_client_quote(q, 'submitted', null, null, 'Quotation for your approval', app.quote_approvers(q));
end $$;

create function app.decide_client_quote(p_id uuid, p_yes boolean, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes := app.open_client_quote(p_id, array['approval']); me uuid := app.current_employee_id(); v_how text; v_for uuid;
begin
  select how, for_id into v_how, v_for from app.client_quote_right(q);
  if v_how is null then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if me in (q.prepared_by, q.submitted_by) then raise exception 'You prepared this quotation, so someone else approves it' using errcode = '23514'; end if;
  if p_yes then
    update public.client_quotes set status = 'approved', approved_by = me, approved_at = now(), approved_for = v_for where id = p_id returning * into q;
    perform app.note_client_quote(q, 'approved', p_note, v_for, 'Quotation approved, ready to send', array[q.prepared_by, q.submitted_by]);
  else
    if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say what has to change' using errcode = '23514'; end if;
    update public.client_quotes set status = 'draft', submitted_at = null, last_note = trim(p_note), last_note_by = me where id = p_id returning * into q;
    perform app.note_client_quote(q, 'sent_back', p_note, v_for, 'Quotation sent back', array[q.prepared_by, q.submitted_by]);
  end if;
end $$;

/* Back to draft, which cancels the approval, or out of use. A quotation the client already has is not taken back: it is answered, or replaced by a revision. */
create function app.withdraw_client_quote(p_id uuid, p_cancel boolean, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes := app.open_client_quote(p_id, case when p_cancel then array['draft','approval','approved','sent'] else array['approval','approved'] end);
begin
  if not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  update public.client_quotes set status = case when p_cancel then 'withdrawn' else 'draft' end, submitted_at = case when p_cancel then submitted_at end, approved_by = null, approved_at = null, approved_for = null, last_note = null, last_note_by = null where id = p_id returning * into q;
  perform app.note_client_quote(q, case when p_cancel then 'withdrawn' else 'taken_back' end, p_note, null, case when p_cancel then 'Quotation withdrawn' else 'Quotation taken back' end, '{}');
end $$;

create function app.send_client_quote(p_id uuid, p_on date) returns void language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes := app.open_client_quote(p_id, array['approved']); o public.client_quotes;
begin
  if not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if p_on is null or p_on > app.today() or p_on < (q.approved_at at time zone 'Asia/Kuala_Lumpur')::date then raise exception 'Enter the day it was sent: from the approval up to today' using errcode = '23514'; end if;
  update public.client_quotes set status = 'replaced' where project_id = q.project_id and status = 'sent' returning * into o;
  if found then perform app.note_client_quote(o, 'replaced', null, null, 'Replaced', '{}'); end if;
  update public.client_quotes set status = 'sent', sent_on = p_on, sent_by = app.current_employee_id() where id = p_id returning * into q;
  perform app.note_client_quote(q, 'sent', null, null, 'Quotation sent to the client', array(select project_manager_id from public.projects where id = q.project_id and project_manager_id is not null));
end $$;

/* A new draft with the same lines and costs. The quotation the client has stays valid until the new one is sent. */
create function app.revise_client_quote(p_id uuid, p_new uuid) returns void language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes := app.open_client_quote(p_id, array['sent','declined','replaced','withdrawn']); me uuid := app.current_employee_id();
begin
  if not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if exists (select from public.client_quotes where id = p_new) then return; end if; -- pressed twice
  if exists (select from public.client_quotes where project_id = q.project_id and status in ('draft','approval','approved')) then raise exception 'A newer revision is already being prepared' using errcode = '23514'; end if;
  insert into public.client_quotes (id, project_id, is_demo, valid_until, discount, sst, terms, exclusions, note, prepared_by) values (p_new, q.project_id, q.is_demo, case when q.valid_until >= app.today() then q.valid_until end, q.discount, q.sst, q.terms, q.exclusions, q.note, me);
  with l as (insert into public.client_quote_lines (quote_id, project_id, sort, area, trade, description, qty, unit, rate) select p_new, project_id, row_number() over (order by sort, id), area, trade, description, qty, unit, rate from public.client_quote_lines where quote_id = p_id returning id, sort)
  insert into public.client_quote_costs (line_id, quote_id, project_id, unit_cost, updated_by)
    select l.id, p_new, q.project_id, c.unit_cost, me from l join (select id, row_number() over (order by sort, id) as n from public.client_quote_lines where quote_id = p_id) x on x.n = l.sort join public.client_quote_costs c on c.line_id = x.id;
end $$;

/* The client's answer. Yes: the total becomes the contract value, and the costs become the budget when there is none yet. Returns how many budget lines were made. */
create function app.answer_client_quote(p_id uuid, p_yes boolean, p_on date, p_by text, p_evidence text, p_reason text, p_budget text, p_start date, p_target date) returns integer language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes := app.open_client_quote(p_id, array['sent']); me uuid := app.current_employee_id(); p record; n integer := 0;
begin
  if not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if p_on is null or p_on > app.today() or p_on < q.sent_on then raise exception 'Enter the day the client answered: from the day it was sent up to today' using errcode = '23514'; end if;
  select id, project_code, status::text as status, project_manager_id, client_contact_id, target_date, kickoff_date, budget_locked_at into p from public.projects where id = q.project_id for no key update;
  if p.status in ('completed','cancelled') then raise exception 'This project is %. Reopen the project first', p.status using errcode = '23514'; end if;
  if not p_yes then
    if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why the client declined' using errcode = '23514'; end if;
    update public.client_quotes set status = 'declined', answered_on = p_on, answered_by = nullif(trim(p_by), ''), answer_evidence = nullif(trim(p_evidence), ''), decline_reason = trim(p_reason), answer_noted_by = me where id = p_id returning * into q;
    perform app.note_client_quote(q, 'declined', p_reason, null, 'The client declined the quotation', array[p.project_manager_id, p.client_contact_id, q.approved_by, q.prepared_by]);
    return 0;
  end if;
  if length(trim(coalesce(p_by, ''))) < 2 or length(trim(coalesce(p_evidence, ''))) < 3 then raise exception 'Say who accepted, and where the proof is' using errcode = '23514'; end if;
  if coalesce(p.target_date, p_target) is null then raise exception 'Set the target completion date first' using errcode = '23514'; end if;
  update public.client_quotes set status = 'accepted', answered_on = p_on, answered_by = trim(p_by), answer_evidence = trim(p_evidence), answer_noted_by = me where id = p_id returning * into q;
  -- A revision still being prepared has no use any more.
  update public.client_quotes set status = 'withdrawn', approved_by = null, approved_at = null, approved_for = null where project_id = q.project_id and status in ('draft','approval','approved');
  update public.projects set status = case when status::text = 'proposal' then 'active' else status end, contract_value = app.client_quote_total(p_id), client_sst = q.sst, quotation_ref = app.client_quote_no(project_code, q.revision), quotation_date = q.sent_on,
    kickoff_date = coalesce(p_start, kickoff_date), target_date = coalesce(p_target, target_date) where id = q.project_id;
  if p_budget in ('trade','item') and p.budget_locked_at is null and not exists (select from public.project_budget_lines where project_id = q.project_id) and exists (select from public.client_quote_costs where quote_id = p_id) then
    -- A group with a missing cost is marked provisional, so nobody takes it for a final figure.
    insert into public.project_budget_lines (project_id, trade, description, qty, unit, unit_cost, provisional, sort, created_by, quote_id)
    select q.project_id, g.trade, g.d, 1, 'lot', g.cost, g.missing, (row_number() over (order by g.s))::smallint, me, p_id from (
      select l.trade, case when count(*) = 1 then left(min(l.description), 200) else left(l.trade || ', ' || count(*) || ' items in ' || app.client_quote_no(p.project_code, q.revision), 200) end as d, coalesce(sum(round(l.qty * c.unit_cost, 2)), 0) as cost, bool_or(c.line_id is null) as missing, min(l.sort) as s
      from public.client_quote_lines l left join public.client_quote_costs c on c.line_id = l.id where l.quote_id = p_id and p_budget = 'trade' group by l.trade) g;
    insert into public.project_budget_lines (project_id, trade, description, qty, unit, unit_cost, provisional, sort, created_by, quote_id)
    select q.project_id, l.trade, left(l.area || ': ' || l.description, 200), l.qty, l.unit, coalesce(c.unit_cost, 0), c.line_id is null, l.sort, me, p_id
    from public.client_quote_lines l left join public.client_quote_costs c on c.line_id = l.id where l.quote_id = p_id and p_budget = 'item';
    select count(*) into n from public.project_budget_lines where quote_id = p_id;
  end if;
  perform app.note_client_quote(q, 'accepted', p_evidence, null, 'The client accepted the quotation', array[p.project_manager_id, p.client_contact_id, q.approved_by, q.prepared_by]);
  return n;
end $$;

/* For an answer recorded by mistake. Only the Boss or the cover, and only while nothing was paid, ordered or locked on it. */
create function app.undo_client_answer(p_id uuid, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes := app.open_client_quote(p_id, array['accepted','declined']); v_yes boolean := q.status = 'accepted'; v_project uuid := q.project_id;
begin
  if v_yes and not exists (select from app.client_quote_right(q)) or not v_yes and not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say why' using errcode = '23514'; end if;
  perform 1 from public.projects where id = v_project for no key update;
  if exists (select from public.client_quotes where project_id = v_project and id <> p_id and status in ('draft','approval','approved','sent','accepted')) then raise exception 'A newer revision is open. Withdraw it first' using errcode = '23514'; end if;
  if v_yes then
    if exists (select from public.payment_receipts where project_id = v_project and voided_at is null) or exists (select from public.purchase_requests where project_id = v_project and status <> 'cancelled') or exists (select from public.purchase_orders where project_id = v_project and status <> 'cancelled')
      or exists (select from public.projects where id = v_project and (budget_locked_at is not null or programme_locked_at is not null or status::text <> 'active')) then
      raise exception 'Payments, purchases or locked dates and budgets already follow this answer, so it stays. Price the difference as a client change' using errcode = '23514'; end if;
    delete from public.project_budget_lines where quote_id = p_id;
    delete from public.project_milestones where quote_id = p_id and kind = 'payment';
  end if;
  update public.client_quotes set status = 'sent', answered_on = null, answered_by = null, answer_evidence = null, decline_reason = null, answer_noted_by = null where id = p_id returning * into q;
  if v_yes then update public.projects set contract_value = null, client_sst = null, quotation_ref = null, quotation_date = null, status = 'proposal' where id = v_project; end if;
  perform app.note_client_quote(q, 'undone', p_note, null, 'The client''s answer was taken back', array[q.approved_by, q.prepared_by]);
end $$;

create function app.lose_enquiry(p_project uuid, p_reason text, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes; v_demo boolean; v_status text;
begin
  if not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select is_demo, status::text into v_demo, v_status from public.projects where id = p_project for no key update;
  perform app.check_side(v_demo);
  if v_status is distinct from 'proposal' then raise exception 'Only an enquiry can be marked as lost' using errcode = '23514'; end if;
  for q in update public.client_quotes set status = 'withdrawn', approved_by = null, approved_at = null, approved_for = null where project_id = p_project and status in ('draft','approval','approved','sent') returning * loop
    perform app.note_client_quote(q, 'withdrawn', 'Enquiry marked as lost', null, 'Quotation withdrawn', '{}');
  end loop;
  update public.projects set status = 'cancelled', lost_reason = p_reason, lost_note = nullif(trim(p_note), ''), lost_on = app.today() where id = p_project;
end $$;
create function app.reopen_enquiry(p_project uuid) returns void language plpgsql security definer set search_path to '' as $$
begin
  if not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform app.check_side((select is_demo from public.projects where id = p_project));
  update public.projects set status = 'proposal', lost_reason = null, lost_note = null, lost_on = null where id = p_project and status::text = 'cancelled' and lost_reason is not null;
  if not found then raise exception 'Only a lost enquiry can be opened again' using errcode = '23514'; end if;
end $$;

-- Same as before, plus work on enquiries and quotations about to expire.
create or replace function app.refresh_my_notifications() returns void language plpgsql security definer set search_path to '' as $function$
declare me uuid := app.current_employee_id();
begin
  if me is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('notices:' || me, 0)); -- two pages opened together take turns
  with wanted as materialized (
    select t.project_id, case when t.due_date < app.today() then 'task_overdue' else 'task_due' end as kind,
      case when t.due_date < app.today() then 'Overdue: ' else 'Due soon: ' end || t.title as title,
      case when t.due_date < app.today() then 'overdue:' else 'due:' end || t.id || ':' || t.due_date as key, t.id as task_id
    from public.project_tasks t join public.projects p on p.id = t.project_id
    where t.assignee_id = me and t.status not in ('completed','cancelled') and p.status::text in ('active','proposal') and t.due_date <= app.today() + 3
    union all
    select m.project_id, 'milestone_overdue', 'Milestone overdue: ' || m.title || ' (' || p.project_code || ')', 'milestone:' || m.id || ':' || m.due_date, null
    from public.project_milestones m join public.projects p on p.id = m.project_id
    where m.kind = 'programme' and p.status = 'active' and m.completed_on is null and m.due_date < app.today()
      and (p.project_manager_id = me or exists (select from public.employees e where e.id = me and e.role_code in ('admin','management')))
    union all
    select m.project_id, case when m.due_date < app.today() then 'payment_overdue' else 'payment_due' end,
      case when m.due_date < app.today() then 'Payment overdue: ' else 'Payment due soon: ' end || m.title || ' (' || p.project_code || ')',
      case when m.due_date < app.today() then 'milestone:' else 'paydue:' end || m.id || ':' || m.due_date, null
    from public.project_milestones m join public.projects p on p.id = m.project_id
    where m.kind = 'payment' and m.reversed_at is null and p.status <> 'cancelled' and m.amount_received < m.amount_due and m.due_date <= app.today() + 3
      and (p.project_manager_id = me or exists (select from public.employees e left join public.departments d on d.id = e.department_id
        where e.id = me and (e.role_code in ('admin','management') or d.name = 'Accounts')))
    union all -- the next open step of each contractor, for the project manager
    select s.project_id, case when s.due_on < app.today() then 'site_overdue' else 'site_due' end, case when s.due_on < app.today() then 'Contractor late: ' else 'Contractor due soon: ' end || s.trade || ', ' || replace(s.step, '_', ' ') || ' (' || p.project_code || ')', 'step:' || s.id || ':' || s.due_on || case when s.due_on < app.today() then ':late' else '' end, null
    from (select distinct on (x.contractor_id) x.id, x.project_id, x.step, x.due_on, c.trade from public.contractor_dates x join public.site_contractors c on c.id = x.contractor_id where x.in_scope and x.done_on is null order by x.contractor_id, x.sort) s join public.projects p on p.id = s.project_id
    where p.status = 'active' and s.due_on <= app.today() + 3 and p.project_manager_id = me
    union all
    select d.project_id, 'defect_overdue', 'Defect late: ' || d.title || ' (' || p.project_code || ')', 'defectlate:' || d.id || ':' || d.due_on, null
    from public.defects d join public.projects p on p.id = d.project_id where d.status = 'open' and d.due_on < app.today() and p.status <> 'cancelled' and p.project_manager_id = me
    union all -- the client has not answered and the price is about to run out, for whoever sent it and the salesperson
    select q.project_id, 'quote_due', case when q.valid_until < app.today() then 'Quotation has expired, no answer yet (' else 'Quotation about to expire, no answer yet (' end || p.project_code || ')', 'quotedue:' || q.id || ':' || q.valid_until || case when q.valid_until < app.today() then ':late' else '' end, null
    from public.client_quotes q join public.projects p on p.id = q.project_id where q.status = 'sent' and q.valid_until <= app.today() + 3 and me in (q.sent_by, p.client_contact_id)
  ), closed as (
    update public.notifications n set closed_at = now(), read_at = coalesce(n.read_at, now())
    where n.employee_id = me and n.closed_at is null and case
      when n.kind in ('task_due','task_overdue','milestone_overdue','payment_due','payment_overdue','site_due','site_overdue','defect_overdue','quote_due') then not exists (select from wanted w where w.key = n.dedupe_key)
      -- One live notice per item: once it is due, the due notice replaces the assignment.
      when n.kind = 'task_assigned' then exists (select from wanted w where w.task_id::text = split_part(n.dedupe_key, ':', 2))
        or not exists (select from public.project_tasks t join public.projects p on p.id = t.project_id
          where t.id::text = split_part(n.dedupe_key, ':', 2) and t.project_id = n.project_id and t.assignee_id = me and t.status not in ('completed','cancelled') and p.status::text in ('active','proposal','on_hold'))
      else false end
  ), reopened as (
    update public.notifications n set closed_at = null, read_at = null from wanted w where n.employee_id = me and n.closed_at is not null and n.dedupe_key = w.key
  )
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select me, w.project_id, w.kind, w.title, w.key from wanted w
  where not exists (select from public.notifications n where n.employee_id = me and n.dedupe_key = w.key) on conflict do nothing;
  -- Old read notices go. One whose reason still stands is kept, or it would come back as new.
  delete from public.notifications where employee_id = me and read_at < now() - interval '90 days' and (closed_at is not null or kind in ('project_assigned','purchase_over'));
end $function$;

-- Access --------------------------------------------------------------------------------------------
do $$ declare f regprocedure; t text; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('can_see_quotes','can_cost_quotes','client_quote_right','client_quote_total','client_quote_no','client_quote_inbox','quote_approvers','check_client_quote','check_client_quote_part','check_enquiry','check_confirmed',
    'open_client_quote','note_client_quote','submit_client_quote','decide_client_quote','withdraw_client_quote','send_client_quote','revise_client_quote','answer_client_quote','undo_client_answer','lose_enquiry','reopen_enquiry') loop
    execute format('revoke all on function %s from public', f);
  end loop;
  foreach t in array array['client_quotes','client_quote_lines','client_quote_costs','client_quote_decisions'] loop execute format('alter table %I enable row level security', t); end loop;
end $$;
grant execute on function app.can_see_quotes(), app.can_cost_quotes(), app.quote_approvers(client_quotes), app.client_quote_no(text, integer), app.client_quote_inbox(boolean), app.submit_client_quote(uuid), app.decide_client_quote(uuid, boolean, text), app.withdraw_client_quote(uuid, boolean, text), app.send_client_quote(uuid, date), app.revise_client_quote(uuid, uuid),
  app.answer_client_quote(uuid, boolean, date, text, text, text, text, date, date), app.undo_client_answer(uuid, text), app.lose_enquiry(uuid, text, text), app.reopen_enquiry(uuid) to id_cos_app;
grant select on client_quotes, client_quote_lines, client_quote_costs, client_quote_decisions to id_cos_app;
-- Column by column: the app can write a draft, never who approved it or what the client answered.
grant insert (id, project_id, is_demo, valid_until, discount, sst, terms, exclusions, note, prepared_by), update (valid_until, discount, sst, terms, exclusions, note) on client_quotes to id_cos_app;
grant insert (id, quote_id, project_id, sort, area, trade, description, qty, unit, rate), update (sort, area, trade, description, qty, unit, rate), delete on client_quote_lines to id_cos_app;
grant insert (line_id, quote_id, project_id, unit_cost, updated_by), update (unit_cost, updated_by), delete on client_quote_costs to id_cos_app;

create policy read on client_quotes for select to id_cos_app using ((select app.can_see_quotes()));
create policy add on client_quotes for insert to id_cos_app with check (prepared_by = (select app.current_employee_id()) and (select app.has_permission('sales.manage')));
create policy edit on client_quotes for update to id_cos_app using ((select app.has_permission('sales.manage')));
create policy read on client_quote_lines for select to id_cos_app using ((select app.can_see_quotes()));
create policy write on client_quote_lines to id_cos_app using ((select app.has_permission('sales.manage'))) with check ((select app.has_permission('sales.manage')));
create policy read on client_quote_costs for select to id_cos_app using ((select app.can_see_cost()));
create policy write on client_quote_costs to id_cos_app using ((select app.can_cost_quotes())) with check (updated_by = (select app.current_employee_id()) and (select app.can_cost_quotes()));
create policy read on client_quote_decisions for select to id_cos_app using ((select app.can_see_quotes()));
create policy quotes on audit_log as restrictive for select to id_cos_app using (record_type <> 'client_quotes' or (select app.can_see_quotes()));
-- The signed quotation is in this folder, so whoever may quote may open it. Suppliers' quotations and payment documents stay with cost.
alter policy read on project_documents using ((select app.has_permission('core.projects.view')) and ((quote_id is null and folder not in ('quotation_contract','payment_documents')) or (quote_id is null and folder = 'quotation_contract' and (select app.can_see_quotes())) or (select app.can_see_cost()) or uploaded_by = (select app.current_employee_id())));

do $$ declare r text; begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on client_quotes, client_quote_lines, client_quote_costs, client_quote_decisions from %I', r);
  end loop;
end $$;
