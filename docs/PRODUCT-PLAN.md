# Product plan: Interior Design & Construction Project Control System

Version 1, 27 December 2026. It compares the product specification and its eight mock-ups with the application as built, and sets the order of work.
Status words mean one thing here. **Built**: working and tested. **Partial**: part of it works. **Not built**: nothing to show yet.

**Main decision: extend the existing application. Do not rebuild.** The database, history, costs and payments already follow the rules the specification asks for. What was missing at the start was department visibility, the approval chain, files and Sales.

---

## 1. Existing system audit

| Module | Status | Works today | Missing against the specification |
|---|---|---|---|
| M01 Dashboard | **Built** (wave 1) | One row per project: sales, design, procurement, site and overall %, client payment, next milestone, health with its reason. Six filters, search, attention counts, next milestones, alerts, purchases waiting for you | "Over budget" alert |
| M02 Projects | **Partial** | Registration, automatic ID, client, contract, team, programme, field-by-field history (who, old, new, when), documents | Client contacts as a list, client address, page tabs |
| M03 Sales | **Built** (wave 4) | Enquiries, a pipeline worked out from the records, client quotation with BOQ and revisions, Boss approval, the client's answer, budget from the accepted BOQ, client changes, reasons for lost jobs | – |
| M04 Design | **Built** (waves 1 and 3) | Team cards with load, design stages with dates, by-stage, workload and timeline views, design items, drawing register with revisions, internal check and the client's answer | Client's own sign-in to comment, not planned |
| M05 Procurement | **Built** (wave 2) | Material request, quotations side by side, recommendation, Finance review, Boss approval with cover by the coordinator, supplier's file on each quotation, purchase order, part and rejected deliveries, returns, late deliveries, budget check | Vendor confirmation as its own step |
| M06 Site | **Built** (wave 3) | Contractor schedule with seven steps, readiness and handover checklists, defects with photos, handover record, client changes, site issues, WhatsApp message | Daily site report |
| M07 Costs | **Built** (wave 4) | Budget by trade, committed, actual, paid, still to pay, expected cost and margin, reasons for going over, money in and out by month | Contingency as its own line |
| M08 Finance | **Built** (wave 4) | Payment plan, invoices by stage, share, amount or work done, SST on or off, retention, receipts, supplier bills checked against the order, Boss approval when they differ, payments out, voids with reasons | Sending e-Invoices to LHDN, supplier credit notes, bank files |
| M09 Settings | **Built** (wave 5) | My profile, block pictures or own photo, team and access, configurable roles, who can do what, account history, company profile, version | Password reset by email |
| Reports | **Built** (wave 5) | Management report by month, project report for the team or the client, both on A4 paper; every list as Excel or CSV, or all in one Excel file | Daily site report |

### Conflicts found, and how each is settled

| # | Conflict | Decision |
|---|---|---|
| 1 | Overall % is an average of departments in the mock-up, but progress is already weighted by milestone | Keep **one** definition: the weighted programme. An average would call a project 67% when design and procurement are finished and nothing is built |
| 2 | Mock-up figures do not add up. Example: Eco Forest, budget RM420k, actual RM230k, shown as variance RM50k and remaining RM190k | Mock-up numbers are not used as rules. Costs follow section 4 |
| 3 | "LEGO-inspired" figures. The minifigure shape is a registered trade mark | Original square-headed block characters, with no logo on any of them |
| 4 | The specification lists eight design stages, the company works in five | **Settled**: Site measurement, Concept board, Working drawing, 3D modelling and rendering, Detail drawing. Design sign-off stays as the closing step, because buying should not start before the client approves |
| 5 | Every purchase goes to the boss. That includes RM50 of hinges | Built as specified, with one setting: a small-purchase limit, default RM0, so nothing skips approval until a director sets it |
| 6 | Earlier decision: everybody may edit projects. The new specification: roles own their part | Visibility stays open. Approvals, contract, prices and payments become role-restricted |
| 7 | M07 and M08 both list supplier bills and payments | Costs **reads** them. Finance **owns** them |
| 8 | Handover appears in Sales, Site and a separate menu item | One handover record, owned by Site. Sales reads it. The separate menu item is gone |
| 9 | Site "client request" and Sales "client request" | One record with one status. Either side can raise it; Sales prices it |

