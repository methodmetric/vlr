#!/bin/bash
# Refresh the STAGING database and photos from production's latest backup, with
# personal data masked. Runs on the staging server only, from its git checkout
# (after npm ci), as ubuntu with sudo:
#
#   STAGING_ADMIN_PASSWORD=... ops/staging/refresh-data.sh            # dry run
#   STAGING_ADMIN_PASSWORD=... ops/staging/refresh-data.sh --apply    # replace staging data
#   LOCAL_DUMP=/path/VLR-….archive.gz  uses a dump already on this machine instead of downloading
#
# The unmasked dump only ever lives in a throwaway mongod under a temp dir,
# which is deleted on exit. See ops/staging/README.md.
set -euo pipefail

APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true

APP_ENV=/etc/vlr/env                 # this server's own app env (staging values)
SYNC_ENV=/etc/vlr/staging-sync.env   # staging-sync key: read backups + live photos, write staging bucket
TEMP_PORT=27098

cd "$(dirname "$0")/../.."

for b in node mongod mongorestore mongodump mongosh; do
  command -v "$b" >/dev/null || { echo "missing: $b" >&2; exit 1; }
done
if ss -ltn | grep -q ":$TEMP_PORT "; then echo "port $TEMP_PORT already in use, aborting" >&2; exit 1; fi

# Read one KEY=value without sourcing the file (an unquoted & in MONGO_URL would break `source`).
# A missing key yields "" (not a pipefail exit), so the checks below can name it.
envval() { { sudo grep "^$2=" "$1" 2>/dev/null || true; } | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }

