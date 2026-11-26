/* =====================================================================
   config.js — konfigurasi TA App (prototipe)
   Sumber kebenaran isi form: B1 v0.8 + B1A v0.4 / B1B v0.3 / B1C v0.3.
   Nilai bertanda PLACEHOLDER belum ditetapkan di B1 → Titik Wajib Tanya
   Owner no. 4 (C2 Section 6). Ganti di sini setelah Owner memutuskan.
   ===================================================================== */
'use strict';

const APP_VERSION = 'prototipe-0.5 (26 Nov 2026)';

// Konfigurasi build. Build staging/produksi menyuntikkan TA_DEPLOY (lihat build.py):
//   production: true  → tanpa panel simulasi, selalu memakai API sungguhan, ID perangkat unik
//   endpoint          → URL webhook N8N (disarankan satu domain dengan app, mis. '/webhook/ta-app')
// review: true → build untuk review publik (mis. Vercel): selalu simulasi, tanpa pilihan server API.
const DEPLOY = Object.assign({ production: false, review: false, endpoint: '', offlineShell: false }, typeof TA_DEPLOY !== 'undefined' ? TA_DEPLOY : {});

// Akun uji (C1 Section 3): dua TA, Owner, Eksekutor, Reviewer. Data fiktif.
const USERS_SEED = [
  { id: 'ta1', name: 'Made Wirawan (TA-1)', role: 'TA', pin: '1111' },
  { id: 'ta2', name: 'Komang Sari (TA-2)', role: 'TA', pin: '2222' },
  { id: 'owner', name: 'Owner', role: 'OWNER', pin: '9999' },
  { id: 'bayu', name: 'Bayu (Eksekutor)', role: 'EKSEKUTOR', pin: '5555' },
  { id: 'reviewer', name: 'Owner (Reviewer)', role: 'REVIEWER', pin: '7777' },
];
const ROLE_LABEL = { TA: 'Travel Advisor', OWNER: 'Owner', EKSEKUTOR: 'Eksekutor', REVIEWER: 'Reviewer' };

const STATE = { DRAFT: 'Draft', FC: 'Final Candidate', SIGNED: 'Signed', SUPERSEDED: 'Superseded' };

// Teks persetujuan klik client — Consent v1.0 (Owner, 26 Nov 2026).
// Di staging/produksi teks diambil dari database (ta.consent_texts) dan bisa diganti TANPA mengubah kode.
// Nilai di bawah hanya dipakai server simulasi (prototipe/review).
const CONSENT = {
  version: 'CONSENT-v1.0',
  title: 'Persetujuan client',
  statements: [
    'Saya sudah membaca ringkasan hasil diskusi ini, dan isinya sesuai dengan yang saya sampaikan.',
    'Saya setuju BaliConnect menggunakan ringkasan ini, beserta nama, jabatan, dan kontak saya, untuk merancang journey dan menyusun proposal.',
    'Saya mengerti bahwa ini bukan dan tidak dapat diartikan sebagai kontrak dan/atau konfirmasi pembelian.',
  ],
  footnote: 'Data disimpan 2 tahun sejak kontak terakhir dan bisa dihapus atas permintaan Client',
};