### Not worth building
- **A second procurement status set.** Status is worked out from orders and deliveries, never typed.
- **Typed progress percentages.** A typed % is an opinion, and the dashboard would then report opinions.
- **A separate change log per module.** One audit history already covers every table.
- **3D renders in every header.** One small drawing on the dashboard. The space belongs to data.

---

## 2. Product architecture

```
Browser / PWA ─ HTTPS ─ Next.js on Cloudflare ─ one transaction per request ─ PostgreSQL
 no business data        sign-in, input checks     as the signed-in person      permissions, rules, history
                                 │
                                 └─ files: in the same database in small parts, opened only with a sign-in
```

| Principle | Meaning in practice |
|---|---|
| One project record | Every module points to the same project ID. Nobody types a project name twice |
| One owner per fact | Selling price: Sales. Purchase price: Procurement. Money in and out: Finance. Dates on site: Site. Others read |
| Rules live in the database | Approval, budget and sign-off rules hold even if a screen has a fault |
| Status is derived | "Late", "At risk", "Received" come from dates and records |
| Company name is data | Name, system name and ID prefix come from Settings. No company name in the code of any screen |

**Several companies.** Now: one database and one deployment per company, which gives complete separation at no extra complexity. Wave 6: one shared platform, with a company on every record and the database refusing any row of another company. Doing it earlier would slow every wave for customers who do not exist yet.

---

## 3. Module dependency map

```mermaid
flowchart LR
  P[M02 Projects<br/>master record] --> S[M03 Sales<br/>quotation, client BOQ]
  P --> D[M04 Design<br/>stages, drawings]
  S -->|approved BOQ| C[M07 Costs<br/>budget]
  D -->|issued drawings, material schedule| R[M05 Procurement<br/>request to PO]
  C -->|budget line| R
  R -->|review| F[M08 Finance]
  F -->|approval| B((Boss))
  B -->|PO| R
  R -->|delivery| T[M06 Site<br/>schedule, defects]
  T -->|VO request| S
  T -->|defective goods| R
  R -->|committed| C
  F -->|supplier bill: actual| C
  F -->|client receipts| X[M01 Dashboard]
  D --> X
  R --> X
  T --> X
  C --> X
```

| To build | Needs first | Why |
|---|---|---|
| Purchase approval | Budget lines (built) | Finance reviews against a budget |
| Defect photos, drawings, quotations | File storage | All three need the same private storage. Build it once |
| Supplier bills | Approved POs | A bill is matched to an order |
| Client BOQ to budget | Sales module | Sell price and cost price stay in separate tables |
| Configurable roles | All approval steps known | Otherwise the permission list keeps changing |

---

## 4. Database relationship plan

```mermaid
erDiagram
  projects ||--o{ project_milestones : "programme and payment stages"
  projects ||--o| design_projects : has
  design_projects ||--o{ design_project_stages : "5 stages and sign-off"
  projects ||--o{ project_budget_lines : budget
  project_budget_lines ||--o{ purchase_request_lines : "charged to"
  purchase_requests ||--|{ purchase_request_lines : contains
  purchase_requests ||--o{ supplier_quotes : "2 to 3 vendors"
  purchase_requests ||--o{ purchase_decisions : "every step, never edited"
  purchase_requests ||--o| purchase_orders : becomes
  purchase_orders ||--|{ purchase_order_lines : contains
  purchase_order_lines ||--o{ deliveries : received
  deliveries ||--o{ supplier_returns : rejected
  purchase_orders ||--o{ supplier_bills : billed
  projects ||--o{ site_contractors : "one per trade"
  site_contractors ||--o{ contractor_dates : "7 steps"
  projects ||--o{ defects : has
  projects ||--o{ client_quotes : "Sales owns"
```

