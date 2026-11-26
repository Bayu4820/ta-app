#!/bin/sh
# Backup harian DB PBC, retensi 30 hari (A4 §7, C1 TC-A8). Pasang di crontab VPS, mis.:
#   15 2 * * *  /opt/ta-app/tools/backup.sh >> /var/log/ta-app-backup.log 2>&1
# Backup hanya untuk pemulihan bencana — BUKAN untuk restore data yang dihapus atas permintaan client.
set -eu
DB=${DB:-pbc}
DIR=${BACKUP_DIR:-/var/backups/ta-app}
mkdir -p "$DIR"
FILE="$DIR/${DB}_$(date +%Y%m%d_%H%M).dump"
pg_dump -Fc "$DB" -f "$FILE"
echo "$(date -Iseconds) backup OK: $FILE ($(du -h "$FILE" | cut -f1))"
# hapus backup lebih tua dari 30 hari
find "$DIR" -name "${DB}_*.dump" -type f -mtime +30 -print -delete | sed "s/^/$(date -Iseconds) dihapus (retensi 30 hari): /"