// ---------- Nilai dropdown ----------
const OPT = {
  country: ['Indonesia', 'Singapura', 'Malaysia', 'Australia', 'Tiongkok', 'Jepang', 'Korea Selatan', 'India',
            'Amerika Serikat', 'Inggris', 'Belanda', 'Jerman', 'Prancis'],               // PLACEHOLDER (+ Lainnya)
  language: ['Bahasa Indonesia', 'English', 'Mandarin', 'Lainnya'],                       // PLACEHOLDER
  payee: ['B2B', 'B2C'],
  flow: [
    { v: '1', t: 'Flow 1 — Community Organic (B2B)' },
    { v: '2', t: 'Flow 2 — Paid Program Leaders (B2B)' },
    { v: '3', t: 'Flow 3 — Corporate Journeys (B2B)' },
    { v: '4', t: 'Flow 4 — Direct Consumer (B2C)' },
  ],
  u1: ['40%', '50%', '60%', '70%', '80%'],
  durasi: ['1 hari', '2 hari 1 malam', '3 hari 2 malam', '4 hari 3 malam', '5 hari atau lebih', 'Belum diputuskan'], // PLACEHOLDER
  budget: ['< Rp 3 juta / pax', 'Rp 3–5 juta / pax', 'Rp 5–10 juta / pax', 'Rp 10–20 juta / pax', '> Rp 20 juta / pax', 'Belum ada signal'], // PLACEHOLDER
  kategoriKomunitas: ['Rohani', 'Business & Corporate', 'ASN, Instansi & Koperasi'],
  pengikat: ['Agama', 'Bisnis', 'Profesi', 'Geografis'],
  moda: ['Bus', 'Pesawat', 'Hiace', 'Belum diputuskan'],
  peranBC: ['Delivery only', 'Co-design', 'Lainnya'],
  orgType: ['Corporate', 'Family Business', 'BUMN', 'BUMD', 'Instansi', 'Asosiasi', 'Scale-up', 'Sales Org', 'Distributor'],
  industry: ['Perbankan & Keuangan', 'Asuransi', 'FMCG', 'Manufaktur', 'Energi & Pertambangan', 'Telekomunikasi & Teknologi',
             'Kesehatan & Farmasi', 'Properti & Konstruksi', 'Pendidikan', 'Pemerintahan', 'Ritel & Distribusi', 'Otomotif', 'Lainnya'], // PLACEHOLDER
  buyer: ['CEO', 'HR Director', 'L&D', 'Office of CEO', 'Business Owner', 'EA', 'Business Unit Head', 'Lainnya'],
  pillar: ['Incentive & Recognition', 'Company Gathering', 'Team & Culture', 'Leadership Development', 'Strategic Retreat'],
  komposisi: ['Fun', 'Reflection', 'Discussion', 'Networking'],
  sigModules: ['Impact', 'Wellness', 'Celebration'],
  returnFirst: ['Pertama kali ke Bali', 'Pernah 1–2 kali', 'Pernah 3 kali atau lebih'],   // PLACEHOLDER (pembagian kali)
  groupComp: ['Couple', 'Family', 'Friends'],
  occasion: ['Honeymoon', 'Anniversary', 'Birthday', 'Lainnya'],
  month: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember', 'Belum tahu'],
  duration4: ['7 hari', '10 hari', 'Lainnya'],
  budget4: ['< Rp 10 juta / orang', 'Rp 10–25 juta / orang', 'Rp 25–50 juta / orang', '> Rp 50 juta / orang', 'Belum ada signal'], // PLACEHOLDER
};

const PLACEHOLDER_LISTS = [
  ['Country of Origin (Header #6, #7)', 'country'],
  ['Language (Header #11)', 'language'],
  ['Durasi (Flow 1 #7, Flow 2 #7, Flow 3 #9)', 'durasi'],
  ['Rentang budget (Flow 1 #8, Flow 2 #8, Flow 3 #10)', 'budget'],
  ['Industry (Flow 3 #2)', 'industry'],
  ['Return vs first time — pembagian jumlah kunjungan (Flow 4 #2)', 'returnFirst'],
  ['Budget signal (Flow 4 #11)', 'budget4'],
];

// Preset Fun : Reflection per Program Pillar (B1 §7.1) — nilai = % Fun
const PILLAR_PRESET = {
  'Incentive & Recognition': 85, 'Company Gathering': 70, 'Team & Culture': 60,
  'Leadership Development': 30, 'Strategic Retreat': 10,
};

const ROUTING_HELP = 'Aturan Routing (B1 §7.2): pilih Flow 3 bila yang membayar organisasi dan acaranya punya tujuan organisasi ' +
  '(annual gathering, incentive trip, rapat tahunan asosiasi). Pilih Flow 1 bila yang membayar komunitas dengan pengikat sosial ' +
  'dan tujuannya kebersamaan (wisata anggota asosiasi, reuni, arisan). Flow tidak bisa diubah setelah isian pertama tersimpan.';

