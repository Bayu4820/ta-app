#!/bin/sh
# Bangun ulang database staging dari nol.
#   ./tools/reset_db.sh [dbname]          → akun staging dengan PIN awal ACAK (tampil sekali)
#   ./tools/reset_db.sh [dbname] --test   → MODE UJI: akun uji dengan PIN tetap (hanya untuk uji otomatis di laptop)
# PERINGATAN: database itu DIHAPUS lalu dibuat ulang. Jangan pakai nama database produksi.
set -e
DB=pbc_staging; TEST=0
for a in "$@"; do case "$a" in --test) TEST=1 ;; *) DB=$a ;; esac; done
PSQL="psql -X -v ON_ERROR_STOP=1 -q"   # koneksi dari env PGHOST/PGPORT/PGUSER
cd "$(dirname "$0")/.."
$PSQL -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
for f in sql/01_schema.sql sql/02_reference_data.sql sql/03_api.sql sql/04_views_roles.sql; do
  $PSQL -d $DB -f $f
done
if [ $TEST = 1 ]; then
  $PSQL -d $DB -f sql/05_staging_seed.sql > /dev/null
  $PSQL -d $DB -f tests/test_pins.sql
  echo "OK: $DB siap (MODE UJI: PIN uji tetap — jangan dibuka ke orang lain)"
else
  $PSQL -d $DB -f sql/05_staging_seed.sql
  echo "OK: $DB siap"
fi
