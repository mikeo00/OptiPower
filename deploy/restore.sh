#!/bin/sh
# Replaces the production database with a backup:  sh deploy/restore.sh backups/<file>.dump --yes
set -eu
[ -f "${1:-}" ] || { echo "Usage: sh deploy/restore.sh <file.dump> --yes" >&2; exit 1; }
[ "${2:-}" = "--yes" ] || { echo "This replaces all current data. Add --yes to continue." >&2; exit 1; }
file="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/.."
run() { docker compose --env-file "${ENV_FILE:-.env.production}" -f docker-compose.prod.yml "$@"; }

run exec -T db pg_restore --list < "$file" > /dev/null
touch "$file" # or the backup step below could delete it as an old copy
sh deploy/backup.sh
run stop api
# One transaction: if anything fails, the current data stays as it is.
run exec -T db pg_restore -U optipower -d optipower --clean --if-exists --no-owner --single-transaction --exit-on-error < "$file" || { run start api; echo "Restore failed. Nothing was changed." >&2; exit 1; }
run start api
echo "Restored $file"