const PRIV_HELP = 'Isi peran/latar belakang, hindari nama lengkap atau kontak pribadi.';

/* ---------- Definisi field ----------
   req: 'W' Wajib, 'P' Pelengkap, 'A' Auto (dihitung sebagai Wajib, B1 §9.1)
   cls: klasifikasi A4                                                     */
const F = {};
function def(k, o) { F[k] = Object.assign({ k }, o); }

// Common Header (B1 §3) — 12 field, 11 Wajib (2 auto), 1 Pelengkap
def('h_session', { n: 1, label: 'Session ID', type: 'auto', req: 'A', cls: 'Internal' });
def('h_datetime', { n: 2, label: 'Date & Time', type: 'auto', req: 'A', cls: 'Internal' });
def('h_ta', { n: 3, label: 'TA', type: 'ta', req: 'W', cls: 'Internal', help: 'TA yang login' });
def('h_dealowner', { n: 4, label: 'Deal Owner', type: 'dealowner', req: 'W', cls: 'Internal', help: 'Nomenklatur HubSpot. Dipilih saat sesi dibuat; setelah itu hanya Owner/Eksekutor yang bisa mengubah (tercatat di log).' });
def('h_dealname', { n: 5, label: 'Deal Name', type: 'text', req: 'W', cls: 'Data Perusahaan', help: 'Format HubSpot: [Nama Kontak] + teks bebas (maks 4 suku kata). Contoh: "Greg Aussie Biz 1"' });
def('h_ta_coo', { n: 6, label: 'TA Country of Origin', type: 'country', req: 'W', cls: 'Internal' });
def('h_cust_coo', { n: 7, label: 'Customer Country of Origin', type: 'country', req: 'W', cls: 'Data Perusahaan' });
def('h_city', { n: 8, label: 'Customer City', type: 'text', req: 'W', cls: 'Data Perusahaan' });
def('h_payee', { n: 9, label: 'Payee Type', type: 'seg', opts: OPT.payee, req: 'W', cls: 'Data Perusahaan', help: 'Menentukan flow yang direkomendasikan' });
def('h_flow', { n: 10, label: 'Flow', type: 'flow', req: 'W', cls: 'Internal' });
def('h_lang', { n: 11, label: 'Language', type: 'select', opts: OPT.language, req: 'W', cls: 'Data Perusahaan', help: 'Bahasa percakapan' });
def('h_notes', { n: 12, label: 'Notes', type: 'textarea', req: 'P', cls: 'Case-by-case', help: 'Catatan umum. Hindari nama/kontak pribadi client (cukup di Deal Name).', privacy: true });

// Field Universal (B1 §4)
def('u1', { n: 'U-1', label: 'Curated %', type: 'u1', opts: OPT.u1, req: 'W', cls: 'Data Perusahaan', tip: '% Waktu tied to Curated Journey Program', help: 'Reflection termasuk di dalam Curated.' });
def('u2', { n: 'U-2', label: '% Personal / Leisure', type: 'u2', req: 'A', cls: 'Data Perusahaan', help: 'Otomatis: 100% − Curated %' });

