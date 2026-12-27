-- Finance: SST, retention and the payment plan as settings; invoices to clients; supplier bills, payments and actual cost.
-- One rule keeps the figures honest: an issued invoice belongs to exactly one payment stage, and that stage is worth exactly what the invoice asks for. Claiming part of a stage splits it, and
-- retention moves from the stage to its own stage, so all stages together still come to the contract value, and receipts, reminders and overdue lists work as before.
-- Adds five tables, eleven columns and one column on three existing tables. Changes no existing row.
-- Going back: void the invoices, then the tables, columns and functions can be dropped. The views and four functions go back to the versions in 0009, 0011 and 0015.

insert into role_permissions (role_code, permission_code) values ('finance', 'finance.manage'), ('management', 'finance.manage') on conflict do nothing;
create function app.can_bill() returns boolean language sql stable security definer set search_path to '' as $$
  select app.has_permission('finance.manage') or exists (select from public.employees e join public.departments d on d.id = e.department_id
    where e.id = app.current_employee_id() and e.is_active and e.role_code <> 'viewer' and d.name = 'Accounts') $$;

-- Settings -----------------------------------------------------------------------------------------
create function app.valid_plan(p jsonb) returns boolean language sql immutable set search_path to '' as $$
  select case when jsonb_typeof(p) = 'array' and jsonb_array_length(p) between 1 and 12 then (select bool_and(length(trim(coalesce(x->>'title', ''))) between 2 and 120 and (x->>'pct') ~ '^\d{1,3}(\.\d{1,2})?$' and (x->>'pct')::numeric > 0) and sum((x->>'pct')::numeric) = 100 from jsonb_array_elements(p) x) else false end $$;
/* The tax inside an amount that already includes it. */
create function app.sst_in(p_total numeric, p_rate numeric) returns numeric language sql immutable set search_path to '' as $$ select p_total - round(p_total / (1 + coalesce(p_rate, 0) / 100), 2) $$;

alter table company_profile
  add column sst_on boolean not null default false, add column sst_rate numeric(5,2) not null default 0 check (sst_rate between 0 and 50), add column sst_no text check (length(sst_no) <= 40),
  add column retention_pct numeric(5,2) not null default 0 check (retention_pct between 0 and 50), add column retention_cap_pct numeric(5,2) check (retention_cap_pct > 0 and retention_cap_pct <= 50), add column retention_first_pct numeric(5,2) not null default 50 check (retention_first_pct between 0 and 100),
  add column supplier_retention_pct numeric(5,2) not null default 0 check (supplier_retention_pct between 0 and 50), add column invoice_days smallint not null default 14 check (invoice_days between 0 and 180), add column bank_details text check (length(bank_details) <= 300),
  add column payment_plan jsonb not null default '[{"title":"40% deposit","pct":40},{"title":"30% before installation","pct":30},{"title":"25% substantial completion","pct":25},{"title":"5% final balance","pct":5}]' check (app.valid_plan(payment_plan)),
  add constraint company_profile_sst_check check (not sst_on or sst_rate > 0);
comment on column company_profile.sst_rate is 'Typed by the company. The system never assumes a rate or decides which work carries SST.';

-- What one project agreed. Copied from the company settings at the first quotation or invoice, so changing the company settings later never changes a running project.
create table project_billing (
  project_id uuid primary key references projects(id),
  sst_on boolean not null, sst_rate numeric(5,2) not null check (sst_rate between 0 and 50),
  retention_pct numeric(5,2) not null check (retention_pct between 0 and 50), retention_cap_pct numeric(5,2) check (retention_cap_pct > 0 and retention_cap_pct <= 50), retention_first_pct numeric(5,2) not null check (retention_first_pct between 0 and 100),
  updated_by uuid references employees(id), updated_at timestamptz not null default now(),
  check (not sst_on or sst_rate > 0));
create function app.billing_of(p_project uuid) returns public.project_billing language sql stable security definer set search_path to '' as $$
  select coalesce((select b from public.project_billing b where b.project_id = p_project), (select row(p_project, c.sst_on, c.sst_rate, c.retention_pct, c.retention_cap_pct, c.retention_first_pct, null, now())::public.project_billing from public.company_profile c)) $$;
create function app.save_billing_defaults(p jsonb) returns void language plpgsql security definer set search_path to '' as $$
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if not app.valid_plan(p->'plan') then raise exception 'The payment plan has to come to exactly 100%%' using errcode = '23514'; end if;
  update public.company_profile set sst_on = (p->>'sst_on')::boolean, sst_rate = (p->>'sst_rate')::numeric, sst_no = nullif(trim(p->>'sst_no'), ''), retention_pct = (p->>'retention_pct')::numeric, retention_cap_pct = (p->>'retention_cap_pct')::numeric, retention_first_pct = (p->>'retention_first_pct')::numeric,
    supplier_retention_pct = (p->>'supplier_retention_pct')::numeric, invoice_days = (p->>'invoice_days')::smallint, bank_details = nullif(trim(p->>'bank_details'), ''), payment_plan = p->'plan', updated_by = app.current_employee_id();
end $$;
create function app.save_project_billing(p_project uuid, p_sst_on boolean, p_sst_rate numeric, p_retention numeric, p_cap numeric, p_first numeric) returns void language plpgsql security definer set search_path to '' as $$
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform app.check_side((select is_demo from public.projects where id = p_project for no key update));
  insert into public.project_billing (project_id, sst_on, sst_rate, retention_pct, retention_cap_pct, retention_first_pct, updated_by) values (p_project, p_sst_on, p_sst_rate, p_retention, p_cap, p_first, app.current_employee_id())
  on conflict (project_id) do update set sst_on = excluded.sst_on, sst_rate = excluded.sst_rate, retention_pct = excluded.retention_pct, retention_cap_pct = excluded.retention_cap_pct, retention_first_pct = excluded.retention_first_pct, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- SST on a quotation is a rate, and the amount follows from it. A quotation written before this keeps the amount that was typed.