| Wave | Migration adds | Way back |
|---|---|---|
| 1, done | `company_profile`, profile picture, department of a milestone, design stages, `project_signals()` | Everything is an addition. The previous version of the app still runs on the new database |
| 2, done | `purchase_requests`, `purchase_request_lines`, `supplier_quotes`, `supplier_quote_lines`, `purchase_decisions`, `approval_cover`, `supplier_returns`, three roles, the small-purchase limit | New tables. Orders made before the change keep working without a request. The previous version still reads the new database, but cannot issue an order there |
| 3, done | `site_contractors`, `contractor_dates`, `site_checks`, `defects`, `handovers`, `file_parts`; new columns on `project_documents` and `design_revisions` | Everything is an addition. Existing site issues stay where they are; defects link to them |
| 4, first part | `client_quotes`, `client_quote_lines`, `client_quote_costs`, `client_quote_decisions`; the project status `proposal`; new columns on `projects`, `project_budget_lines` and `project_milestones` | Enquiries become active or are closed, then the tables can go. The unused status value stays, which does no harm |
| 4, second part | `client_invoices`, `project_billing`, `supplier_bills`, `supplier_bill_lines`, `supplier_payments`; new columns on `company_profile`, `client_quotes` and `project_milestones` | Everything is an addition. The previous version still runs on the new database |
| 5, built | `permissions`, `employee_photos`; new columns on `roles`; two new rights; functions to save and remove a role | The current roles are the default. The previous version still runs on the new database |
| 6 | `companies`, a company on every record | Rehearsed on a copy of live first |

**No double counting.** One rule, enforced per order line:
```
Actual            = supplier bills accepted
Still committed   = order value - bills accepted against it (never below zero)
Exposure          = actual + still committed (shown as "Committed" on screen)
Expected cost     = the larger of budget and exposure; once buying is finished, exposure alone
Gross profit      = contract + approved changes - tax - expected cost
```
When a bill arrives, money moves from "committed" to "actual". The total does not change unless the bill differs from the order.

**Every migration**: numbered, never edited after release, one transaction, tested on a filled copy, live backup first, figures compared before and after.

---

## 5. UI/UX design system

| Token | Value | Use |
|---|---|---|
| Construction Yellow | `#ffc814` | Active menu, page icon, progress, one primary figure |
| Charcoal | `#1f1e1d` | Sidebar, main button, text |
| Cream / card | `#f8f3ea` / `#fffefb` | Page / surface |
| Green, amber, red, blue | status only | Always with a word beside it, never colour alone |
| Type | Hanken Grotesk; Oswald for the company name | Body 16px, labels 13px, figures aligned |

- **Page pattern**: icon and title, one main action, figures that filter, then the table. Same on every module.
- **Yellow never carries text on white.** It fails contrast. Dark text on yellow passes.
- **Density**: tables for comparison, cards for people and summaries. A project row shows nine facts in one line on a laptop.
- **Phone**: a table row becomes a card. Controls are at least 44 px. Site and My Work are phone-first; Costs and approvals are desktop-first.
- **Block characters**: people only (profile, designer, sales). Never as page decoration.
- **Motion**: the alert ticker, a slight parallax on the room drawing, and the side-scrolling project view. All stop when the device asks for reduced motion.

---

## 6. Development roadmap

Each wave ends with something usable, passes every test, and goes live only after your approval.

| Wave | Delivers | You decide before it starts |
|---|---|---|
| **1. Command centre** (released) | One-row dashboard, design team and stages, company profile, profiles, new theme | Settled |
| **2. Purchase approval** (released) | Material request, 2–3 quotations side by side, recommendation, finance review, boss approval, PO, returns | Stand-in for the Boss is settled: the Project Coordinator. Before real use: name the people who are Finance, Boss, coordinator and purchasing in Settings, Team |
| **3. Site and files** (released) | Private storage, contractor schedule on the master timeline, readiness checklist, defects with photos, client changes, drawing register, handover | Still open: paid storage before many real photos. The defect liability date is typed per project |
| **4. Sales and money** | Pipeline, client quotation and BOQ to budget, supplier bills, actual cost, client invoices, cost curve | Settled: SST on or off with a typed rate, retention and the payment plan are settings, and a claim can be adjusted. The accountant confirms the values before real use |
| **5. Access and reports** | Configurable roles, own photo, PDF and Excel reports. Password reset by email follows when there is a domain | Own domain and email service, for the reset only |
| **6. Several companies** | Company separation, white-label, subscription fields without billing | A second company that is ready to use it |

