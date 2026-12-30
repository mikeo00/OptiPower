#!/bin/sh
# Saves the production database to ./backups and, when BACKUP_S3_BUCKET is set, to Amazon S3.
# Run it every night with cron:  0 2 * * * cd /srv/optipower && sh deploy/backup.sh >> backups/backup.log 2>&1
set -eu
cd "$(dirname "$0")/.."
env_file="${ENV_FILE:-.env.production}"
setting() { sed -n "s/^$1=//p" "$env_file" | tail -n 1 | tr -d "\"'\r"; }
bucket="$(setting BACKUP_S3_BUCKET)"

umask 077
mkdir -p backups
file="backups/optipower-$(date -u +%Y%m%d-%H%M%S).dump"
trap 'rm -f "$file.part"' EXIT
docker compose --env-file "$env_file" -f docker-compose.prod.yml exec -T db pg_dump -U optipower -d optipower -Fc > "$file.part"
# A dump that cannot be listed is not a backup.
docker compose --env-file "$env_file" -f docker-compose.prod.yml exec -T db pg_restore --list < "$file.part" > /dev/null
mv "$file.part" "$file"
echo "Saved $file"

if [ -n "$bucket" ]; then
  aws s3 cp "$file" "s3://$bucket/$(basename "$file")" --sse AES256 --only-show-errors
  echo "Copied to s3://$bucket"
else
  echo "BACKUP_S3_BUCKET is not set: this backup exists only on this server"
fi
find backups -name 'optipower-*.dump' -mtime +7 -delete
