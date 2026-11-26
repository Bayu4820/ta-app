// Menghasilkan 02_reference_data.sql dari config.js prototipe + libs.json (satu sumber kebenaran)
import fs from 'fs';
import vm from 'vm';
const [cfgPath, libsPath, outPath] = process.argv.slice(2);
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(cfgPath, 'utf8') + '\nthis.F=F;this.OPT=OPT;this.HEADER_SECTIONS=HEADER_SECTIONS;this.FLOW_SECTIONS=FLOW_SECTIONS;', ctx);
const { F, HEADER_SECTIONS, FLOW_SECTIONS } = ctx;
const libs = JSON.parse(fs.readFileSync(libsPath, 'utf8'));
const q = s => s == null ? 'NULL' : "'" + String(s).replace(/'/g, "''") + "'";
const j = o => q(JSON.stringify(o)) + '::jsonb';
const cls = c => c.startsWith('Internal') ? 'INTERNAL' : c.startsWith('Data Perusahaan') ? 'DATA_PERUSAHAAN' : c.startsWith('Case') ? 'CASE_BY_CASE' : 'DATA_PRIBADI';
const libOf = { events: 'event', programs: 'program', challenges: 'challenge', archetypes: 'archetype' };
const out = ["SET client_encoding = 'UTF8';  -- wajib: file ini UTF-8 (penting di Windows)", '-- DIHASILKAN OTOMATIS oleh tools/gen_reference.mjs dari config.js + libs.json prototipe. Jangan edit manual.', 'BEGIN;', 'SET search_path = ta, public;', ''];

out.push('-- B1A Challenge Library (15)');
for (const c of libs.challenges) out.push(`INSERT INTO ta.lib_challenge VALUES (${q(c.id)}, ${q(c.name)}, ${q(c.group)}, ${q(c.desc)}, ${q(c.theme)}, ${q(c.prompt)}, ${j(c.signals)}, ${j(c.examples)});`);
out.push('', '-- B1B Journey Archetype Library (6)');
for (const a of libs.archetypes) out.push(`INSERT INTO ta.lib_archetype VALUES (${q(a.id)}, ${q(a.name)}, ${q(a.desc)}, ${j(a.signals)}, ${q(a.pillars)}, ${q(a.prompt)}, ${j(a.nodes)}, ARRAY[${a.combos.map(q).join(',')}]::text[]);`);
out.push('', '-- B1C Event (12) & Program (10)');
for (const e of libs.events) out.push(`INSERT INTO ta.lib_event VALUES (${q(e.id)}, ${q(e.name)}, ${q(e.desc)}, ${j(e.signals)});`);
for (const p of libs.programs) out.push(`INSERT INTO ta.lib_program VALUES (${q(p.id)}, ${q(p.name)}, ${q(p.desc)}, ${j(p.signals)}, ${q(p.leader)});`);
for (const p of libs.programs) for (const c of p.b1a) out.push(`INSERT INTO ta.lib_program_challenge VALUES (${q(p.id)}, ${q(c)});`);

out.push('', '-- Definisi field B1 v0.8');
const rows = [];
const add = (k, flow, stage) => {
  const f = F[k];
  const sessionLevel = ['h_session', 'h_datetime', 'h_ta', 'h_dealowner'].includes(k);
  rows.push(`INSERT INTO ta.field_def VALUES (${q(k)}, ${q(flow)}, ${q(String(f.n))}, ${q(f.label)}, ${q(f.req)}, ${q(f.type)}, ${q(libOf[f.lib] || null)}, ${f.opts ? j(f.opts) : 'NULL'}, ${q(cls(f.cls))}, ${stage == null ? 'NULL' : stage}, ${sessionLevel});`);
};
for (const s of HEADER_SECTIONS) for (const k of s.fields) add(k, 'H');
add('u1', 'U'); add('u2', 'U');
for (const fl of ['1', '2', '3', '4']) for (const s of FLOW_SECTIONS[fl]) for (const k of s.fields) if (k !== 'u1' && k !== 'u2') add(k, fl, s.stage);
out.push(...rows, '', 'COMMIT;');
fs.writeFileSync(outPath, out.join('\n') + '\n');
console.log('rows', rows.length, 'challenges', libs.challenges.length);
