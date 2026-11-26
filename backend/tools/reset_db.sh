#!/bin/sh
# Bangun ulang database staging dari nol: ./tools/reset_db.sh [dbname]
set -e
DB=${1:-pbc_staging}
PSQL="psql -v ON_ERROR_STOP=1 -q"   # koneksi dari env PGHOST/PGPORT/PGUSER
cd "$(dirname "$0")/.."
$PSQL -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
for f in sql/01_schema.sql sql/02_reference_data.sql sql/03_api.sql sql/04_views_roles.sql sql/05_staging_seed.sql; do
  $PSQL -d $DB -f $f
done
echo "OK: $DB siap"
