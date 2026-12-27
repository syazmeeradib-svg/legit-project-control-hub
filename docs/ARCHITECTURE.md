# Architecture

## Starting point
The `id-cos` database already held employees, roles, departments, clients, projects, design stages, the activity log, and password and session tables.

Decision: extend this database, do not create a second one. A separate database would split project records between two systems.

## Shape
```
Browser / PWA ── HTTPS ── Next.js server ── one Postgres transaction per request ── Supabase Postgres
   no data stored          sign-in, validation      role id_cos_app + employee id        row-level security, constraints, triggers
```

| Layer | Files | Rule |
|---|---|---|
| Screens | `app/`, `components/` | Never talks to the database directly |
| Reads | `lib/queries.ts` | Always scoped to demo or live |
| Writes | `lib/actions.ts` | Checks sign-in, permission and input |
| Costs | `lib/cost-queries.ts`, `lib/cost-actions.ts`, `components/costs-*.tsx` | The only files that read or write prices |
| Labels, statuses, formats | `lib/domain.ts` | One definition, used everywhere |
| Design tokens | `styles/tokens.css` | Colours, type and spacing start here |
| Database | `db/migrations/` | Numbered files, never edited after they are applied |

## Data model added by 0005
`projects` gains stage, category, contract value, target and completion dates. New tables: `project_members`, `project_milestones` (programme and payment), `project_tasks`, `project_documents` (metadata only), `notifications`, `audit_log`. All link by foreign key to the one project record.

## Costs, added by 0008
```
Contract + approved changes - SST          what the project earns
Budget line (trade, qty, unit cost)        what we plan to spend
   └ Purchase order line                   what we have ordered: committed
        └ Delivery                         what arrived, in quantity only
```
- **Expected cost** of a line is the larger of its budget and its orders. Once buying is finished for the line, it is the orders alone.
- **Expected margin** is earnings less expected cost, before own staff and overheads. No contract value or no budget means no margin is shown.
- **Budget lock** keeps the agreed amounts for good. A later change needs a reason.
- **An order over budget** needs a reason, and management is notified without the amount.
- **An issued order is frozen.** A price difference is added as an adjustment line. A wrong delivery is undone, never erased.
- **Closing short** counts only what arrived and releases the rest.
- **Who sees prices**: admin, management, project managers, and the Accounts and Purchasing departments. The database enforces it (`app.can_see_cost()`), including in the history. Everyone else reads quantities through `app.purchase_items()`, which has no price column.
- Not recorded: supplier invoices, subcontractor claims, retention and payments out. "Committed" is not "paid".

## Command centre and design, added by 0012
- **Department figures** come from `app.project_signals()`: design from its stages, procurement from budget lines and deliveries, site from its milestones. It returns no purchase price.
- **Before a department keeps its own records**, its figure comes from the milestones marked for that department. The overall figure is always the weighted programme.
- **Health**: delayed when a date has passed; at risk for a late delivery, an overdue client payment or progress behind the programme. The reason is shown beside it (`health()` in `lib/domain.ts`).
- **Design sign-off** is refused while an earlier stage is open. A stage counts half while in progress.
- **Designer load** is running designs against the number that person can carry, set in Settings.
- **Company name, system name and project ID prefix** are one row in `company_profile`.

## Purchase approval, added by 0013
```
Request -> quotations -> recommendation -> Finance -> Boss (or cover) -> purchase order -> delivery -> return
open                                      review     approval            approved -> ordered
```
- **An order can be issued only from an approved request**, at the approved supplier, items and prices. The database refuses anything else. Things already bought go through the same steps and are recorded as such.
- **Nobody approves what they asked for, recommended or reviewed**, whatever roles they hold. System Admin cannot review or approve.
- **Cover**: the Boss sets the days. On those days the Project Coordinator approves for the Boss, and the record says so. Outside them it is refused.
- **Any change after sending** (supplier, price, quantity) takes the request back to quotations and cancels what was given.
- **Small-purchase limit** is RM0, so everything goes to the Boss. Only someone who approves purchases can change it.
- **A price increase on an issued order** is a request of its own and goes through Finance and the Boss. A decrease does not.
- **Each step is a row in `purchase_decisions`** with the person, the amount and the reason. The app has no right to change or delete one.
- **Rejected goods open a return by themselves.** It closes as replaced only when the replacement has arrived.
- **Who is who**: Finance is the Finance role or the Accounts department; purchasing is the Procurement role or the Admin & Purchasing department; the Boss is the Management role.
- **Trying it as someone else** works only for an administrator, in the demo set, as a demo person (`lib/auth.ts`). What is saved then carries the demo person's name.
- Quotation prices follow the same rule as costs: people who may not see prices see the items and the step, never an amount.

## Business rules
- **ID**: `LEGIT-YYYY-NNN`, assigned by the database (the prefix is set in Settings, Company), never reused or changed.
- **Progress**: weighted milestones. Verified = full weight. Open = the share of its work items completed. Nobody types a percentage.
- **Delay**: days past the target date, or past the oldest unverified milestone, whichever is greater. Active projects only.
- **Milestone verification**: refused while linked work is open.
- **Payments**: stage amounts add up to the contract value to the sen; receiving more than the stage amount is refused.
- **Demo data**: a database constraint stops a demo project using a live client, and the reverse. Demo and live are never on screen together.

