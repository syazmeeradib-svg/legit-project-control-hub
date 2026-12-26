#!/bin/sh
# One full copy of the database, kept OUTSIDE Supabase. Usage: npm run db:backup -- [folder]
# Needs the id_cos_owner connection, not the web login. Logins and their passwords are not in the file: db/roles.sql recreates them.
# The file holds client details, payments and password hashes. Keep it in a private, encrypted place, never in Git or a shared Drive folder.
set -e; umask 077
[ -f .env.local ] && . ./.env.local; : "${DATABASE_URL:?DATABASE_URL is not set}"
DIR=${1:-backups}; mkdir -p "$DIR"; FILE="$DIR/hub-$(TZ=Asia/Kuala_Lumpur date +%Y-%m-%d-%H%M).dump"
[ "$DATABASE_SSL" = disable ] || export PGSSLMODE=require
pg_dump --format=custom --schema=public --schema=app --schema=app_private --file="$FILE.part" "$DATABASE_URL"
mv "$FILE.part" "$FILE"; echo "Saved $FILE ($(du -h "$FILE" | cut -f1)). Now prove it: npm run db:restore-check -- $FILE"
