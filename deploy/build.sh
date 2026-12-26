#!/bin/sh
# beat-snp serv1 deploy: git pull -> build -> test -> migrate -> restart.
# Lives at /srv/apps/beat-snp/build.sh on serv1 (reference copy in the repo).
# Layout: app/repo (git clone of curielmc/beat-snp), app/api-host (not in repo), build.env, app.env.
set -eu
cd "$(dirname "$0")"
BASE=$PWD
REPO=$BASE/app/repo
TS=$(date +%Y%m%d-%H%M%S)

echo "== pull"
git -C "$REPO" fetch -q origin
git -C "$REPO" merge --ff-only -q origin/master
git -C "$REPO" log --oneline -1

echo "== build + test (node:22 container, build.env)"
rm -rf "$REPO/dist.new"
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$REPO:/app" -w /app --env-file "$BASE/build.env" node:22 \
  sh -c "npm ci --no-audit --no-fund >/dev/null 2>&1 && npm run build -- --outDir dist.new --emptyOutDir >/dev/null && (npm test >/tmp/t.log 2>&1 || { tail -30 /tmp/t.log; exit 1; }) && grep -E '^# (tests|pass|fail)' /tmp/t.log"

echo "== migrations"
mkdir -p "$BASE/backups"
DB="docker exec beatsnp-db psql -U postgres -v ON_ERROR_STOP=1 -tA"
$DB -c "create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, name text, statements text[])" >/dev/null
PENDING=""
for f in $(ls "$REPO"/supabase/migrations/*.sql | sort); do
  v=$(basename "$f" | sed -E 's/^([0-9]+)_.*/\1/')
  if [ "$($DB -c "select 1 from supabase_migrations.schema_migrations where version='$v'")" != 1 ]; then PENDING="$PENDING $f"; fi
done
if [ -n "$PENDING" ]; then
  docker exec beatsnp-db pg_dump -U postgres -d postgres | gzip > "$BASE/backups/pre-$TS.sql.gz"
  ls -lh "$BASE/backups/pre-$TS.sql.gz"
  for f in $PENDING; do
    v=$(basename "$f" | sed -E 's/^([0-9]+)_.*/\1/'); n=$(basename "$f" .sql)
    echo "applying $n"
    docker exec -i beatsnp-db psql -U postgres -v ON_ERROR_STOP=1 -1 < "$f"
    $DB -c "insert into supabase_migrations.schema_migrations(version,name) values ('$v','$n')" >/dev/null
  done
  # PostgREST caches the schema; without this, new functions and views 404.
  $DB -c "notify pgrst, 'reload schema'" >/dev/null
else
  echo "no new migrations"
fi

echo "== swap dist + restart"
rm -rf "$REPO/dist.prev"
[ -d "$REPO/dist" ] && mv "$REPO/dist" "$REPO/dist.prev"
mv "$REPO/dist.new" "$REPO/dist"
docker restart beatsnp-app >/dev/null
sleep 3
curl -fsS -o /dev/null -w "site HTTP %{http_code}\n" http://127.0.0.1:3000/
echo "done $TS (rollback: mv app/repo/dist.prev app/repo/dist && docker restart beatsnp-app)"
