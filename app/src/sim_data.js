'use strict';
/* sim_data.js — HANYA untuk build simulasi (prototipe dist/index.html & review dist-vercel/index.html).
   Berisi akun uji dengan PIN dan teks bantuan "Tentang prototipe".
   Build tablet (dist/ta-app.html) memakai sim_data_prod.js: tanpa akun, tanpa PIN (Dokumen 1, perbaikan 1). */

// Akun uji (C1 Section 3): dua TA, Owner, Eksekutor, Reviewer. Data fiktif.
const USERS_SEED = [
  { id: 'ta1', name: 'Made Wirawan (TA-1)', role: 'TA', pin: '1111' },
  { id: 'ta2', name: 'Komang Sari (TA-2)', role: 'TA', pin: '2222' },
  { id: 'owner', name: 'Owner', role: 'OWNER', pin: '9999' },
  { id: 'bayu', name: 'Bayu (Eksekutor)', role: 'EKSEKUTOR', pin: '5555' },
  { id: 'reviewer', name: 'Owner (Reviewer)', role: 'REVIEWER', pin: '7777' },
];

const ABOUT_HTML = `
<div class="prose">
<p><b>Untuk apa.</b> Prototipe kerja TA App yang dibangun langsung dari B1 v0.8, B1A v0.4, B1B v0.3, B1C v0.3, A1/A2/A4, dan keputusan Konsep C1 §5. Bisa dipakai sebagai <b>referensi perilaku</b> untuk Bayu dan untuk latihan uji C1 oleh Owner (Reviewer). Ini <b>bukan</b> app produksi.</p>
<p><b>Yang nyata:</b> form 4 flow + Common Header + Field Universal persis sesuai jumlah B1 §9.2; library B1A/B1B/B1C lengkap; validasi Wajib; auto-save ke IndexedDB tablet; outbox + sync dengan retry, idempotency key, dan verifikasi pasca-sukses; state Draft → Final Candidate → Signed → Superseded; tanda tangan layar sentuh (pointer events: jari & stylus) dengan hash SHA-256; audit log append-only dengan rantai hash; permission A1 §3 ditegakkan di server, bukan hanya di UI; operasi privasi A4; metrik A2 §5.1.</p>
<p><b>Yang disimulasikan:</b> N8N webhook dan Postgres DB PBC berjalan di browser (IndexedDB terpisah). ${DEPLOY.review ? 'WiFi' : 'Dua tablet (A/B), WiFi'}, mode kegagalan N8N, jam, dan tablet hilang diatur dari panel gelap. Backup harian dicatat, bukan pg_dump sungguhan. HTTPS (TC-X2) dan cetak/kirim sungguhan baru bisa diuji di deployment.</p>
<h4>Keputusan yang saya ambil (perlu dicek Owner/Bayu)</h4>
<ul>
<li><b>Login kedua menonaktifkan sesi pertama</b> (C1 §5 no. 6). Alasan: TA yang ganti/kehilangan tablet tetap bisa langsung bekerja. Tablet lama terkunci, draft lokalnya tetap tersimpan.</li>
<li><b>Tidak ada last-write-wins:</b> bila tablet yang baru kembali membawa isian untuk versi yang sudah diubah di tablet lain, isian itu disimpan sebagai <b>versi Draft terpisah</b> bertanda konflik; tidak ada yang tertimpa.</li>
<li><b>Draft juga disimpan di server</b> (Titik Tanya Owner #3), supaya draft yang sudah sync muncul di tablet baru (TC-X4).</li>
<li><b>Final Candidate dikunci</b> (read-only). Perubahan setelah FC = versi baru (Draft).</li>
<li><b>Superseded terjadi saat versi baru ditandatangani</b>, bukan saat revisi dimulai. Sebelum itu, versi Signed lama tetap berlaku.</li>
<li><b>Deal Owner dipilih saat "Sesi baru"</b>; setelah itu hanya Owner/Eksekutor.</li>
<li><b>Flow terkunci</b> begitu ada isian lain selain Payee/Flow yang tersimpan.</li>
<li><b>Persetujuan klik</b> menggantikan tanda tangan (Review Owner 26 Nov 2026): client mencentang semua pernyataan <code>${CONSENT.version}</code> lalu OK. Tersimpan: waktu, versi teks, ID sesi, TA yang bertugas. Tidak ada nama/gambar client. Di staging/produksi teks diambil dari database dan bisa diganti tanpa ubah kode.</li>
<li><b>Revisi per final</b> = nomor versi Signed pertama − 1. <b>Resume berhasil</b> = sesi aktif ≥2 hari tanpa konflik versi. Sesi yang dibatalkan TA tidak masuk penyebut metrik.</li>
<li>Field "Who's coming" dianggap terisi bila jumlah orang terisi; teks komposisi opsional.</li>
</ul>
<h4>Nilai dropdown sementara (Titik Wajib Tanya Owner #4)</h4>
<p>B1 tidak menetapkan nilai untuk daftar berikut; saya isi nilai sementara di <code>config.js</code>:</p>
<ul>${PLACEHOLDER_LISTS.map(([l, k]) => `<li><b>${l}:</b> ${OPT[k].join(' · ')}</li>`).join('')}</ul>
<h4>Cara menguji dengan C1 (ringkas)</h4>
<ul>
<li><b>TC-F1–F14:</b> login TA-1 (PIN 1111) → Sesi baru → isi tiap flow. Hitungan Wajib/Pelengkap ada di setiap layar. Helper text privasi muncul saat field difokuskan.</li>
<li><b>TC-S1–S4:</b> isi field → "Tutup &amp; buka app"; matikan WiFi, isi, nyalakan lagi; "+1 hari" untuk resume.</li>
<li><b>TC-V1–V5:</b> tab "Versi &amp; Persetujuan": simpan versi baru, tandai FC, revisi, persetujuan client (centang semua pernyataan → OK). Log di konsol Owner/Reviewer → Audit log.</li>
<li><b>TC-P*:</b> tombol "Uji TA" (saat sesi terbuka) dan tab "Uji aturan" di konsol.</li>
<li><b>TC-G5a/b/c:</b> pilih mode N8N lalu minta persetujuan client di satu sesi; cek tab DB staging → <code>discovery_final</code> dan <code>processed</code>.</li>
${DEPLOY.review ? '' : '<li><b>TC-X3:</b> login TA-1 di Tablet A, lalu di Tablet B → Tablet A terkunci.</li>'}
<li><b>Kelola akun:</b> login Owner (9999) → tab <i>Kelola akun</i> → <i>+ Tambah TA</i> atau <i>Impor CSV</i> → catat PIN awal → logout → login dengan akun baru → wajib membuat PIN pribadi. Coba PIN salah 5× → terkunci; Owner → <i>Buka kunci / reset PIN</i>.</li>
<li><b>TC-A*:</b> login Owner (9999) / Eksekutor (5555) → Sesi → Catat permintaan privasi → approve → eksekusi. Reviewer (7777) melihat semuanya tanpa tombol aksi.</li>
</ul>
<h4>Belum ada / langkah berikut untuk build produksi</h4>
<ul>
<li>Schema Postgres (B2) dan workflow N8N (B5) sungguhan; model data di tab DB staging bisa jadi titik awal.</li>
<li>Enkripsi data lokal di tablet (B7) dan hosting HTTPS.</li>
<li>PDF ringkasan yang dikirim otomatis via email/WA.</li>
</ul>
</div>`;