**Recommendation**: run two or three real projects on waves 1 and 2 before starting wave 4. Stage names, weights and approval steps are cheap to change now and costly later.

---

## 7. Security and permission matrix

**Target** for the eight roles in the specification. V = view, E = create and edit, A = approve, – = no access. Applied step by step in waves 2 to 5.

| | System Admin | Director | Project Manager | Sales | Designer | Procurement | Site Supervisor | Finance |
|---|---|---|---|---|---|---|---|---|
| Projects and programme | V | V | E | E | V | V | V | V |
| Contract value | – | E | V | E | – | – | – | V |
| Client quotation and BOQ | – | A | V | E | – | – | – | V |
| Design stages and drawings | V | V | E | V | E (own) | V | V | – |
| Material request | – | V | E | – | E | E | E | V |
| Quotations and recommendation | – | V | V | – | – | E | – | V |
| Finance review | – | V | – | – | – | – | – | A |
| Purchase approval | – | **A** | – | – | – | – | – | – |
| Purchase order | – | V | V | – | – | E (after approval) | V (no price) | V |
| Goods receiving, defects, contractor dates | V | V | E | V | V | E | E | V |
| Budget, cost and margin | – | V | V | – | – | V (no margin) | – | V |
| Supplier bills and payments | – | A | – | – | – | – | – | E |
| Client invoices and receipts | – | V | V | V | – | – | – | E |
| Accounts and roles | E | V | – | – | – | – | – | – |

Rules the database enforces, whatever the role:
1. Nobody approves a request they raised, recommended or reviewed. This holds even for someone with two roles.
2. **When the Boss is away, the Project Coordinator approves.** The Boss sets the dates of absence, and the cover starts and ends with them. Each approval is recorded as "approved by the coordinator for the Boss", and the Boss sees the list on return. Outside those dates the coordinator cannot approve. Rule 1 still applies: a request the coordinator raised waits for the Boss.
3. Changing a price, quantity or supplier after approval cancels the approval.
4. A PO is issued only at the approved supplier and amount.
5. System Admin manages accounts, not money. An administrator who can also approve purchases is one person too powerful.
6. Money records are voided with a reason, never deleted.
7. History is written by the database and cannot be edited by any role.
8. Demo and live records can never be linked.

---

## 8. Testing strategy

| Level | Checks | Now |
|---|---|---|
| Database rules | Permissions, amounts to the sen, approvals, sign-off, demo separation, run as each role | 126 tests |
| Browser | Real tasks from sign-in to history, including lost connection, double click and an old tab | 189 checks |
| Hosting | The same browser checks on Cloudflare's own runtime | Every release |
| Upgrade | New migration on a filled older database; every total compared before and after | Every migration |
| Layout | Phone, tablet, laptop, TV: no sideways overflow, 44 px controls | Every release |
| Real use | You run a listed task with real people | Start of each wave |

**Integration test, grown one step per wave until it runs end to end:**

| Step | Expected result | Wave |
|---|---|---|
| Sales person set on a new project | One row on the dashboard | 1, passes |
| Design set up, first stage completed | 5% design on both the dashboard and the project | 1, passes |
| Material request raised and quoted | Finance is told; no money is committed | 2, passes |
| Finance reviews, Boss approves | The person who raised it is refused if they try to approve | 2, passes |
| Boss is away, Project Coordinator approves | Accepted within the dates of absence, refused outside them | 2, passes |
| PO issued | Committed goes up by exactly the approved amount | 2, passes |
| Site Supervisor receives part of the goods | Procurement % moves; the balance shows late after its date | 2, passes |
| Defective goods returned and replaced | Accepted quantity is right; cost does not change | 2, passes |
| Supplier bill accepted | Actual rises by the bill; expected cost and margin do not move, because the order was already counted | 4, passes |
| Progress claim with retention | The stages still add up to the contract, and the part held back has its own stage | 4, passes |
| Dashboard | Every figure above agrees with its own module | All |

**A wave is finished when** all tests pass, a rollback is written, the screens were checked on phone and laptop, and this document says what is still missing.