// Flow 1 — Community Organic (B1 §5) — 13: 10 W + 3 P
def('f1_kategori', { n: 1, label: 'Kategori komunitas', type: 'select', opts: OPT.kategoriKomunitas, req: 'W', cls: 'Data Perusahaan' });
def('f1_event', { n: 2, label: 'Jenis acara', type: 'lib', lib: 'events', req: 'W', cls: 'Data Perusahaan', help: 'Dari B1C — Program/Event Library (E-01–E-12)' });
def('f1_profil', { n: 3, label: 'Profil komunitas', type: 'text', req: 'W', cls: 'Data Perusahaan', help: 'Deskripsi singkat' });
def('f1_pengikat', { n: 4, label: 'Pengikat komunitas', type: 'multi', opts: OPT.pengikat, req: 'W', cls: 'Data Perusahaan' });
def('f1_dm', { n: 5, label: 'Decision maker profile', type: 'text', req: 'P', cls: 'Case-by-case', help: 'Siapa yang memutuskan (peran/jabatan).', privacy: true });
def('f1_jumlah', { n: 6, label: 'Jumlah peserta', type: 'number', req: 'W', cls: 'Data Perusahaan', help: 'Estimasi' });
def('f1_durasi', { n: 7, label: 'Durasi', type: 'select', opts: OPT.durasi, req: 'W', cls: 'Data Perusahaan', help: 'Preferensi hari' });
def('f1_budget', { n: 8, label: 'Rentang budget', type: 'select', opts: OPT.budget, req: 'W', cls: 'Data Perusahaan', help: 'Signal' });
def('f1_moda', { n: 9, label: 'Moda transportasi preferensi', type: 'select', opts: OPT.moda, req: 'P', cls: 'Data Perusahaan' });
def('f1_khusus', { n: 12, label: 'Kebutuhan khusus', type: 'textarea', req: 'P', cls: 'Case-by-case', help: 'Hindari detail medis per nama.', privacy: true });
def('f1_sinopsis', { n: 13, label: 'Sinopsis discovery', type: 'textarea', req: 'W', cls: 'Case-by-case', help: 'Ringkasan TA' });

// Flow 2 — Paid Program Leaders (B1 §6) — 11 W
def('f2_program', { n: 1, label: 'Jenis program', type: 'lib', lib: 'programs', req: 'W', cls: 'Data Perusahaan', help: 'Dari B1C — Program/Event Library (P-01–P-10)' });
def('f2_leader', { n: 2, label: 'Profil program leader', type: 'textarea', req: 'W', cls: 'Case-by-case', help: 'Siapa, latar belakang, audiens.', privacy: true, privText: 'Isi peran/latar belakang leader, hindari nama lengkap.' });
def('f2_deskripsi', { n: 3, label: 'Deskripsi program', type: 'textarea', req: 'W', cls: 'Data Perusahaan', help: 'Apa yang sudah ada' });
def('f2_peserta', { n: 4, label: 'Peserta yang biasanya dibawa', type: 'text', req: 'W', cls: 'Data Perusahaan', help: 'Profil & estimasi jumlah' });
def('f2_peran', { n: 5, label: 'Peran BC', type: 'select', opts: OPT.peranBC, req: 'W', cls: 'Data Perusahaan' });
def('f2_jumlah', { n: 6, label: 'Jumlah peserta', type: 'number', req: 'W', cls: 'Data Perusahaan', help: 'Estimasi' });
def('f2_durasi', { n: 7, label: 'Durasi', type: 'select', opts: OPT.durasi, req: 'W', cls: 'Data Perusahaan', help: 'Preferensi hari' });
def('f2_budget', { n: 8, label: 'Rentang budget', type: 'select', opts: OPT.budget, req: 'W', cls: 'Data Perusahaan', help: 'Signal' });
def('f2_sinopsis', { n: 11, label: 'Sinopsis discovery', type: 'textarea', req: 'W', cls: 'Case-by-case', help: 'Ringkasan TA' });

