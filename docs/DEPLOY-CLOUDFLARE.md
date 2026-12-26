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
