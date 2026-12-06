# TA App — BaliConnect

Aplikasi tablet untuk sesi discovery Travel Advisor (Case 1, BC IT Enrichment Foundation Playbook).
Tablet → N8N (webhook) → Postgres (DB PBC). Dipasang di tablet sebagai web app (PWA).

- **Cara menjalankan:** [CARA-MENJALANKAN.md](CARA-MENJALANKAN.md)
- **Panduan mencoba di laptop dan VPS staging:** [PANDUAN-COBA.md](PANDUAN-COBA.md)
- **Backend (skema, API, N8N):** [backend/README.md](backend/README.md) · **Pasang di VPS:** [backend/DEPLOY.md](backend/DEPLOY.md)

Versi: prototipe-0.6 (6 Des 2026) — lihat [CATATAN-PERUBAHAN.md](CATATAN-PERUBAHAN.md). Uji: 146/146 uji C1 (SQL), 31/31 uji ujung-ke-ujung.

Repo ini privat. Jangan commit `.env`, password, atau kunci akses: semua itu disimpan di server/N8N, bukan di kode.