alter table client_quotes add column sst_rate numeric(5,2) check (sst_rate between 0 and 50);
create or replace function app.check_client_quote() returns trigger language plpgsql security definer set search_path to '' as $$
declare p record;
begin
  if tg_op = 'INSERT' then
    perform app.check_side(new.is_demo);
    select status::text as status, contract_value into p from public.projects where id = new.project_id for no key update;
    if p.status in ('completed','cancelled') then raise exception 'This project is %. Reopen the project first', p.status using errcode = '23514'; end if;
    if p.contract_value is not null then raise exception 'This project already has a contract value. Price extra work as a client change' using errcode = '23514'; end if;
    if new.status <> 'draft' then raise exception 'A new quotation starts as a draft' using errcode = '23514'; end if;
    select coalesce(max(revision) + 1, 0) into new.revision from public.client_quotes where project_id = new.project_id;
    if new.sst_rate is null and new.revision > 0 then select sst_rate into new.sst_rate from public.client_quotes where project_id = new.project_id order by revision desc limit 1; end if;
    if new.sst_rate is null and new.sst = 0 and new.revision = 0 then select case when sst_on then sst_rate else 0 end into new.sst_rate from public.company_profile; end if;
    return new;
  end if;
  if (new.project_id, new.is_demo, new.revision, new.prepared_by) is distinct from (old.project_id, old.is_demo, old.revision, old.prepared_by) then raise exception 'This link cannot change' using errcode = '23514'; end if;
  if old.status <> 'draft' and (new.valid_until, new.discount, new.sst, new.sst_rate, new.terms, new.exclusions, new.note) is distinct from (old.valid_until, old.discount, old.sst, old.sst_rate, old.terms, old.exclusions, old.note) then
    raise exception 'This quotation has moved on. Take it back or make a revision before changing it' using errcode = '23514';
  end if;
  return new;
end $$;
/* Called after the lines are saved, and once more when it goes for approval. */
create function app.tax_client_quote(p_id uuid) returns void language sql security definer set search_path to '' as $$
  update public.client_quotes q set sst = round(greatest(coalesce((select sum(amount) from public.client_quote_lines where quote_id = q.id), 0) - q.discount, 0) * q.sst_rate / 100, 2)
  where q.id = p_id and q.status = 'draft' and q.sst_rate is not null and app.has_permission('sales.manage') $$;