// Flow 3 — Corporate Journeys (B1 §7) — 17: 13 W + 4 P
def('f3_orgtype', { n: 1, label: 'Organization Type', type: 'select', opts: OPT.orgType, req: 'W', cls: 'Data Perusahaan' });
def('f3_industry', { n: 2, label: 'Industry', type: 'select', opts: OPT.industry, req: 'W', cls: 'Data Perusahaan', help: 'Sektor industri' });
def('f3_buyer', { n: 3, label: 'Buyer Profile', type: 'select', opts: OPT.buyer, req: 'W', cls: 'Data Perusahaan (peran, bukan nama)' });
def('f3_pillar', { n: 4, label: 'Program Pillar', type: 'pillar', opts: OPT.pillar, req: 'W', cls: 'Data Perusahaan', help: 'Pillar utama (satu). Kebutuhan campuran tulis di Sinopsis. Menentukan preset Fun vs Reflection.' });
def('f3_challenge', { n: 5, label: 'Challenge', type: 'challenge', lib: 'challenges', req: 'W', cls: 'Data Perusahaan', help: 'Dari B1A — Challenge Library (C-01–C-15) + elaborasi' });
def('f3_outcome', { n: 6, label: 'Desired Outcome', type: 'textarea', req: 'W', cls: 'Data Perusahaan', help: 'Apa yang berbeda tiga bulan setelah journey?' });
def('f3_learning', { n: 7, label: 'Desired Learning', type: 'textarea', req: 'P', cls: 'Data Perusahaan', help: 'Apa yang ingin dipelajari peserta' });
def('f3_peserta', { n: 8, label: 'Profil peserta', type: 'text', req: 'W', cls: 'Data Perusahaan (agregat)', help: 'Level, fungsi, jumlah' });
def('f3_durasi', { n: 9, label: 'Durasi', type: 'select', opts: OPT.durasi, req: 'W', cls: 'Data Perusahaan', help: 'Preferensi hari' });
def('f3_budget', { n: 10, label: 'Rentang budget', type: 'select', opts: OPT.budget, req: 'W', cls: 'Data Perusahaan', help: 'Signal' });
def('f3_funref', { n: 11, label: 'Fun vs Reflection Ratio', type: 'slider', req: 'W', cls: 'Data Perusahaan', help: 'Dimensi sifat aktivitas. Preset dari Program Pillar; geser untuk presisi.' });
def('f3_budaya', { n: 14, label: 'Budaya organisasi', type: 'textarea', req: 'P', cls: 'Data Perusahaan', help: 'Deskripsi' });
def('f3_komposisi', { n: 15, label: 'Komposisi yang diinginkan', type: 'multi', opts: OPT.komposisi, req: 'P', cls: 'Data Perusahaan' });
def('f3_sigmod', { n: 16, label: 'Signature Modules', type: 'multi', opts: OPT.sigModules, req: 'P', cls: 'Data Perusahaan', help: 'Modul lintas pillar (Corporate Journeys® v2.1)' });
def('f3_sinopsis', { n: 17, label: 'Sinopsis discovery', type: 'textarea', req: 'W', cls: 'Case-by-case', help: 'Feed ke Journey Composer' });

// Flow 4 — Direct Consumer (B1 §8)
def('f4_who', { n: 1, label: "Who's coming", type: 'who', req: 'W', cls: 'Case-by-case (agregat = Data Perusahaan)', help: 'Jumlah, komposisi, age range' });
def('f4_return', { n: 2, label: 'Return vs first time', type: 'radio', opts: OPT.returnFirst, req: 'W', cls: 'Data Perusahaan', help: 'Sudah pernah ke Bali? Berapa kali?' });
def('f4_draws', { n: 3, label: 'What draws you in', type: 'ordered', lib: 'archetypes', req: 'W', cls: 'Data Perusahaan', help: 'Dari B1B. Multi-pilih; urutan tap = urutan prioritas.' });
def('f4_specific', { n: 4, label: 'Anything specific', type: 'textarea', req: 'W', cls: 'Data Perusahaan', help: 'Tempat/aktivitas/pengalaman tertentu' });
def('f4_returner', { n: 6, label: 'Returner depth', type: 'textarea', req: 'P', cls: 'Data Perusahaan', help: 'Apa yang sudah pernah dilakukan di Bali' });
def('f4_group', { n: 7, label: 'Group composition', type: 'select', opts: OPT.groupComp, req: 'P', cls: 'Data Perusahaan' });
def('f4_occasion', { n: 8, label: 'Special occasion', type: 'select', opts: OPT.occasion, req: 'P', cls: 'Data Perusahaan (informasi personal — hati-hati)' });
def('f4_month', { n: 9, label: 'Preferred month', type: 'select', opts: OPT.month, req: 'P', cls: 'Data Perusahaan' });
def('f4_duration', { n: 10, label: 'Duration', type: 'select', opts: OPT.duration4, req: 'P', cls: 'Data Perusahaan' });
def('f4_budget', { n: 11, label: 'Budget signal', type: 'select', opts: OPT.budget4, req: 'P', cls: 'Data Perusahaan' });
def('f4_sinopsis', { n: 12, label: 'Sinopsis discovery', type: 'textarea', req: 'P', cls: 'Case-by-case', help: 'Ringkasan TA' });
def('f4_catatan', { n: 13, label: 'Catatan tambahan', type: 'textarea', req: 'P', cls: 'Case-by-case' });

