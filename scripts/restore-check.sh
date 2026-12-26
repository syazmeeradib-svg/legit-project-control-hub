#!/bin/sh
# Proves a backup works: restores it into a temporary LOCAL database, checks it, times it, then removes it.
# Usage: npm run db:restore-check -- backups/hub-....dump      Needs a local PostgreSQL, same version as Supabase or newer.
# The local role needs permission to create databases: alter role id_cos_owner createdb;
set -e
FILE=${1:?Give the backup file}; [ -f .env.local ] && . ./.env.local
case "$DATABASE_URL" in *@localhost[:/]*|*@127.0.0.1[:/]*) ;; *) echo "Refusing: DATABASE_URL must be a local database for this check."; exit 1;; esac
# A backup holds the rights of a database login, never the login itself, so the login must exist first.
if pg_restore --schema-only --file=- "$FILE" | grep -q hub_app && [ "$(psql "$DATABASE_URL" -Atqc "select count(*) from pg_roles where rolname = 'hub_app'")" = 0 ]; then
  echo "This backup needs the login hub_app. Run once as the local superuser: create role hub_app nologin; then try again."; exit 1; fi
DB="hub_restore_$$"; BASE=${DATABASE_URL%/*}; START=$(date +%s)
psql "$DATABASE_URL" -qc "create database $DB"; trap 'psql "$DATABASE_URL" -qc "drop database $DB"' EXIT
psql "$BASE/$DB" -qc "drop schema public"
pg_restore --no-owner --exit-on-error --dbname="$BASE/$DB" "$FILE"
psql "$BASE/$DB" -At -F ': ' <<SQL
select 'projects', count(*) from projects union all select 'work items', count(*) from project_tasks union all select 'milestones and stages', count(*) from project_milestones
union all select 'receipts', count(*) from payment_receipts union all select 'accounts', count(*) from app_private.credentials union all select 'history rows', count(*) from audit_log
union all select 'balances that differ from their receipts', count(*) from project_milestones m where kind = 'payment' and amount_received <> (select coalesce(sum(amount), 0) from payment_receipts r where r.milestone_id = m.id and voided_at is null);
SQL
echo "Restored and checked in $(($(date +%s) - START)) seconds."