create or replace function app.submit_client_quote(p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
declare q public.client_quotes := app.open_client_quote(p_id, array['draft']); n integer;
begin
  if not app.has_permission('sales.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform app.tax_client_quote(p_id); select * into q from public.client_quotes where id = p_id;
  select count(*) into n from public.client_quote_lines where quote_id = p_id;
  if n = 0 then raise exception 'Add at least one line to the BOQ first' using errcode = '23514'; end if;
  if app.client_quote_total(p_id) - q.sst <= 0 then raise exception 'The total has to be above zero' using errcode = '23514'; end if;
  if q.valid_until is null or q.valid_until < app.today() then raise exception 'Set a valid-until date that has not passed' using errcode = '23514'; end if;
  update public.client_quotes set status = 'approval', submitted_by = app.current_employee_id(), submitted_at = now(), last_note = null, last_note_by = null where id = p_id returning * into q;
  perform app.note_client_quote(q, 'submitted', null, null, 'Quotation for your approval', app.quote_approvers(q));
end $$;
/* The project bills with the SST the client accepted. */
create function app.quote_accepted() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  insert into public.project_billing (project_id, sst_on, sst_rate, retention_pct, retention_cap_pct, retention_first_pct, updated_by)
  select new.project_id, new.sst_rate > 0, new.sst_rate, c.retention_pct, c.retention_cap_pct, c.retention_first_pct, app.current_employee_id() from public.company_profile c
  on conflict (project_id) do update set sst_on = excluded.sst_on, sst_rate = excluded.sst_rate, updated_by = excluded.updated_by, updated_at = now();
  return null;
end $$;
create trigger quote_accepted after update of status on client_quotes for each row when (new.status = 'accepted' and old.status <> 'accepted' and new.sst_rate is not null) execute function app.quote_accepted();

-- Client invoices ----------------------------------------------------------------------------------
alter table project_milestones add column retention smallint check (retention in (1, 2)), add constraint project_milestones_retention_kind check (retention is null or kind = 'payment' and change_id is null);
create unique index project_milestones_retention_key on project_milestones (project_id, retention) where retention is not null;
comment on column project_milestones.retention is 'What the client holds back from claims. 1 is released at handover, 2 after the defect liability period.';

create table client_invoices (
  id uuid primary key, invoice_no text not null unique, seq smallint not null,
  project_id uuid not null, is_demo boolean not null, milestone_id uuid, status text not null default 'issued' check (status in ('issued','void')),
  title text not null check (length(trim(title)) between 2 and 160), issued_on date not null, due_on date not null check (due_on >= issued_on),
  claimed numeric(14,2) not null check (claimed > 0), retention numeric(14,2) not null default 0 check (retention >= 0 and retention < claimed), retention_1 numeric(14,2) not null default 0 check (retention_1 between 0 and retention),
  sst_rate numeric(5,2) not null check (sst_rate between 0 and 50), sst numeric(14,2) not null check (sst >= 0), total numeric(14,2) not null check (total = claimed - retention),
  is_release boolean not null default false, done_pct numeric(5,2) check (done_pct > 0 and done_pct <= 100),
  accounts_ref text check (length(accounts_ref) <= 60), note text check (length(note) <= 500),
  issued_by uuid not null references employees(id), created_at timestamptz not null default now(), voided_at timestamptz, voided_by uuid references employees(id), void_reason text check (length(void_reason) <= 300),
  unique (project_id, seq),
  foreign key (project_id, is_demo) references projects (id, is_demo),
  foreign key (milestone_id, project_id) references project_milestones (id, project_id) on delete set null (milestone_id),
  check ((status = 'void') = (voided_at is not null) and (voided_at is null) = (voided_by is null) and (voided_at is null or length(trim(coalesce(void_reason, ''))) >= 3)),
  constraint client_invoices_stage_check check (status = 'void' or milestone_id is not null));
create unique index client_invoices_one_live on client_invoices (milestone_id) where status = 'issued';
create index client_invoices_milestone_id_idx on client_invoices (milestone_id);
comment on table client_invoices is 'Never edited: a mistake is voided with a reason and its number stays. All amounts include SST; sst says how much of the total it is.';

/* An invoiced stage stays as the client received it, and retention only moves with a claim. */
create function app.check_billed() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_flag boolean := coalesce(current_setting('app.billing', true), '') = 'on'; v_live boolean;
begin
  if tg_op = 'INSERT' then
    if new.retention is not null and not v_flag then raise exception 'Retention is set by a claim' using errcode = '23514'; end if;
    return new;
  end if;
  if old.kind::text <> 'payment' or v_flag then return case when tg_op = 'DELETE' then old else new end; end if;
  v_live := exists (select from public.client_invoices where milestone_id = old.id and status = 'issued');
  if tg_op = 'DELETE' then
    if v_live then raise exception 'An invoice was issued for this stage. Void the invoice first' using errcode = '23514'; end if;
    if old.retention is not null then raise exception 'This is held back from earlier claims. It goes when those invoices are voided' using errcode = '23514'; end if;
    return old;
  end if;
  if v_live and ((new.title, new.amount_due, new.due_date) is distinct from (old.title, old.amount_due, old.due_date) or new.reversed_at is distinct from old.reversed_at) then raise exception 'An invoice was issued for this stage. Void the invoice first' using errcode = '23514'; end if;
  if new.retention is distinct from old.retention or old.retention is not null and new.amount_due <> old.amount_due then raise exception 'This is held back from earlier claims. It changes when an invoice is issued or voided' using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_billed before insert or update or delete on project_milestones for each row execute function app.check_billed();

/* Adds to or takes from the two retention stages. Called with the billing flag on. */
create function app.move_retention(p_project uuid, p_part integer, p_amount numeric) returns void language plpgsql security definer set search_path to '' as $$
declare m record;
begin
  if p_amount = 0 then return; end if;
  select id, amount_due, amount_received into m from public.project_milestones where project_id = p_project and retention = p_part for update;
  if not found then
    insert into public.project_milestones (project_id, kind, title, sort, weight, amount_due, amount_received, retention, due_date, created_by)
    select p_project, 'payment', case p_part when 1 then 'Retention, released at handover' else 'Retention, released after the defect period' end, 900 + p_part, 0, p_amount, 0, p_part,
      (select case p_part when 1 then h.signed_on else h.liability_until end from public.handovers h where h.project_id = p_project), app.current_employee_id();
    return;
  end if;
  if exists (select from public.client_invoices where milestone_id = m.id and status = 'issued') then raise exception 'The retention has already been invoiced. Void that invoice first, or set retention to 0 on this claim' using errcode = '23514'; end if;
  if m.amount_due + p_amount < m.amount_received then raise exception 'The client has already paid this retention. Void that receipt first' using errcode = '23514'; end if;
  if m.amount_due + p_amount = 0 then delete from public.project_milestones where id = m.id;
  else update public.project_milestones set amount_due = amount_due + p_amount where id = m.id; end if;
end $$;
create function app.date_retention() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  update public.project_milestones m set due_date = case m.retention when 1 then new.signed_on else new.liability_until end
  where m.project_id = new.project_id and m.retention is not null and not exists (select from public.client_invoices where milestone_id = m.id and status = 'issued');
  return null;
end $$;
create trigger date_retention after insert or update of signed_on, liability_until on handovers for each row execute function app.date_retention();

/* p_amount: what is claimed, retention included; empty means the whole stage. p_retention: empty means as the project agreed. Returns the invoice number. */
create function app.issue_invoice(p_id uuid, p_stage uuid, p_amount numeric, p_title text, p_on date, p_due date, p_retention numeric, p_done numeric, p_ref text, p_note text) returns text language plpgsql security definer set search_path to '' as $$
declare m public.project_milestones; p record; b public.project_billing; me uuid := app.current_employee_id(); v_claim numeric; v_ret numeric := 0; v_one numeric := 0; v_rate numeric; v_no text; v_code text; v_year smallint := extract(year from app.today()); n integer;
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select invoice_no into v_no from public.client_invoices where id = p_id; if found then return v_no; end if; -- pressed twice
  select pr.id, pr.is_demo, pr.status::text as status, pr.contract_value into p from public.projects pr where pr.id = (select project_id from public.project_milestones where id = p_stage) for no key update;
  if not found then raise exception 'This payment stage no longer exists' using errcode = '23514'; end if;
  perform app.check_side(p.is_demo);
  if p.status in ('proposal','cancelled') then raise exception 'This project is not running, so nothing can be invoiced' using errcode = '23514'; end if;
  select * into m from public.project_milestones where id = p_stage for update;
  if m.kind::text <> 'payment' or m.reversed_at is not null then raise exception 'This payment stage no longer exists' using errcode = '23514'; end if;
  if exists (select from public.client_invoices where milestone_id = m.id and status = 'issued') then raise exception 'This stage already has an invoice' using errcode = '23514'; end if;
  v_claim := round(coalesce(p_amount, m.amount_due), 2);
  if v_claim <= 0 or v_claim > m.amount_due then raise exception 'Claim an amount above zero, up to RM%', to_char(m.amount_due, 'FM999,999,999,990.00') using errcode = '23514'; end if;
  if v_claim < m.amount_due and (m.change_id is not null or m.retention is not null) then raise exception 'A client change and a retention are invoiced in full' using errcode = '23514'; end if;
  if p_on is null or p_on > app.today() then raise exception 'The invoice date cannot be in the future' using errcode = '23514'; end if;
  if p_due is null or p_due < p_on then raise exception 'The due date has to be on or after the invoice date' using errcode = '23514'; end if;
  b := app.billing_of(p.id); v_rate := case when b.sst_on then b.sst_rate else 0 end;
  if m.change_id is null and m.retention is null then
    v_ret := round(coalesce(p_retention, v_claim * b.retention_pct / 100), 2);
    if p_retention is null and b.retention_cap_pct is not null then
      v_ret := greatest(least(v_ret, round(coalesce(p.contract_value, 0) * b.retention_cap_pct / 100, 2) - (select coalesce(sum(retention), 0) from public.client_invoices where project_id = p.id and status = 'issued')), 0); end if;
    if v_ret < 0 or v_ret >= v_claim then raise exception 'Retention has to be less than the claim' using errcode = '23514'; end if;
  elsif coalesce(p_retention, 0) <> 0 then raise exception 'Nothing is held back from a client change or a retention' using errcode = '23514'; end if;
  if v_claim - v_ret < m.amount_received then raise exception 'RM% was already received on this stage, which is more than this invoice', to_char(m.amount_received, 'FM999,999,999,990.00') using errcode = '23514'; end if;
  insert into public.project_billing select b.project_id, b.sst_on, b.sst_rate, b.retention_pct, b.retention_cap_pct, b.retention_first_pct, me, now() on conflict (project_id) do nothing;
  perform set_config('app.billing', 'on', true);
  if v_claim < m.amount_due then
    insert into public.project_milestones (project_id, kind, title, sort, weight, amount_due, amount_received, due_date, quote_id, created_by) values (p.id, 'payment', m.title, m.sort, 0, m.amount_due - v_claim, 0, m.due_date, m.quote_id, me); end if;
  update public.project_milestones set title = coalesce(nullif(trim(p_title), ''), title), amount_due = v_claim - v_ret, due_date = p_due where id = m.id returning * into m;
  if v_ret > 0 then
    -- Once the first half is released, whatever is still held back goes to the second.
    v_one := case when exists (select from public.project_milestones x join public.client_invoices i on i.milestone_id = x.id and i.status = 'issued' where x.project_id = p.id and x.retention = 1) then 0 else round(v_ret * b.retention_first_pct / 100, 2) end;
    perform app.move_retention(p.id, 1, v_one); perform app.move_retention(p.id, 2, v_ret - v_one);
  end if;
  perform set_config('app.billing', '', true);
  v_code := case when p.is_demo then 'DINV' else 'INV' end;
  insert into app_private.code_counters as c (prefix, year, last_value) values (v_code, v_year, 1) on conflict (prefix, year) do update set last_value = c.last_value + 1 returning last_value into n;
  v_no := format('%s-%s-%s', v_code, v_year, lpad(n::text, greatest(3, length(n::text)), '0'));
  insert into public.client_invoices (id, invoice_no, seq, project_id, is_demo, milestone_id, title, issued_on, due_on, claimed, retention, retention_1, sst_rate, sst, total, is_release, done_pct, accounts_ref, note, issued_by)
  values (p_id, v_no, (select coalesce(max(seq), 0) + 1 from public.client_invoices where project_id = p.id), p.id, p.is_demo, m.id, m.title, p_on, p_due, v_claim, v_ret, v_one, v_rate, app.sst_in(v_claim - v_ret, v_rate), v_claim - v_ret, m.retention is not null, p_done, nullif(trim(p_ref), ''), nullif(trim(p_note), ''), me);
  return v_no;
end $$;
/* The number stays used. What was held back returns to the stage, which can then be invoiced again. Receipts stay with the stage. */
create function app.void_invoice(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to '' as $$
declare i public.client_invoices;
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why' using errcode = '23514'; end if;
  perform 1 from public.projects where id = (select project_id from public.client_invoices where id = p_id) for no key update;
  select * into i from public.client_invoices where id = p_id for update;
  if not found or i.status = 'void' then raise exception 'This invoice is already void' using errcode = '23514'; end if;
  perform app.check_side(i.is_demo);
  update public.client_invoices set status = 'void', voided_at = now(), voided_by = app.current_employee_id(), void_reason = trim(p_reason) where id = p_id;
  if i.retention > 0 then
    perform set_config('app.billing', 'on', true);
    perform app.move_retention(i.project_id, 1, -i.retention_1); perform app.move_retention(i.project_id, 2, -(i.retention - i.retention_1));
    update public.project_milestones set amount_due = amount_due + i.retention where id = i.milestone_id;
    perform set_config('app.billing', '', true);
  end if;
end $$;

create function app.check_invoiced_contract() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if exists (select from public.client_invoices where project_id = new.id and status = 'issued') then raise exception 'Invoices were already issued on this contract. Void them first' using errcode = '23514'; end if;
  return new;
end $$;
create trigger check_invoiced_contract before update of contract_value on projects for each row when (old.contract_value is not null and new.contract_value is null) execute function app.check_invoiced_contract();

/* The number in the accounting system or of the e-Invoice arrives later. It is the one thing that can still change. */
create function app.set_invoice_ref(p_id uuid, p_ref text) returns void language plpgsql security definer set search_path to '' as $$
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform app.check_side((select is_demo from public.client_invoices where id = p_id));
  update public.client_invoices set accounts_ref = nullif(trim(p_ref), '') where id = p_id;
end $$;

/* Splits an amount by the plan. The last stage takes what rounding leaves, so the stages always come to the amount. */
create function app.add_payment_plan(p_project uuid, p_amount numeric, p_plan jsonb, p_quote uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v_plan jsonb := coalesce(p_plan, (select payment_plan from public.company_profile)); v_sort integer;
begin
  if not app.has_permission('core.projects.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  perform app.check_side((select is_demo from public.projects where id = p_project));
  if not app.valid_plan(v_plan) then raise exception 'The payment plan has to come to exactly 100%%' using errcode = '23514'; end if;
  select coalesce(max(sort), -1) into v_sort from public.project_milestones where project_id = p_project and kind = 'payment' and change_id is null and retention is null;
  insert into public.project_milestones (project_id, kind, title, sort, weight, amount_due, amount_received, due_date, created_by, quote_id)
  select p_project, 'payment', trim(x->>'title'), v_sort + n, 0, case when n = c then p_amount - coalesce(sum(part) over (order by n rows between unbounded preceding and 1 preceding), 0) else part end, 0, nullif(x->>'due', '')::date, app.current_employee_id(), p_quote
  from (select x, n::integer, count(*) over () as c, round(p_amount * (x->>'pct')::numeric / 100, 2) as part from jsonb_array_elements(v_plan) with ordinality t(x, n)) s;
end $$;
/* A new plan for what is not invoiced and not paid yet. Client changes and retention stay as they are. Returns the amount that was planned again. */
create function app.replan_payments(p_project uuid, p_plan jsonb) returns numeric language plpgsql security definer set search_path to '' as $$
declare v_contract numeric; v_kept numeric; v_quote uuid; v_status text;
begin
  if not app.has_permission('core.projects.manage') then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select contract_value, status::text into v_contract, v_status from public.projects where id = p_project for no key update;
  if v_contract is null or v_status = 'cancelled' then raise exception 'Set the contract value first' using errcode = '23514'; end if;
  select quote_id into v_quote from public.project_milestones where project_id = p_project and quote_id is not null and kind = 'payment' limit 1;
  delete from public.project_milestones m where m.project_id = p_project and m.kind = 'payment' and m.change_id is null and m.retention is null
    and not exists (select from public.payment_receipts where milestone_id = m.id) and not exists (select from public.client_invoices where milestone_id = m.id and status = 'issued');
  select coalesce(sum(amount_due), 0) into v_kept from public.project_milestones where project_id = p_project and kind = 'payment' and change_id is null and reversed_at is null;
  if v_contract - v_kept < 1 then raise exception 'Everything in this contract is already invoiced or paid' using errcode = '23514'; end if;
  perform app.add_payment_plan(p_project, v_contract - v_kept, p_plan, v_quote);
  return v_contract - v_kept;
end $$;

-- Supplier bills -----------------------------------------------------------------------------------
create table supplier_bills (
  id uuid primary key, project_id uuid not null, is_demo boolean not null, po_id uuid not null, supplier_id uuid not null,
  bill_no text not null check (length(trim(bill_no)) between 1 and 60), billed_on date not null, due_on date not null check (due_on >= billed_on),
  total numeric(14,2) not null check (total > 0), retention numeric(14,2) not null default 0 check (retention >= 0 and retention < total), released_on date, released_by uuid references employees(id),
  status text not null check (status in ('waiting','accepted','void')), mismatch text check (length(mismatch) <= 300), reason text check (length(reason) <= 300), note text check (length(note) <= 500),
  recorded_by uuid not null references employees(id), created_at timestamptz not null default now(),
  approved_by uuid references employees(id), approved_at timestamptz, approved_for uuid references employees(id),
  voided_at timestamptz, voided_by uuid references employees(id), void_reason text check (length(void_reason) <= 300),
  unique (id, project_id), unique (id, po_id),
  foreign key (project_id, is_demo) references projects (id, is_demo), foreign key (supplier_id, is_demo) references suppliers (id, is_demo), foreign key (po_id, project_id) references purchase_orders (id, project_id),
  check (approved_by is distinct from recorded_by or approved_by is null), check (status <> 'accepted' or mismatch is null or approved_by is not null), check ((released_on is null) = (released_by is null)), check ((status = 'void') = (voided_at is not null)));
create unique index supplier_bills_no_key on supplier_bills (supplier_id, lower(trim(bill_no))) where status <> 'void';
create index supplier_bills_po_id_idx on supplier_bills (po_id); create index supplier_bills_project_id_idx on supplier_bills (project_id, status);
comment on table supplier_bills is 'Matched to an order. Inside the order and what arrived it is accepted at once; otherwise the Boss approves it. Total includes SST.';
create table supplier_bill_lines (
  bill_id uuid not null, po_id uuid not null, po_line_id uuid not null, amount numeric(14,2) not null check (amount <> 0), primary key (bill_id, po_line_id),
  foreign key (bill_id, po_id) references supplier_bills (id, po_id), foreign key (po_line_id, po_id) references purchase_order_lines (id, po_id));
create index supplier_bill_lines_po_line_id_idx on supplier_bill_lines (po_line_id);
create table supplier_payments (
  id uuid primary key, bill_id uuid not null, project_id uuid not null, amount numeric(14,2) not null check (amount > 0), paid_on date not null,
  method text not null check (method in ('bank_transfer','cheque','cash','card','other')), reference text check (length(reference) <= 80),
  recorded_by uuid not null references employees(id), created_at timestamptz not null default now(), voided_at timestamptz, voided_by uuid references employees(id), void_reason text check (length(void_reason) <= 300),
  foreign key (bill_id, project_id) references supplier_bills (id, project_id), check ((voided_at is null) = (voided_by is null) and (voided_at is null or length(trim(coalesce(void_reason, ''))) >= 3)));
create index supplier_payments_bill_id_idx on supplier_payments (bill_id); create index supplier_payments_project_id_idx on supplier_payments (project_id, paid_on);

create function app.bill_right(b public.supplier_bills) returns table (how text, for_id uuid) language sql stable security definer set search_path to '' as $$
  select 'boss', null::uuid where app.has_permission('purchase.approve')
  union all (select 'cover', c.boss_id from public.approval_cover c join public.employees e on e.id = c.boss_id
    where not app.has_permission('purchase.approve') and app.has_permission('purchase.cover') and c.cover_id = app.current_employee_id() and c.ended_at is null and app.today() between c.from_on and c.to_on
      and e.is_active and exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'purchase.approve') and e.is_demo = b.is_demo and c.boss_id <> b.recorded_by order by c.created_at limit 1) $$;
create function app.bill_inbox(p_demo boolean) returns setof uuid language sql stable security definer set search_path to '' as $$
  select b.id from public.supplier_bills b, (select app.current_employee_id() as id) me where b.is_demo = p_demo and b.status = 'waiting' and me.id <> b.recorded_by
    and not exists (select from public.employees where id = me.id and is_demo and not p_demo) and exists (select from app.bill_right(b)) $$;
/* What is still to pay now. Held retention is not, until it is released. */
create function app.bill_balance(b public.supplier_bills) returns numeric language sql stable security definer set search_path to '' as $$
  select case when b.status = 'accepted' and app.can_see_cost() then b.total - case when b.released_on is null then b.retention else 0 end - coalesce((select sum(amount) from public.supplier_payments where bill_id = b.id and voided_at is null), 0) else 0 end $$;

/* p_lines: [{"line": order line, "amount": RM}]. Returns 'accepted', or 'waiting' when it does not match the order and the Boss has to look. */
create function app.record_bill(p_id uuid, p_po uuid, p_no text, p_on date, p_due date, p_lines jsonb, p_retention numeric, p_reason text, p_note text) returns text language plpgsql security definer set search_path to '' as $$
declare o record; b public.supplier_bills; v_total numeric; v_order numeric; v_before numeric; v_got numeric; v_line text; v_over text; n integer;
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  select * into b from public.supplier_bills where id = p_id; if found then return b.status; end if; -- pressed twice
  select id, project_id, is_demo, supplier_id, kind, status into o from public.purchase_orders where id = p_po for update;
  if not found then raise exception 'This order no longer exists' using errcode = '23514'; end if;
  perform app.check_side(o.is_demo);
  if o.kind = 'direct' then raise exception 'A direct purchase is already paid, so it has no bill' using errcode = '23514'; end if;
  if o.status not in ('issued','closed') then raise exception 'Only an issued order can be billed' using errcode = '23514'; end if;
  if p_on is null or p_on > app.today() then raise exception 'The bill date cannot be in the future' using errcode = '23514'; end if;
  if exists (select from public.supplier_bills where supplier_id = o.supplier_id and lower(trim(bill_no)) = lower(trim(p_no)) and status <> 'void') then raise exception 'Bill % from this supplier is already recorded', trim(p_no) using errcode = '23514'; end if;
  select sum(amount), count(*) into v_total, n from jsonb_to_recordset(p_lines) x(line uuid, amount numeric) where amount <> 0;
  if n = 0 or v_total <= 0 then raise exception 'Enter what the supplier billed' using errcode = '23514'; end if;
  if (select count(*) from jsonb_to_recordset(p_lines) x(line uuid, amount numeric) join public.purchase_order_lines l on l.id = x.line and l.po_id = p_po where amount <> 0) <> n then raise exception 'This item is not on this order' using errcode = '23514'; end if;
  -- One ringgit of room, for bills rounded to five sen.
  select sum(l.total), coalesce(sum(d.billed), 0), sum(case when l.is_adjustment or o.kind <> 'supply' then l.total else round(l.total * coalesce(g.accepted, 0) / l.qty, 2) end) into v_order, v_before, v_got
  from public.purchase_order_lines l left join lateral (select sum(z.amount) as billed from public.supplier_bill_lines z join public.supplier_bills y on y.id = z.bill_id and y.status <> 'void' where z.po_line_id = l.id) d on true
    left join lateral (select sum(accepted) as accepted from public.deliveries where line_id = l.id and voided_at is null) g on true where l.po_id = p_po;
  if v_before + v_total > v_order + 1 then v_over := 'RM' || to_char(v_before + v_total - v_order, 'FM999,999,999,990.00') || ' more than the order';
  elsif v_before + v_total > v_got + 1 then v_over := 'RM' || to_char(v_before + v_total - v_got, 'FM999,999,999,990.00') || ' more than what has arrived'; end if;
  if v_over is not null and length(trim(coalesce(p_reason, ''))) < 3 then raise exception '%', v_over using errcode = 'LP005'; end if;
  insert into public.supplier_bills (id, project_id, is_demo, po_id, supplier_id, bill_no, billed_on, due_on, total, retention, status, mismatch, reason, note, recorded_by)
  values (p_id, o.project_id, o.is_demo, p_po, o.supplier_id, trim(p_no), p_on, p_due, v_total, coalesce(p_retention, 0), case when v_over is null then 'accepted' else 'waiting' end, v_over, case when v_over is not null then trim(p_reason) end, nullif(trim(p_note), ''), app.current_employee_id()) returning * into b;
  insert into public.supplier_bill_lines (bill_id, po_id, po_line_id, amount) select p_id, p_po, x.line, x.amount from jsonb_to_recordset(p_lines) x(line uuid, amount numeric) where x.amount <> 0;
  if v_over is not null then perform app.tell(o.project_id, 'bill', 'bill:' || p_id, 'Supplier bill for your approval: ' || b.bill_no, array(select e.id from public.employees e where e.is_active and e.is_demo = o.is_demo and e.id <> b.recorded_by
    and (exists (select from public.role_permissions r where r.role_code = e.role_code and r.permission_code = 'purchase.approve') or exists (select from public.approval_cover c where c.cover_id = e.id and c.ended_at is null and app.today() between c.from_on and c.to_on)))); end if;
  return b.status;
end $$;
create function app.open_bill(p_id uuid, p_status text[]) returns public.supplier_bills language plpgsql security definer set search_path to '' as $$
declare b public.supplier_bills;
begin
  select * into b from public.supplier_bills where id = p_id for update;
  if not found then raise exception 'This bill no longer exists' using errcode = '23514'; end if;
  perform app.check_side(b.is_demo);
  if not b.status = any(p_status) then raise exception 'Someone already moved this bill on. Load the latest version' using errcode = '23514'; end if;
  return b;
end $$;
create function app.decide_bill(p_id uuid, p_yes boolean, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare b public.supplier_bills := app.open_bill(p_id, array['waiting']); me uuid := app.current_employee_id(); v_how text; v_for uuid;
begin
  select how, for_id into v_how, v_for from app.bill_right(b);
  if v_how is null then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if me = b.recorded_by then raise exception 'You recorded this bill, so someone else approves it' using errcode = '23514'; end if;
  if p_yes then update public.supplier_bills set status = 'accepted', approved_by = me, approved_at = now(), approved_for = v_for where id = p_id;
  else
    if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say why' using errcode = '23514'; end if;
    update public.supplier_bills set status = 'void', voided_at = now(), voided_by = me, void_reason = trim(p_note) where id = p_id;
  end if;
  perform app.tell(b.project_id, 'bill', 'bill:' || p_id, case when p_yes then 'Supplier bill approved: ' else 'Supplier bill refused: ' end || b.bill_no, array[b.recorded_by]);
end $$;
create function app.void_bill(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to '' as $$
declare b public.supplier_bills := app.open_bill(p_id, array['waiting','accepted']);
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why' using errcode = '23514'; end if;
  if exists (select from public.supplier_payments where bill_id = p_id and voided_at is null) then raise exception 'This bill has payments. Void the payments first' using errcode = '23514'; end if;
  update public.supplier_bills set status = 'void', voided_at = now(), voided_by = app.current_employee_id(), void_reason = trim(p_reason) where id = p_id;
  perform app.tell(b.project_id, 'bill', 'bill:' || p_id, 'Voided', '{}');
end $$;
create function app.pay_bill(p_id uuid, p_bill uuid, p_amount numeric, p_on date, p_method text, p_ref text) returns void language plpgsql security definer set search_path to '' as $$
declare b public.supplier_bills;
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if exists (select from public.supplier_payments where id = p_id) then return; end if; -- pressed twice
  b := app.open_bill(p_bill, array['accepted']);
  if p_on is null or p_on > app.today() then raise exception 'The payment date cannot be in the future' using errcode = '23514'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > app.bill_balance(b) then raise exception 'RM% is left to pay on this bill', to_char(app.bill_balance(b), 'FM999,999,999,990.00') using errcode = '23514'; end if;
  insert into public.supplier_payments (id, bill_id, project_id, amount, paid_on, method, reference, recorded_by) values (p_id, p_bill, b.project_id, p_amount, p_on, p_method, nullif(trim(p_ref), ''), app.current_employee_id());
end $$;
create function app.void_supplier_payment(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to '' as $$
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why' using errcode = '23514'; end if;
  perform app.open_bill((select bill_id from public.supplier_payments where id = p_id), array['accepted']);
  update public.supplier_payments set voided_at = now(), voided_by = app.current_employee_id(), void_reason = trim(p_reason) where id = p_id and voided_at is null;
  if not found then raise exception 'This payment is already void' using errcode = '23514'; end if;
end $$;
create function app.release_bill_retention(p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
declare b public.supplier_bills := app.open_bill(p_id, array['accepted']);
begin
  if not app.can_bill() then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if b.retention = 0 or b.released_on is not null then raise exception 'Nothing is held back on this bill' using errcode = '23514'; end if;
  update public.supplier_bills set released_on = app.today(), released_by = app.current_employee_id() where id = p_id;
end $$;

-- Figures ------------------------------------------------------------------------------------------
-- "Committed" still means everything the company is bound to: what is billed, plus what is ordered and not billed yet. A bill above the order raises it. "Actual" is the billed part.
create or replace view purchase_line_costs with (security_invoker = true) as
select l.id, l.po_id, l.project_id, l.budget_line_id, l.total, l.qty, coalesce(d.accepted, 0) as accepted,
  case when l.total > 0 and o.kind <> 'direct' then greatest(v.worth, coalesce(b.billed, 0)) else v.worth end::numeric(14,2) as committed,
  case when o.kind = 'direct' then v.worth else coalesce(b.billed, 0) end::numeric(14,2) as actual
from purchase_order_lines l join purchase_orders o on o.id = l.po_id
left join lateral (select sum(accepted) as accepted from deliveries where line_id = l.id and voided_at is null) d on true
left join lateral (select sum(z.amount) as billed from supplier_bill_lines z join supplier_bills y on y.id = z.bill_id and y.status = 'accepted' where z.po_line_id = l.id) b on true
cross join lateral (select case o.status when 'issued' then l.total when 'closed' then case when l.is_adjustment or o.kind <> 'supply' then l.total else round(l.total * coalesce(d.accepted, 0) / l.qty, 2) end else 0 end as worth) v;

create or replace view budget_line_costs with (security_invoker = true) as
select b.id, b.project_id, b.amount, case when b.change_id is null or t.change_state = 'approved' then b.amount else 0 end::numeric(14,2) as budget,
  coalesce(c.committed, 0)::numeric(14,2) as committed,
  case when b.buying_done then coalesce(c.committed, 0)
    else greatest(case when b.change_id is null or t.change_state = 'approved' then b.amount else 0 end, coalesce(c.committed, 0)) end::numeric(14,2) as forecast,
  coalesce(c.actual, 0)::numeric(14,2) as actual
from project_budget_lines b left join project_tasks t on t.id = b.change_id
left join lateral (select sum(committed) as committed, sum(actual) as actual from purchase_line_costs where budget_line_id = b.id) c on true;

create or replace view project_costs with (security_invoker = true) as
select p.id, p.project_code, p.name, p.is_demo, p.status, p.stage, p.contract_value, t.sst::numeric(14,2) as client_sst, p.quotation_ref, p.quotation_date, p.budget_locked_at,
  c.changes, r.revenue, coalesce(b.lines, 0) as lines, b.original, b.budget, coalesce(b.committed, 0)::numeric(14,2) as committed, b.forecast,
  coalesce(b.over_lines, 0) as over_lines, coalesce(b.provisional_open, 0) as provisional_open,
  case when b.lines > 0 and r.revenue > 0 then (r.revenue - b.forecast)::numeric(14,2) end as margin,
  case when b.lines > 0 and r.revenue > 0 then round(100 * (r.revenue - b.forecast) / r.revenue, 1) end as margin_pct,
  coalesce(b.actual, 0)::numeric(14,2) as actual, i.total::numeric(14,2) as invoiced, c.received, o.paid::numeric(14,2) as paid_out, o.owed::numeric(14,2) as owed_out, pb.project_id is not null as sst_set
from projects p left join project_billing pb on pb.project_id = p.id
left join lateral (select coalesce(sum(amount_due) filter (where change_id is not null), 0)::numeric(14,2) as changes, coalesce(sum(amount_received), 0)::numeric(14,2) as received from project_milestones where project_id = p.id and kind = 'payment' and reversed_at is null) c on true
left join lateral (select coalesce(sum(total), 0) as total, coalesce(sum(sst), 0) as sst from client_invoices where project_id = p.id and status = 'issued') i on true
-- What was invoiced carries the SST on the invoices; the rest carries the rate of the project.
left join lateral (select case when pb.project_id is null then p.client_sst else i.sst + app.sst_in(p.contract_value + c.changes - i.total, case when pb.sst_on then pb.sst_rate else 0 end) end as sst) t on true
left join lateral (select (p.contract_value + c.changes - coalesce(t.sst, 0))::numeric(14,2) as revenue) r on true
left join lateral (select count(*)::integer as lines, sum(l.original_amount) as original, sum(x.budget) as budget, sum(x.committed) as committed, sum(x.forecast) as forecast, sum(x.actual) as actual,
    (count(*) filter (where x.committed > x.budget))::integer as over_lines, (count(*) filter (where l.provisional and not l.buying_done))::integer as provisional_open
  from project_budget_lines l join budget_line_costs x on x.id = l.id where l.project_id = p.id) b on true
left join lateral (select coalesce((select sum(amount) from supplier_payments where project_id = p.id and voided_at is null), 0) + coalesce((select sum(x.actual) from purchase_line_costs x join purchase_orders z on z.id = x.po_id where z.project_id = p.id and z.kind = 'direct'), 0) as paid,
    coalesce((select sum(app.bill_balance(s)) from supplier_bills s where s.project_id = p.id), 0) as owed) o on true
where (select app.can_see_cost());

-- Same as before, plus supplier bills to pay, for the people who pay them.
create or replace function app.refresh_purchase_notices() returns void language plpgsql security definer set search_path to '' as $$
declare me uuid := app.current_employee_id();
begin
  if me is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('notices:' || me, 0));
  with wanted as materialized (
    select o.project_id, 'purchase_overdue' as kind, 'Delivery overdue: ' || o.po_no || ' from ' || s.name || ' (' || p.project_code || ')' as title, 'polate:' || o.id || ':' || o.expected_on as key
    from public.purchase_orders o join public.projects p on p.id = o.project_id join public.suppliers s on s.id = o.supplier_id
    where o.status = 'issued' and o.kind = 'supply' and o.expected_on < app.today() and p.status = 'active'
      and (p.project_manager_id = me or o.issued_by = me or exists (select from public.employees e join public.departments d on d.id = e.department_id where e.id = me and d.name = 'Admin & Purchasing'))
      and exists (select from public.purchase_order_lines l where l.po_id = o.id and not l.is_adjustment
        and l.qty > (select coalesce(sum(accepted), 0) from public.deliveries d where d.line_id = l.id and d.voided_at is null))
    union all
    select b.project_id, case when b.due_on < app.today() then 'bill_overdue' else 'bill_due' end, case when b.due_on < app.today() then 'Supplier bill overdue: ' else 'Supplier bill due soon: ' end || b.bill_no || ' from ' || s.name || ' (' || p.project_code || ')', 'billdue:' || b.id || case when b.due_on < app.today() then ':late' else '' end
    from public.supplier_bills b join public.projects p on p.id = b.project_id join public.suppliers s on s.id = b.supplier_id
    where (select app.can_bill()) and b.status = 'accepted' and b.due_on <= app.today() + 3 and app.bill_balance(b) > 0
  ), closed as (
    update public.notifications n set closed_at = now(), read_at = coalesce(n.read_at, now())
    where n.employee_id = me and n.kind in ('purchase_overdue','bill_due','bill_overdue') and n.closed_at is null and not exists (select from wanted w where w.key = n.dedupe_key)
  ), reopened as (
    update public.notifications n set closed_at = null, read_at = null from wanted w where n.employee_id = me and n.closed_at is not null and n.dedupe_key = w.key
  )
  insert into public.notifications (employee_id, project_id, kind, title, dedupe_key)
  select me, w.project_id, w.kind, w.title, w.key from wanted w
  where not exists (select from public.notifications n where n.employee_id = me and n.dedupe_key = w.key) on conflict do nothing;
end $$;

-- Access --------------------------------------------------------------------------------------------
create trigger audit after insert or update on client_invoices for each row execute function app.audit_change();
create trigger audit after insert or update on supplier_bills for each row execute function app.audit_change();
create trigger audit after insert or update on supplier_payments for each row execute function app.audit_change();
do $$ declare f regprocedure; t text; r text; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('can_bill','valid_plan','sst_in','billing_of','save_billing_defaults','save_project_billing','tax_client_quote','quote_accepted','check_billed','move_retention','date_retention','issue_invoice','void_invoice','check_invoiced_contract','set_invoice_ref',
    'add_payment_plan','replan_payments','bill_right','bill_inbox','bill_balance','record_bill','open_bill','decide_bill','void_bill','pay_bill','void_supplier_payment','release_bill_retention') loop execute format('revoke all on function %s from public', f); end loop;
  foreach t in array array['project_billing','client_invoices','supplier_bills','supplier_bill_lines','supplier_payments'] loop
    execute format('alter table %I enable row level security', t); execute format('grant select on %I to id_cos_app', t);
    for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop execute format('revoke all on %I from %I', t, r); end loop;
  end loop;
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop execute format('revoke all on purchase_line_costs, budget_line_costs, project_costs from %I', r); end loop;
end $$;
-- The tables are read directly and written only through the functions, which check who, what and how much.
grant execute on function app.can_bill(), app.valid_plan(jsonb), app.sst_in(numeric, numeric), app.billing_of(uuid), app.save_billing_defaults(jsonb), app.save_project_billing(uuid, boolean, numeric, numeric, numeric, numeric), app.tax_client_quote(uuid), app.issue_invoice(uuid, uuid, numeric, text, date, date, numeric, numeric, text, text), app.void_invoice(uuid, text), app.set_invoice_ref(uuid, text),
  app.add_payment_plan(uuid, numeric, jsonb, uuid), app.replan_payments(uuid, jsonb), app.bill_inbox(boolean), app.bill_balance(supplier_bills), app.record_bill(uuid, uuid, text, date, date, jsonb, numeric, text, text), app.decide_bill(uuid, boolean, text), app.void_bill(uuid, text), app.pay_bill(uuid, uuid, numeric, date, text, text), app.void_supplier_payment(uuid, text), app.release_bill_retention(uuid) to id_cos_app;
grant insert (sst_rate), update (sst_rate) on client_quotes to id_cos_app;
-- Contract value and payment stages are open to every working role, so invoices are too. Bills show what the company pays, so they stay with cost.
create policy read on project_billing for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy read on client_invoices for select to id_cos_app using ((select app.has_permission('core.projects.view')));
create policy read on supplier_bills for select to id_cos_app using ((select app.can_see_cost()));
create policy read on supplier_bill_lines for select to id_cos_app using ((select app.can_see_cost()));
create policy read on supplier_payments for select to id_cos_app using ((select app.can_see_cost()));
create policy bills on audit_log as restrictive for select to id_cos_app using (record_type not in ('supplier_bills','supplier_payments') or (select app.can_see_cost()));