// ---------- Susunan layar (satu layar = satu konteks, B1 §10.3) ----------
const HEADER_SECTIONS = [
  { id: 'hdr1', title: 'Common Header — Sesi & Deal', fields: ['h_session', 'h_datetime', 'h_ta', 'h_dealowner', 'h_dealname', 'h_notes'] },
  { id: 'hdr2', title: 'Common Header — Customer & Flow', fields: ['h_ta_coo', 'h_cust_coo', 'h_city', 'h_payee', 'h_flow', 'h_lang'] },
];
const FLOW_SECTIONS = {
  '1': [
    { id: 'f1a', title: 'Komunitas', fields: ['f1_kategori', 'f1_event', 'f1_profil', 'f1_pengikat', 'f1_dm'] },
    { id: 'f1b', title: 'Skala & Modifier', fields: ['f1_jumlah', 'f1_durasi', 'f1_budget', 'f1_moda', 'u1', 'u2'] },
    { id: 'f1c', title: 'Kebutuhan & Sinopsis', fields: ['f1_khusus', 'f1_sinopsis'] },
  ],
  '2': [
    { id: 'f2a', title: 'Program & Leader', fields: ['f2_program', 'f2_leader', 'f2_deskripsi', 'f2_peran'] },
    { id: 'f2b', title: 'Skala & Modifier', fields: ['f2_peserta', 'f2_jumlah', 'f2_durasi', 'f2_budget', 'u1', 'u2'] },
    { id: 'f2c', title: 'Sinopsis', fields: ['f2_sinopsis'] },
  ],
  '3': [ // urutan B1 §10.4
    { id: 'f3a', title: 'Identitas', fields: ['f3_orgtype', 'f3_industry', 'f3_buyer'] },
    { id: 'f3b', title: 'Inti', fields: ['f3_pillar', 'f3_challenge', 'f3_outcome', 'f3_learning'] },
    { id: 'f3c', title: 'Skala', fields: ['f3_peserta', 'f3_durasi', 'f3_budget'] },
    { id: 'f3d', title: 'Modifier', fields: ['f3_funref', 'u1', 'u2'] },
    { id: 'f3e', title: 'Pelengkap & Sinopsis', fields: ['f3_budaya', 'f3_komposisi', 'f3_sigmod', 'f3_sinopsis'] },
  ],
  '4': [
    { id: 'f4a', title: 'Tahap 1 — Lead Capture', fields: ['f4_who', 'f4_return', 'f4_draws', 'f4_specific', 'u1'], stage: 1 }, // U-2 tampil otomatis di dalam U-1 (tabel Tahap 1 = 5 field)
    { id: 'f4b', title: 'Tahap 2 — Konteks Tambahan', fields: ['f4_returner', 'f4_group', 'f4_occasion', 'f4_month', 'f4_duration', 'f4_budget'], stage: 2 },
    { id: 'f4c', title: 'Tahap 3 — Sinopsis', fields: ['f4_sinopsis', 'f4_catatan'], stage: 3 },
  ],
};
const FLOW_NAME = { '1': 'Community Organic', '2': 'Paid Program Leaders', '3': 'Corporate Journeys', '4': 'Direct Consumer' };
const FLOW_FEED = { '1': 'tim ops Head Office', '2': 'tim ops Head Office', '3': 'Journey Composer', '4': 'tim journey designer B2C' };
