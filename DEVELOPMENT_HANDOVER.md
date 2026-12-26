# Development handover

Work done on 26 and 27 December 2026, on branch `develop`. `main` is the released version and deploys by itself when pushed.
This file is public. Details of the live database and security notes are in `docs/internal/`, which stays out of Git.

## Status

| Area | State |
|---|---|
| Released (`main`) | Projects, programme, work items, client payments, reports, TV, accounts, PWA |
| Ready on `develop`, not released | Budgets, purchase orders, deliveries, margin, plus the fixes listed below |
| Needs before release | Migrations 0008 to 0011 on the live database, after a backup. The code on `develop` does not run without them |

## How it fits together
See [Architecture](docs/ARCHITECTURE.md). In short: the browser holds no project data, server actions check sign-in and input, and the database enforces permissions, money rules and history. A new module follows the same path: numbered migration, `lib/*-queries.ts`, `lib/*-actions.ts` on top of `lib/edit.ts`, screens, tests.

## Completed in this round

**Costs and procurement (new)**
- Project budget by trade: typed, or pasted from Excel. It can be locked, and later changes need a reason.
- Suppliers, purchase orders, subcontracts and things already bought, each charged to a budget line.
- Going over budget needs a reason, and management is notified without the amount.
- Part deliveries, rejected goods, undo, price adjustments, closing short, printed order.
- Expected margin per project and for the company, with CSV files.
- Designers and viewers see quantities and never prices. The database enforces this.

**Data integrity**
- Forms save only into the workspace (demo or live) they were opened in.
- A billed client change can no longer be cancelled by itself. "Reverse change" takes back the change and its payment stage together.
- Moving the target completion date is recorded with its cause.
- A verified milestone cannot hold open work. A project cannot be completed with open work or open orders, and a closed project takes no new work.
- Notifications close when their reason is gone, and "mark all read" stays inside one workspace.

**Accounts and platform**
- Sign-in tries are counted before the password check. Deactivating an account ends all its sessions. The last admin cannot be removed.
- Content-Security-Policy with a nonce, and HSTS.
- `db/roles.sql`: a database login with only the rights the app needs.

**Usability**
- Typed text is not lost by a stray tap. Every save shows a result, with Undo where that is safe.
- Add a work item from any page. Site, design, documents and handover pages can be worked in, with filters that survive a reload.
- Section bar on the project page, deadlines first on the dashboard, larger touch targets.

## Files
The change is about 75 files. The ones to read first:

| Path | Holds |
|---|---|
| `db/migrations/0008_costs.sql` to `0011_costs_join.sql` | Tables, money rules and permissions for costs, then integrity, accounts, and the rules that join them |
| `lib/cost-queries.ts`, `lib/cost-actions.ts`, `lib/edit.ts` | Reading and saving costs, and the shared save path |
| `components/costs-*.tsx`, `app/(app)/costs`, `app/(app)/procurement` | Cost screens |
| `components/ui/client.tsx`, `section-bar.tsx`, `quick-add.tsx`, `work-status.tsx` | Forms, messages, section bar and quick add |
| `proxy.ts`, `lib/attempts.ts` | Security headers and sign-in tries |
| `tests/` | Database and browser tests |

## Decisions

| Decision | Why |
|---|---|
| Budget by trade, not a full BOQ | 10 to 30 lines get filled in. A BOQ of hundreds would not, and margin only needs the trade totals |
| "Committed" means ordered, not billed or paid | Orders are the earliest honest cost figure. Supplier bills come next |
| Issued orders are frozen, corrected by adjustment lines | The history of what was agreed must survive |
| No approval limit on orders yet | The company has not set one. Going over budget asks for a reason instead |
| Margin excludes own staff and overheads | Those costs are not in the system, and the screens say so |

## Test results
Run on 27 December 2026 on the merged branch:

| Check | Result |
|---|---|
| Database rules | 54 of 54 |
| Main browser test, with phone, tablet and laptop layouts | 67 of 67 |
| Costs and purchasing browser test | 26 of 26 |
| The same 93 browser checks on Cloudflare's local runtime | 93 of 93 |
| Upgrade of a filled 0007 database to 0011 | Record counts and money totals unchanged |
| Backup taken before the upgrade, restored elsewhere | Same counts and totals |

An independent review of costs, made without the author's notes, found 11 defects. All are fixed. Among them: a reduction could make a commitment negative, a delivery could be recorded against another order, and an order could be issued at a total changed in another tab. The rules in the database have regression tests.

Names of 100 to 200 characters without a space do not widen any of 12 pages at phone, tablet and laptop size.

Not tested: a real iPhone, Safari, the office TV, and a dashboard with more than nine demo projects on the TV screen.

`npm test` runs everything against a local database. `npm run test:cf` repeats the browser part on Cloudflare's runtime.

## Outstanding
- Supplier bills, subcontractor claims and retention do not exist yet. "Committed" is the nearest figure.
- No approval limit on purchase orders.
- A reversed client change cannot be brought back. Add a new change request instead.
- Drawings and photos are links. There is no file storage.
- Open security and backup tasks are listed in `docs/internal/SECURITY-NOTES.md`, outside Git.
- Demo dates age. Reload the demo data shortly before a presentation.

No known defect is open from the review.

## Next, in order
1. Release: backup, migrations 0008 to 0011, demo cost data, then merge `develop` into `main` as one squashed commit.
2. Run three real projects through it for two weeks before building more.
3. Supplier bills, subcontractor claims and retention (roadmap 4.5). Settle the SST and retention rules with an accountant first.
4. Site photos and daily reports (roadmap 3). This needs file storage.