# 1. Only on a staging box: its own env must say email and the daily job are
#    off, and its bucket and database are not production's. Production fails this.
S3_BUCKET=$(envval "$APP_ENV" S3_BUCKET)
ENABLE_EMAIL=$(envval "$APP_ENV" ENABLE_EMAIL)
ENABLE_DAILY_JOB=$(envval "$APP_ENV" ENABLE_DAILY_JOB)
MONGO_URL=$(envval "$APP_ENV" MONGO_URL)
MONGO_URL=${MONGO_URL:-mongodb://127.0.0.1:27017/VLR}
export S3_BUCKET ENABLE_EMAIL ENABLE_DAILY_JOB MONGO_URL
node -e '
  var p = require("./lib/stagingScrub").stagingEnvProblems(process.env);
  if (p.length) { console.error("Not a staging server (" + process.argv[1] + "):\n  " + p.join("\n  ")); process.exit(1); }
' "$APP_ENV"
TARGET_DB=$(node -e 'console.log(new URL(process.argv[1]).pathname.replace(/^\//, "") || "VLR")' "$MONGO_URL")
# mongorestore takes a database in --uri as --db, which with --nsFrom/--nsTo
# silently restores nothing: give it the server only.
TARGET_SERVER=$(node -e 'var u = new URL(process.argv[1]); u.pathname = "/"; console.log(u.toString())' "$MONGO_URL")

[ -n "${STAGING_ADMIN_PASSWORD:-}" ] || { echo "Set STAGING_ADMIN_PASSWORD (the admin password staging will use)." >&2; exit 1; }
export STAGING_ADMIN_PASSWORD

AWS_ACCESS_KEY_ID=$(envval "$SYNC_ENV" AWS_ACCESS_KEY_ID)
AWS_SECRET_ACCESS_KEY=$(envval "$SYNC_ENV" AWS_SECRET_ACCESS_KEY)
AWS_REGION=$(envval "$SYNC_ENV" AWS_REGION)
for v in AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_REGION; do
  [ -n "${!v}" ] || { echo "$v missing from $SYNC_ENV" >&2; exit 1; }
done
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_REGION

# W holds the downloaded dump (ubuntu only); DBDIR the throwaway database (mongodb only).
W=$(mktemp -d /var/tmp/vlr-staging-refresh.XXXXXX)
DBDIR=$(sudo mktemp -d /var/tmp/vlr-staging-db.XXXXXX)
cleanup() {
  if sudo test -f "$DBDIR/mongod.pid"; then
    sudo kill "$(sudo cat "$DBDIR/mongod.pid")" 2>/dev/null && sleep 2
  fi
  rm -rf "$W"
  sudo rm -rf "$DBDIR"
  echo "cleaned up $W and $DBDIR (raw dump and throwaway database deleted)"
}
trap cleanup EXIT
chmod 700 "$W"
sudo chown mongodb:mongodb "$DBDIR"
sudo chmod 700 "$DBDIR"

if [ -n "${LOCAL_DUMP:-}" ]; then
  # A dump already on this machine (e.g. fetched earlier). Copied, so the original is left alone.
  echo "== using $LOCAL_DUMP"
  cp "$LOCAL_DUMP" "$W/dump.archive.gz"
else
  echo "== downloading the latest production dump"
  node ops/staging/fetch-latest-dump.js "$W/dump.archive.gz"
fi
gzip -t "$W/dump.archive.gz"

echo "== restoring into a throwaway mongod on 127.0.0.1:$TEMP_PORT"
# It holds unmasked personal data, so it requires a login: a random password,
# created through the localhost exception right after start-up. The password
# travels in environment variables and a mode-600 file, never in arguments
# (which other local users can read in ps).
TEMP_PW=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
export TEMP_PW
sudo runuser -u mongodb -- mongod --dbpath "$DBDIR" --port "$TEMP_PORT" --bind_ip 127.0.0.1 --auth \
  --wiredTigerCacheSizeGB 0.25 --fork --logpath "$DBDIR/mongod.log" --pidfilepath "$DBDIR/mongod.pid" >/dev/null
mongosh --quiet --port "$TEMP_PORT" admin \
  --eval 'db.createUser({ user: "refresh", pwd: process.env.TEMP_PW, roles: ["root"] })' >/dev/null
TEMP_SERVER="mongodb://refresh:$TEMP_PW@127.0.0.1:$TEMP_PORT/?authSource=admin"
export TEMP_SERVER
( umask 077; printf 'uri: "%s"\n' "$TEMP_SERVER" > "$W/temp-tools.yaml" )
mongorestore --config="$W/temp-tools.yaml" --archive="$W/dump.archive.gz" --gzip --quiet
rm -f "$W/dump.archive.gz"

SOURCE_DB=$(mongosh --nodb --quiet --eval '
  const c = new Mongo(process.env.TEMP_SERVER).getDB("admin");
  const dbs = c.adminCommand({ listDatabases: 1 }).databases.map(d => d.name)
    .filter(n => !["admin", "local", "config"].includes(n));
  if (dbs.length !== 1) { print("ERROR: expected one database in the dump, found: " + dbs.join(", ")); quit(1); }
  print(dbs[0]);' | tail -n 1)
[[ "$SOURCE_DB" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "ERROR: unexpected database name in the dump: $SOURCE_DB" >&2; exit 1; }
TEMP_URI="mongodb://refresh:$TEMP_PW@127.0.0.1:$TEMP_PORT/$SOURCE_DB?authSource=admin"
export TEMP_URI
export SOURCE_DB
mongosh --nodb --quiet --eval '
  new Mongo(process.env.TEMP_SERVER).getDB(process.env.SOURCE_DB)
    .getCollection("_staging_scrub_marker").insertOne({ at: new Date() })' >/dev/null

echo "== masking ($SOURCE_DB)"
node ops/staging/scrub.js

if [ "$APPLY" != true ]; then
  echo "== photos (dry run, from the masked copy)"
  DB_URI="$TEMP_URI" node ops/staging/copy-photos.js "$S3_BUCKET"
  echo
  echo "DRY RUN: masking passed. Nothing was written to $TARGET_DB or s3://$S3_BUCKET."
  echo "Re-run with --apply to replace the staging data."
  exit 0
fi

echo "== replacing staging database $TARGET_DB"
mongodump --config="$W/temp-tools.yaml" --db "$SOURCE_DB" --archive --quiet \
  | mongorestore --uri "$TARGET_SERVER" --archive --drop --quiet \
      --nsFrom "$SOURCE_DB.*" --nsTo "$TARGET_DB.*"
# Check the copy landed: the same document counts in the target as in the masked copy.
TARGET_URL="$MONGO_URL" node ops/staging/compare-counts.js
MONGO_URL="$MONGO_URL" node Scripts/seed_showrooms.js

echo "== copying photos to s3://$S3_BUCKET"
DB_URI="$MONGO_URL" node ops/staging/copy-photos.js "$S3_BUCKET" --apply

echo
echo "DONE: staging data refreshed from production with personal data masked."
echo "Admins log in to staging with their usual email and the STAGING_ADMIN_PASSWORD."
