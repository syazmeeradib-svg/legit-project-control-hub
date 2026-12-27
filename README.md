# LEGIT INTERIOR Project Control Hub

Internal web app (installable PWA) for project status, programme, work items, client invoices and payments, project budgets, purchase approval, orders, deliveries and supplier bills.

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Development handover](DEVELOPMENT_HANDOVER.md): where things stand and what comes next

## Run on your computer
Needs Node 22.18+ and PostgreSQL 16+ with a `hub` database and the login roles `id_cos_owner` and `id_cos_app` (`grant id_cos_app to id_cos_owner`).

1. `npm install`
2. Copy `.env.example` to `.env.local`; point it at the local database with `DATABASE_SSL=disable`.
3. `npm run db:local` (wipes and rebuilds; refuses any database that is not local)
4. `npm run db:seed-demo`
5. `npm run user:create -- "Full Name" name@example.com admin` (prints a one-time password)
6. `npm run dev`, then open http://localhost:3000

`npm test` rebuilds the local database and runs every test. It needs port 3000 free and Playwright with Chromium installed.

## Connect the live database
1. Take a backup with `npm run db:backup` and prove it with `npm run db:restore-check -- <file>`. Do the same every week once real projects are in.
2. Set `DATABASE_URL` to the `id_cos_owner` connection and `DATABASE_SSL=require`.
3. `npm run db:migrate` applies pending migrations, each in one transaction.
4. Host on Cloudflare: [step by step](docs/DEPLOY-CLOUDFLARE.md). Any Node server with HTTPS also works: `npm run build`, `npm start`.

Do not run `db:seed-demo` on the live database unless you want the demo workspace there.