## Security
- Passwords hashed with scrypt; lock after repeated failures; sessions stored as hashes in an HTTP-only cookie.
- Every working role can view and update projects. `viewer` is read-only. Only admin manages accounts.
- The audit history is written by triggers. The app role can read it but cannot change it.
- The PWA caches only interface files. Project data is never kept on the device, so the app needs a connection.

## Site and files, added by 0014
```
Contractor: site walk -> measurement -> fabrication -> delivery -> installation -> inspection -> handover
Defect:     to fix -> fixed -> checked and closed (needs a photo after the fix) | not a defect (needs a reason)
Drawing:    revision -> internal check -> Boss, if asked -> client's answer -> the site builds from it
```
- **Steps finish in order.** A step the job does not have is marked as not needed. A contractor with open defects cannot hand over.
- **A handover** needs every check done and no major defect. Minor defects may stay open and are counted on the record. Reopening needs a reason.
- **Statuses of defects, handovers and drawings move only through database functions.** The app has no right to write them directly.
- **Nobody checks a drawing they uploaded.** An old revision stays visible, and the site keeps the last one the client approved until a newer one is approved.
- **Files**: a row in `project_documents` first (rules, size, space), then parts in `file_parts` through `/api/files/[id]`. Sending a part again changes nothing, so a weak signal can retry. The first bytes must match the file type.
- **Who sees files**: signed-in staff. Quotation files and the contract and payment folders only people who may see costs, and whoever added them.
- **Removing a file** deletes its content and keeps who removed it. Drawing revisions, photos of closed defects and files of a signed handover stay.

## Sales, added by 0015
```
Enquiry (status proposal) -> design starts -> quotation and BOQ -> Boss -> client -> project is active
Quotation: draft -> with the Boss -> approved -> with the client -> accepted | declined
                                                      a newer revision, once sent -> replaced
```
- **The step in the pipeline is worked out** (`pipeAt` in `lib/sales.ts`), never typed. An enquiry has its project ID from the first day, and is not counted as running, late or paying.
- **Prices change only in a draft**, so a changed price always goes to the Boss again. Nobody approves a quotation they prepared or sent for approval. The Boss's cover works here too.
- **The client keeps the old quotation** until the newer revision is recorded as sent.
- **Price and cost are in separate tables.** Sales sets the price and does not see the cost. Purchasing fills in the cost, until the client answers.
- **An accepted quotation** sets the contract value, the SST and the reference. The budget is made from the costs, one line per trade or per item. A line without a cost is marked provisional. After that the contract value changes only through client changes.
- **A wrongly recorded acceptance** can be undone by the Boss, until a payment, a purchase or a lock follows it.
- **SST is a switch and a rate someone types.** The app never decides whether it applies, because that comes from the accountant.
- **Who sees quotations**: Sales, administrators, the Boss and people who may see costs. The database hides them from everyone else, also in exports.

## Money, added by 0016
```
Payment stage -> invoice (all, a share, an amount, or work done so far) -> receipts
Order -> supplier bill -> accepted, or waits for the Boss when it is above the order or above what arrived -> payments
```
- **SST, retention and the payment plan are settings**, for the company and then for each project. A project keeps its own copy from its first invoice or accepted quotation, so a later change in Settings does not touch old contracts.
- **Amounts include SST.** The contract value and the stages are what the client pays. The invoice works out the SST part from the rate, on the amount after retention. The accountant has to confirm that basis before real use.
- **A smaller claim splits its stage.** The rest stays as its own stage, and retention becomes up to two stages: at handover, and after the defect period. The stages always add up to the contract.
- **Work done** is the total up to today. The claim is that share of the contract less what was claimed before.
- **An invoice never changes.** A wrong one is voided with a reason and keeps its number. Only its accounting or e-Invoice number can be added later. The app does not send anything to LHDN.
- **A bill is charged line by line to its order**, so actual cost lands on the right budget line. The same number from the same supplier is refused. The person who recorded a bill cannot approve it.
- **Recording a payment does not move money.** It records what was already paid, and can be voided with a reason.
- **Who**: Finance, management and the Accounts department issue invoices and record bills. Supplier bills are visible only to people who may see costs; client invoices to everyone who may see the project.

## Roles, photos and reports, added by 0017
- **A role is a list of rights.** The list of rights belongs to the program (`permissions`); which role has them is data (`role_permissions`). A right that needs another one brings it along.
- **Only a real Boss changes roles**, never an admin and never a demo person. Live and demo people share the roles, so they are read-only while demo data is open.
- **Fixed on purpose**: the Boss role keeps every right, the viewer only looks, final approval of purchases and bills stays with the Boss (use cover when they are away), and the Admin role can never get money rights.
- **Roles are not the only source of money rights.** The Accounts and Admin & Purchasing departments bring some too, so Settings, Roles shows who can really do each thing.
- **Every change of a role is in the account history**, with what was added and taken away.
- **Own photo**: cut to a 256 pixel square JPEG in the browser, at most 60 KB, kept in the database, shown only to signed-in people, deleted when it is no longer used.
- **Reports hold no figures of their own.** They read the same records as the screens. Money in the management report is for the month; project status is always as of today, and the page says so.
- **The client copy of a project report** leaves out payments, delay causes, contractors, defects and earlier dates before the page is made, so they are not in the page source either. A message to the client is printed and not saved.
- **PDF comes from the browser's own print window.** Excel files are written by `lib/xlsx.ts`, without a library, and hold only what the person may see.
