# Deploy to Cloudflare Workers

**Plan:** Workers Paid (minimum US$5 a month). The free plan allows 10 ms of CPU per request; checking a password takes about 25 ms.

```
Phone / PC ── HTTPS ── Cloudflare Worker (the app) ── Hyperdrive (holds the database password) ── TLS ── Supabase id-cos
```

## Once, by the account owner
1. Create a Cloudflare account, turn on two-factor sign-in, and choose Workers Paid.
2. Put this code in a **private** GitHub repository.
3. Give the database login `hub_web` a new random password in the Supabase SQL editor. This login is used by this app only, so changing it never affects another app.
4. In Cloudflare, create the Hyperdrive configuration `legit-hub-db`: user `hub_web`, database `postgres`, Supabase's direct connection. **Query caching must be off.** Otherwise a deactivated account could keep working for a while.
5. Put the Hyperdrive ID in `wrangler.jsonc`. The ID is not a password.
6. In Cloudflare, create a Worker from the GitHub repository, named `legit-project-control-hub`. Build command `npm run cf:build`, deploy command `npx opennextjs-cloudflare deploy`. Turn builds for other branches off: a preview would use the live database.

To stop the app at once: `alter role hub_web nologin;` in the SQL editor.

Never put the database password in GitHub, in chat or in `wrangler.jsonc`. It belongs only in Hyperdrive.

## Least-rights login
`db/roles.sql` creates a login for the web app, `hub_app`, with only the rights the app uses: it reads account names and roles, checks passwords, keeps sessions, and otherwise only acts as `id_cos_app`, where row-level security applies.

**Apply**, at a quiet time, after the migrations and a backup:
1. In the Supabase SQL editor, run `db/roles.sql`. It changes nothing for the running app. If it stops with a message about `id_cos_owner`, the editor's role may not act as the owner; nothing was changed.
2. Run `alter role hub_app login password '...';` with a new random password. Do not save that query.
3. In Cloudflare, change the Hyperdrive configuration `legit-hub-db` to user `hub_app` and the new password. Keep query caching off.
4. Sign in, open a project, add and complete a work item, and reset a test account's password.
5. After a few days without trouble: `alter role hub_web nologin;`

**Undo:** change the Hyperdrive user back to `hub_web` (run `alter role hub_web login;` first if step 5 was done). To remove the new login completely, after that: `drop policy sign_in on` each of `employees`, `departments`, `roles` and `role_permissions`; then, as `id_cos_owner`, revoke its rights with `revoke all on all tables in schema public, app_private from hub_app; revoke usage on schema public, app_private from hub_app;` and, as the role's creator, `drop role hub_app;`.

Migrations, backups and `user:create` still need the `id_cos_owner` connection. To stop the app at once after the change: `alter role hub_app nologin;`, then end its open connections with `select pg_terminate_backend(pid) from pg_stat_activity where usename = 'hub_app';`.

When code in `lib/auth.ts` or `lib/attempts.ts` needs another column, add it to `db/roles.sql` and run that file again before deploying.

## Sign-in limits
Five wrong tries pause an account for 15 minutes, counted in the database even when many arrive together. With an own domain, also add a Cloudflare rate-limiting rule for `POST /login`.

## Browser rules
`proxy.ts` sends a Content-Security-Policy with a new nonce for each page, so an injected inline script does not run. Inline styles stay allowed because the layouts use them. `/offline` is prebuilt and allows inline scripts; it shows no data. Every page must be rendered per request: a prebuilt page would lose its scripts. HTTPS responses also tell the browser to use HTTPS only for one year.

## Check before staff use it
- [ ] Sign in as admin, then change the password
- [ ] Create one project, add a work item, record a payment, reload: everything is still there
- [ ] Deactivate a test account: it loses access at once
- [ ] Install on one iPhone and one Android phone
- [ ] Open `/tv` on the office TV

## Own address
Add a custom domain to the Worker, for example `hub.` in front of the company domain. The domain's DNS must be managed in Cloudflare. Moving DNS can affect the company website and email, so copy every existing record first.

## Undo a bad release
Cloudflare > the Worker > Deployments > choose the previous version > Rollback. This does not undo database changes.

## Test on a computer
`npm run test:cf` runs all browser tests on Cloudflare's runtime with a local database.
