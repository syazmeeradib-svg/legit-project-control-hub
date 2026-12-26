# Development handover

Updated 27 December 2026. `main` is the released version and deploys by itself when pushed. `develop` holds the next release.
This file is public. Details of the live database and security notes are in `docs/internal/`, which stays out of Git.

## Status
Everything below is released on `main` as of 27 December 2026. Migrations 0008 to 0012 are on the live database. After the release the live structure was compared with the tested copy: identical, with earlier records unchanged. Waves 3 to 6 of the [product plan](docs/PRODUCT-PLAN.md) are not built.

**Wave 2, purchase approval, is on `develop` and not released.** It needs migration 0013 on the live database before `main` is pushed.

## Wave 2: purchase approval (not released)
- Request, quotations side by side, recommendation, Finance review, Boss approval, purchase order, returns. The rules are in [Architecture](docs/ARCHITECTURE.md).
- Three roles: Procurement, Project coordinator, Finance. Settings has a page for who approves, the days the Boss is away and the small-purchase limit.
- Ordering without a request is gone. Orders made before stay as they are. A draft order from the old version can only be deleted.
- An administrator can try each step in the demo set as the person who does it, from the demo bar.
- `db/demo-approval.sql` adds fictional requests at each step and removes the one old demo draft order.

**To release**: back up, apply 0013, load `db/demo-approval.sql` if the demo set is there, push `main`.
**To go back**: deploy the previous version and leave the database as it is. It was run on the 0013 database: its pages open and read correctly, but it cannot issue an order there.

| Check on 27 December 2026 | Result |
|---|---|
| Database rules | 77 of 77 |
| Browser: main, costs, approval, design | 67, 26, 21 and 17, all passed |
| The same browser checks on Cloudflare's local runtime | All passed |
| Upgrade of a filled 0012 database | Only roles, permissions and history rows changed. Structure identical to a new install |

## Wave 1: command centre
- Dashboard with one row per project: sales, design, procurement, site, overall, client payment, next milestone and health with its reason.
- Design Management: designer load, five stages and a sign-off with dates, views by stage, workload and timeline, and a page per project.
- Settings: my profile with a picture, team editing, account history, company profile. Company name, system name and project ID prefix are data.
- New theme. The side-scrolling project view moved from the dashboard to Projects.

**To go back**: deploy the previous version and leave the database as it is. 0012 adds only; the previous version was run against it and passed its own browser tests.

## How it fits together
See [Architecture](docs/ARCHITECTURE.md). In short: the browser holds no project data, server actions check sign-in and input, and the database enforces permissions, money rules and history. A new module follows the same path: numbered migration, `lib/*-queries.ts`, `lib/*-actions.ts` on top of `lib/edit.ts`, screens, tests.

## Completed in the release before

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
- Section bar on the project page, larger touch targets.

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
| Every purchase goes to the Boss | The small-purchase limit is RM0 until the Boss sets one |
| Margin excludes own staff and overheads | Those costs are not in the system, and the screens say so |

## Test results
Run on 27 December 2026 before the release:

| Check | Result |
|---|---|
| Database rules | 62 of 62 |
| Browser: main, costs, and command centre with design | 67, 26 and 17, all passed |
| The same browser checks on Cloudflare's local runtime | All passed |
| Upgrade of two filled 0011 databases (73 and 10 projects) to 0012 | Progress, dates, money and history count unchanged |
| The released version of the app on the upgraded database | 67 of 67 |

Not tested: a real iPhone, Safari and the office TV.

`npm test` runs everything against a local database. `npm run test:cf` repeats the browser part on Cloudflare's runtime.

## Outstanding
- Supplier bills, subcontractor claims and retention do not exist yet. "Committed" is the nearest figure.
- Quotations are typed in. The supplier's PDF can be attached once file storage exists.
- A reversed client change cannot be brought back. Add a new change request instead.
- Drawings and photos are links. There is no file storage.
- Open security and backup tasks are listed in `docs/internal/SECURITY-NOTES.md`, outside Git.
- Demo dates age. Reload the demo data shortly before a presentation.

No known defect is open from the review.

## Next, in order
1. Release wave 2, then name the real Finance, Boss, coordinator and purchasing people in Settings, Team.
2. Wave 3 starts with file storage, because photos, drawings and quotations all need it.
