// Penyimpanan data. Di aplikasi (Tauri) disimpan ke file JSON lewat Rust;
// di browser biasa (preview) jatuh ke localStorage.
import { today, iso, addDays, dow, parseISO, uid, toMin, nowMin } from './util.js';

const T = window.__TAURI__;
export const isApp = !!T;
const invoke = isApp ? T.core.invoke : null;
export const winLabel = isApp ? T.window.getCurrentWindow().label : 'browser';
const LS_KEY = 'klepi-data-v1';

export let data = null;

function seed() {
  const t = new Date();
  const d = (n) => iso(addDays(t, n));
  const wd = dow(t);
  return {
    version: 1,
    tasks: [
      { id: uid(), title: 'Kerjakan laporan praktikum', due: d(0), time: '20:00', priority: 2, label: 'Kuliah', done: false, sample: true,
        notes: 'Format PDF, kirim lewat e-learning.', subtasks: [{ id: uid(), t: 'Olah data', done: true }, { id: uid(), t: 'Tulis pembahasan', done: false }, { id: uid(), t: 'Kesimpulan', done: false }] },
      { id: uid(), title: 'Balas email dosen pembimbing', due: d(0), priority: 1, label: 'Kuliah', done: false, sample: true },
      { id: uid(), title: 'Beli kopi dan camilan', due: d(1), priority: 0, label: 'Pribadi', done: false, sample: true },
      { id: uid(), title: 'Rapikan folder proyek', due: d(3), priority: 0, label: 'Kerja', done: false, sample: true },
      { id: uid(), title: 'Cek keuangan mingguan', due: d(0), priority: 1, label: 'Pribadi', done: false, repeat: 'weekly', sample: true },
    ],
    events: [
      { id: uid(), title: 'Kuliah Basis Data', start: '08:00', end: '09:40', place: 'R. 304', color: 'pandan', repeat: 'weekly', dow: wd, sample: true },
      { id: uid(), title: 'Belajar bareng', start: '13:00', end: '15:00', place: 'Perpus', color: 'lapis', repeat: 'once', date: d(0), sample: true },
      { id: uid(), title: 'Olahraga sore', start: '16:30', end: '17:30', place: '', color: 'pisang', repeat: 'weekly', dow: (wd + 1) % 7, sample: true },
    ],
    goals: [
      { id: uid(), title: 'Baca buku', current: 3, target: 12, unit: 'buku', deadline: `${t.getFullYear()}-12-31`, color: 'gula', sample: true },
      { id: uid(), title: 'Tabungan laptop', current: 2.5, target: 8, unit: 'juta', deadline: '', color: 'pandan', sample: true },
    ],
    habits: [
      { id: uid(), title: 'Minum 8 gelas', icon: '💧', log: { [d(-1)]: 1, [d(-2)]: 1 }, sample: true },
      { id: uid(), title: 'Olahraga', icon: '🏃', log: { [d(-1)]: 1 }, sample: true },
      { id: uid(), title: 'Baca 10 halaman', icon: '📖', log: {}, sample: true },
    ],
    focusLog: {},
    money: { items: [], budget: 0 },
    settings: { name: '', theme: 'auto', notifyBefore: 10, focusMin: 25, breakMin: 5, morning: true },
  };
}

function migrate(d) {
  const s = seed();
  for (const k of ['tasks', 'events', 'goals', 'habits']) if (!Array.isArray(d[k])) d[k] = [];
  d.focusLog ||= {};
  d.money ||= { items: [], budget: 0 };
  d.money.items ||= [];
  // Tugas kelas yang sama dari dua akun (id sama): sisakan satu, utamakan yang sudah dikumpulkan.
  const byId = new Map();
  d.tasks = d.tasks.filter((t) => {
    if (t.source !== 'classroom') return true;
    const p = byId.get(t.id);
    if (!p) { byId.set(t.id, t); return true; }
    if (t.remoteDone && !p.remoteDone) Object.assign(p, { ...t, priority: p.priority, subtasks: p.subtasks, notes: p.notes, focus: p.focus, localDone: p.localDone });
    return false;
  });
  for (const t of d.tasks) {
    t.subtasks ||= []; t.repeat ||= 'none'; t.time ||= ''; t.notes ||= '';
    // Tugas kelas: selesai = sudah dikumpulkan di Classroom ATAU kamu centang sendiri. Selalu dihitung ulang supaya konsisten.
    if (t.source === 'classroom') { t.done = !!(t.remoteDone || t.localDone); if (!t.done) t.doneAt = null; else t.doneAt ||= today(); }
  }
  d.settings = { ...s.settings, ...(d.settings || {}) };
  return d;
}

export async function load() {
  let txt = null;
  try { txt = isApp ? await invoke('load_data') : localStorage.getItem(LS_KEY); } catch (e) { console.error(e); }
  try { data = txt ? migrate(JSON.parse(txt)) : seed(); } catch { data = seed(); }
  if (!txt) flush();
  resetSigs();
  return data;
}

let timer = null;
export function save() { clearTimeout(timer); timer = setTimeout(flush, 200); }
/** Tulis ke disk. `quiet` = dari sinkron sendiri, jangan jadwalkan sinkron lagi. */
export async function flush(quiet = false) {
  clearTimeout(timer); timer = null;
  const changed = stamp();
  if (changed && quiet !== true) scheduleCloud();
  const json = JSON.stringify(data);
  try {
    if (isApp) await invoke('save_data', { json, source: winLabel });
    else localStorage.setItem(LS_KEY, json);
  } catch (e) { console.error('Gagal menyimpan', e); }
}

// Dipanggil saat jendela lain (widget/utama) mengubah data.
export function onExternalChange(cb) {
  if (isApp) {
    T.event.listen('data-changed', async (e) => {
      if (e.payload === winLabel) return;
      data = migrate(JSON.parse(await invoke('load_data')));
      // Ditulis oleh sinkron Google (Rust/bridge): beri cap pada yang berubah. Dari jendela lain: sudah dicap di sana.
      if (e.payload === 'google') { if (stamp()) save(); } else resetSigs();
      cb();
    });
  } else {
    window.addEventListener('storage', (e) => {
      if (e.key !== LS_KEY || !e.newValue) return;
      data = migrate(JSON.parse(e.newValue));
      cb();
    });
  }
}

export const call = (cmd, args) => (isApp ? invoke(cmd, args) : Promise.resolve(null));

/* ---------- query ---------- */
export function eventsOn(dateStr) {
  const wd = dow(parseISO(dateStr));
  return data.events
    .filter((e) => (e.repeat === 'weekly' ? e.dow === wd : e.date === dateStr))
    .sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || toMin(a.start) - toMin(b.start));
}

export function nextEvent() {
  const t = today();
  const n = nowMin();
  const todays = eventsOn(t).filter((e) => !e.allDay && toMin(e.end || e.start) > n);
  if (todays.length) return { ev: todays[0], date: t };
  for (let i = 1; i <= 7; i++) {
    const ds = iso(addDays(new Date(), i));
    const list = eventsOn(ds).filter((e) => !e.allDay);
    if (list.length) return { ev: list[0], date: ds };
  }
  return null;
}

export const todayTasks = () => {
  const t = today();
  return data.tasks
    .filter((x) => (x.due && x.due <= t && (!x.done || x.doneAt === t)) || (!x.due && x.doneAt === t))
    .sort(taskSort);
};
export const overdue = () => data.tasks.filter((x) => !x.done && x.due && x.due < today());

export function taskSort(a, b) {
  if (a.done !== b.done) return a.done ? 1 : -1;
  if ((a.due || '9') !== (b.due || '9')) return (a.due || '9') < (b.due || '9') ? -1 : 1;
  if ((a.time || '99') !== (b.time || '99')) return (a.time || '99') < (b.time || '99') ? -1 : 1;
  return (b.priority || 0) - (a.priority || 0);
}

export function streak(h) {
  let n = 0;
  let d = new Date();
  if (!h.log[iso(d)]) d = addDays(d, -1); // hari ini belum dicentang tidak memutus streak
  while (h.log[iso(d)]) { n++; d = addDays(d, -1); }
  return n;
}

/* ---------- aksi ---------- */
export function nextDue(due, repeat) {
  const d = parseISO(due);
  if (repeat === 'daily') return iso(addDays(d, 1));
  if (repeat === 'weekly') return iso(addDays(d, 7));
  if (repeat === 'monthly') { const x = new Date(d); x.setMonth(x.getMonth() + 1); return iso(x); }
  if (repeat === 'weekdays') { let x = addDays(d, 1); while (dow(x) > 4) x = addDays(x, 1); return iso(x); }
  return null;
}

export function toggleTask(id) {
  const x = data.tasks.find((t) => t.id === id);
  if (!x) return;
  // Sudah dikumpulkan di Classroom: tidak bisa dibatalkan dari Klepi.
  if (x.source === 'classroom' && x.remoteDone) return 'locked';
  x.done = !x.done;
  x.doneAt = x.done ? today() : null;
  if (x.source === 'classroom') x.localDone = x.done; // status Classroom tetap dari Google
  // Tugas berulang: saat selesai, buat kemunculan berikutnya. Saat dibatalkan, hapus lagi.
  if (x.repeat && x.repeat !== 'none') {
    if (x.done) {
      const due = nextDue(x.due || today(), x.repeat);
      const nx = { ...x, id: uid(), due, done: false, doneAt: null, spawnedFrom: x.id, sample: false,
        subtasks: (x.subtasks || []).map((st) => ({ ...st, done: false })) };
      x.spawned = nx.id;
      data.tasks.push(nx);
    } else if (x.spawned) {
      data.tasks = data.tasks.filter((t) => !(t.id === x.spawned && !t.done));
      x.spawned = null;
    }
  }
  save();
  return x.done;
}

export function toggleSub(taskId, subId) {
  const t = data.tasks.find((x) => x.id === taskId);
  const st = t?.subtasks?.find((x) => x.id === subId);
  if (!st) return;
  st.done = !st.done;
  save();
  return st.done;
}

/* ---------- statistik untuk halaman Rekap ---------- */
export function doneOn(dateStr) { return data.tasks.filter((t) => t.done && t.doneAt === dateStr).length; }
export function longestStreak(h) {
  const days = Object.keys(h.log).sort();
  let best = 0, cur = 0, prev = null;
  for (const d of days) {
    cur = prev && iso(addDays(parseISO(prev), 1)) === d ? cur + 1 : 1;
    best = Math.max(best, cur); prev = d;
  }
  return best;
}
export function habitRate(dateStr) {
  if (!data.habits.length) return 0;
  return data.habits.filter((h) => h.log[dateStr]).length / data.habits.length;
}

export function search(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const hit = (s) => String(s || '').toLowerCase().includes(q);
  return [
    ...data.tasks.filter((t) => hit(t.title) || hit(t.label) || hit(t.notes) || (t.subtasks || []).some((x) => hit(x.t))).sort(taskSort).map((x) => ({ kind: 'task', x })),
    ...data.events.filter((e) => hit(e.title) || hit(e.place)).map((x) => ({ kind: 'event', x })),
    ...data.goals.filter((g) => hit(g.title)).map((x) => ({ kind: 'goal', x })),
    ...data.habits.filter((h) => hit(h.title)).map((x) => ({ kind: 'habit', x })),
  ].slice(0, 12);
}

export function toggleHabit(id, dateStr = today()) {
  const h = data.habits.find((x) => x.id === id);
  if (!h) return;
  if (h.log[dateStr]) delete h.log[dateStr]; else h.log[dateStr] = 1;
  save();
  return !!h.log[dateStr];
}

export function bumpGoal(id, delta) {
  const g = data.goals.find((x) => x.id === id);
  if (!g) return;
  g.current = Math.max(0, Math.round((Number(g.current) + delta) * 100) / 100);
  save();
}

export const hasSamples = () => ['tasks', 'events', 'goals', 'habits'].some((k) => data[k].some((x) => x.sample));
export function clearSamples() {
  for (const k of ['tasks', 'events', 'goals', 'habits']) data[k] = data[k].filter((x) => !x.sample);
  save();
}

/* ---------- suasana hati Klepi ---------- */
export function mood() {
  const h = new Date().getHours();
  const tt = todayTasks();
  const done = tt.filter((x) => x.done).length;
  if (h >= 23 || h < 5) return 'sleepy';
  if (overdue().length) return 'worried';
  if (tt.length && done === tt.length) return 'cheer';
  if (data.habits.some((x) => streak(x) >= 3)) return 'proud';
  return 'happy';
}

export function klepiLine(m) {
  const name = data.settings.name ? `, ${data.settings.name}` : '';
  const tt = todayTasks();
  const left = tt.filter((x) => !x.done).length;
  const od = overdue().length;
  const h = new Date().getHours();
  const sapa = h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 19 ? 'Selamat sore' : 'Selamat malam';
  switch (m) {
    case 'sleepy': return `Sudah larut${name}. Simpan sisanya buat besok, aku juga ngantuk.`;
    case 'worried': return `Ada ${od} tugas yang lewat tenggat. Yuk cicil satu dulu, pelan-pelan saja.`;
    case 'cheer': return `Semua tugas hari ini beres! Kamu hebat${name}, aku sampai meleleh gula merah.`;
    case 'proud': return `${sapa}${name}! Streak kebiasaanmu lagi bagus, jangan putus ya.`;
    default:
      if (!tt.length) return `${sapa}${name}! Hari ini belum ada tugas. Mau tambah satu?`;
      return `${sapa}${name}! Masih ada ${left} tugas buat hari ini. Kita kerjakan bareng.`;
  }
}

export const COLORS = {
  pandan: '#4FA86B', lapis: '#F28AA5', pisang: '#F5C543', gula: '#A0623C', langit: '#7CC4E8', ungu: '#B39DDB',
};

/* ---------- tugas dari kelas vs buatan sendiri ---------- */
export const isClass = (t) => t.source === 'classroom';
export function deadlinePassed(t) {
  if (!t.due) return false;
  const td = today();
  if (t.due < td) return true;
  if (t.due > td) return false;
  return !!t.time && toMin(t.time) < nowMin();
}
/** Status versi Classroom: missing | turned | returned | assigned */
export function classStatus(t) {
  if (t.remoteDone) return t.state === 'RETURNED' ? 'returned' : t.late ? 'turnedLate' : 'turned';
  return deadlinePassed(t) ? 'missing' : 'assigned';
}
export const missingClass = () => data.tasks.filter((t) => isClass(t) && !t.remoteDone && deadlinePassed(t) && !semOf(t).old)
  .sort((a, b) => (a.due || '').localeCompare(b.due || ''));
export function pending(who = 'all') {
  return data.tasks.filter((t) => !t.done && (who === 'all' || (who === 'class' ? isClass(t) : !isClass(t)))).sort(taskSort);
}
export function itemsOn(ds) {
  return { events: eventsOn(ds), tasks: data.tasks.filter((t) => t.due === ds).sort(taskSort) };
}

/* ---------- semester ----------
   Periode akademik: Ganjil = Agustus-Januari, Genap = Februari-Juli.
   Indeks p = 2*tahunAwal (+1 kalau Genap), jadi Ganjil 2026/27 = 4052, Genap 2026/27 = 4053. */
export function periodOf(ds) {
  const [y, m] = ds.split('-').map(Number);
  if (m >= 8) return 2 * y;
  return m === 1 ? 2 * (y - 1) : 2 * (y - 1) + 1;
}
export const periodLabel = (p) => `${p % 2 ? 'Genap' : 'Ganjil'} ${Math.floor(p / 2)}/${String(Math.floor(p / 2) + 1).slice(2)}`;
const courseKey = (t) => t.courseId || t.course || t.label || '';
/** Petunjuk dari nama kelas: periode lengkap ("2026 Ganjil", "Genap 2025/2026") dan tingkat ("TI-2B" = tingkat 2). */
function nameHint(name) {
  const n = name || '';
  const gj = /ganjil|odd/i.test(n) ? 0 : /genap|even/i.test(n) ? 1 : null;
  let y = null; let m;
  if ((m = n.match(/(20\d\d)\s*[/-]\s*(?:20)?(\d\d)\b/))) y = +m[1];
  else if ((m = n.match(/\b(\d\d)(\d\d)\b/)) && +m[2] === +m[1] + 1 && +m[1] >= 15 && +m[1] <= 60) y = 2000 + +m[1];
  else if ((m = n.match(/\b(20\d\d)\b/))) y = +m[1] - (gj === 1 ? 1 : 0); // "2026 Genap" = Feb-Jul 2026
  const lv = n.match(/\b[A-Z]{1,5}\s?-?\s?([1-7])\s?[A-Z]{1,2}\b/);
  return { year: y, gj, level: lv ? +lv[1] : null };
}
let semCache = { key: '', map: new Map(), cur: 0 };
function semesters() {
  const cls = data.tasks.filter(isClass);
  const key = `${today()}|${cls.length}|${cls.map((t) => t.id).join(',').length}`;
  if (semCache.key === key) return semCache;
  const byCourse = new Map();
  for (const t of cls) {
    const k = courseKey(t);
    if (!byCourse.has(k)) byCourse.set(k, { name: t.course || t.label, created: t.courseCreated, votes: {} });
    const c = byCourse.get(k);
    const d = t.posted || t.due;
    if (d) { const p = periodOf(d); c.votes[p] = (c.votes[p] || 0) + 1; }
  }
  const bases = {};
  for (const c of byCourse.values()) {
    const h = nameHint(c.name);
    const voted = Object.entries(c.votes).sort((a, b) => b[1] - a[1])[0];
    let p = voted ? +voted[0] : c.created ? periodOf(c.created) : periodOf(today());
    if (h.year && h.gj != null) p = 2 * h.year + h.gj;
    else if (h.year && Math.floor(p / 2) !== h.year) p = 2 * h.year + (p % 2);
    c.p = p;
    if (h.level) { const b = p - (h.level - 1) * 2 - (p % 2); bases[b] = (bases[b] || 0) + 1; }
  }
  const all = [...byCourse.values()].map((c) => c.p);
  const best = Object.entries(bases).sort((a, b) => b[1] - a[1])[0];
  const base = best ? +best[0] : Math.min(...all, periodOf(today()));
  const cur = periodOf(today());
  const map = new Map();
  for (const [k, c] of byCourse) map.set(k, { p: c.p, sem: Math.max(1, c.p - base + 1), label: periodLabel(c.p), old: c.p < cur });
  semCache = { key, map, cur };
  return semCache;
}
/** Info semester untuk tugas kelas: {p, sem, label, old}. Tugas buatan sendiri dianggap semester sekarang. */
export function semOf(t) {
  if (!isClass(t)) return { p: periodOf(today()), sem: 0, label: '', old: false };
  return semesters().map.get(courseKey(t)) || { p: periodOf(today()), sem: 0, label: '', old: false };
}
/** Pisahkan tugas: [sekarang, [[semInfo, tugas[]], ...] untuk semester lama, terbaru dulu]. */
export function splitSemester(list) {
  const now = []; const old = new Map();
  for (const t of list) {
    const s = semOf(t);
    if (!s.old) { now.push(t); continue; }
    if (!old.has(s.p)) old.set(s.p, [s, []]);
    old.get(s.p)[1].push(t);
  }
  return [now, [...old.values()].sort((a, b) => b[0].p - a[0].p)];
}

/* =====================================================================
   Sinkron otomatis HP <-> laptop lewat Google Drive (folder tersembunyi Klepi).
   Setiap item punya cap waktu `u` (kapan terakhir diubah di perangkat mana pun).
   Penggabungan per item: yang lebih baru menang, item yang dihapus dicatat di
   `deleted` supaya tidak muncul lagi. Agenda dari Google/iCal tidak ikut (tiap
   perangkat mengambilnya sendiri); tugas Classroom hanya membawa bagian milikmu
   (catatan, subtugas, prioritas, centang).
   ===================================================================== */
const COLLS = ['tasks', 'events', 'goals', 'habits', 'money'];
const OVERLAY = ['priority', 'subtasks', 'notes', 'focus', 'localDone'];
const TOMB_DAYS = 90;
const listOf = (d, c) => (c === 'money' ? (d.money ||= { items: [], budget: 0 }).items ||= [] : (d[c] ||= []));
const isExt = (c, x) => c === 'events' && (x.source === 'google' || x.source === 'ical');
const isCls = (c, x) => c === 'tasks' && x.source === 'classroom';
/** JSON dengan kunci terurut, supaya data yang ditulis ulang oleh Rust (kunci diurutkan) tetap dianggap sama. */
export function canon(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canon(x))).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
function sigOf(c, x) {
  if (isCls(c, x)) { const o = {}; for (const k of OVERLAY) o[k] = x[k]; o.subtasks ||= []; o.notes ||= ''; o.localDone = !!o.localDone; return canon(o); }
  const { u, ...r } = x;
  // samakan dengan hasil migrate() supaya data yang dibaca ulang tidak dianggap berubah
  if (c === 'tasks') { r.subtasks ||= []; r.repeat ||= 'none'; r.time ||= ''; r.notes ||= ''; }
  return canon(r);
}
let sigs = null; // Map kunci -> {s, u, cls}
let scalarSig = null;
const scalars = (d) => ({ settings: canon(d.settings), budget: canon(d.money?.budget ?? 0) });

/** Catat keadaan sekarang sebagai acuan tanpa memberi cap baru. */
function resetSigs() { sigs = null; scalarSig = null; stamp(); }

/** Beri cap waktu pada item yang berubah sejak acuan terakhir; catat yang terhapus. Mengembalikan jumlah perubahan nyata. */
export function stamp() {
  if (!data) return 0;
  const now = Date.now();
  const first = !sigs;
  const next = new Map();
  let n = 0;
  data.deleted ||= {}; data.su ||= {};
  for (const c of COLLS) {
    for (const x of listOf(data, c)) {
      if (!x || !x.id || isExt(c, x)) continue;
      const key = `${c}:${x.id}`;
      const s = sigOf(c, x);
      const p = sigs?.get(key);
      if (first) { x.u ||= 0; }
      else if (!p) { if (isCls(c, x)) x.u ||= 0; else { x.u = now; n++; } }
      else if (p.s !== s) { x.u = now; n++; }
      else if (x.u !== p.u) x.u = p.u; // ditulis ulang tanpa cap (mis. sinkron Classroom): kembalikan
      next.set(key, { s, u: x.u, cls: isCls(c, x) });
      if (data.deleted[key]) delete data.deleted[key];
    }
  }
  if (!first) for (const [key, p] of sigs) if (!next.has(key) && !p.cls) { data.deleted[key] = now; n++; }
  const sc = scalars(data);
  if (scalarSig) for (const k of Object.keys(sc)) if (sc[k] !== scalarSig[k]) { data.su[k] = now; n++; }
  scalarSig = sc;
  sigs = next;
  return n;
}

/** Bentuk data yang dikirim ke Drive. */
function syncView(d) {
  const pick = (c) => listOf(d, c).filter((x) => x && x.id && !x.sample && !isExt(c, x));
  return {
    v: 1, tasks: pick('tasks'), events: pick('events'), goals: pick('goals'), habits: pick('habits'),
    money: { items: pick('money'), budget: d.money?.budget ?? 0 },
    settings: d.settings || {}, focusLog: d.focusLog || {}, su: d.su || {}, deleted: d.deleted || {},
  };
}

/** Gabungkan data dari Drive (R) ke data lokal (L). L diubah langsung. */
export function mergeData(L, R) {
  const del = { ...(L.deleted || {}) };
  for (const [k, t] of Object.entries(R.deleted || {})) del[k] = Math.max(del[k] || 0, t);
  const cut = Date.now() - TOMB_DAYS * 864e5;
  for (const k of Object.keys(del)) if (del[k] < cut) delete del[k];
  for (const c of COLLS) {
    const ll = listOf(L, c);
    const idx = new Map(ll.map((x, i) => [x?.id, i]));
    for (const r of listOf(R, c)) {
      if (!r || !r.id || r.sample || isExt(c, r)) continue;
      const key = `${c}:${r.id}`;
      const i = idx.get(r.id);
      const l = i == null ? null : ll[i];
      const ru = r.u || 0;
      if (isCls(c, r)) {
        // tugas kelas: hanya bagian milikmu, dan hanya kalau tugasnya sudah ada di perangkat ini
        if (l && isCls(c, l) && ru > (l.u || 0)) { for (const k of OVERLAY) { if (k in r) l[k] = r[k]; else delete l[k]; } l.u = ru; }
        continue;
      }
      if (l) { if (ru > (l.u || 0)) ll[i] = r; }
      else if (!(del[key] >= ru)) { ll.push(r); idx.set(r.id, ll.length - 1); }
    }
    const keep = ll.filter((x) => !x || !x.id || isExt(c, x) || isCls(c, x) || !(del[`${c}:${x.id}`] >= (x.u || 0)));
    if (c === 'money') L.money.items = keep; else L[c] = keep;
  }
  L.su ||= {};
  const rsu = R.su || {};
  if ((rsu.settings || 0) > (L.su.settings || 0) && R.settings) { L.settings = { ...L.settings, ...R.settings }; L.su.settings = rsu.settings; }
  if ((rsu.budget || 0) > (L.su.budget || 0) && R.money) { L.money.budget = R.money.budget ?? 0; L.su.budget = rsu.budget; }
  L.focusLog ||= {};
  for (const [k, v] of Object.entries(R.focusLog || {})) L.focusLog[k] = Math.max(L.focusLog[k] || 0, Number(v) || 0);
  L.deleted = del;
  return L;
}

/* ---------- penggerak sinkron ---------- */
let cloudBusy = false, cloudAgain = false, cloudTimer = null, changeCb = null, doneCb = null;
export let cloudState = { enabled: false };
export function scheduleCloud(ms = 3000) {
  if (!isApp) return;
  clearTimeout(cloudTimer); cloudTimer = setTimeout(() => cloudSync().catch(() => {}), ms);
}

export async function cloudSync() {
  if (!isApp || !data) return cloudState;
  if (cloudBusy) { cloudAgain = true; return cloudState; }
  cloudBusy = true;
  try {
    if (timer) await flush(true);
    const r = await invoke('cloud_pull');
    if (!r || !r.enabled) { cloudState = { enabled: false }; return cloudState; }
    let remote = null;
    try { remote = r.json ? JSON.parse(r.json) : null; } catch { remote = null; }
    stamp();
    const before = canon(syncView(data));
    if (remote && typeof remote === 'object') {
      const real = (d) => COLLS.some((c) => listOf(d, c).some((x) => x && !x.sample && !isExt(c, x) && !isCls(c, x)));
      // perangkat baru yang masih berisi contoh: buang contohnya supaya tidak bercampur
      if (!data.syncedOnce && real(remote)) for (const c of ['tasks', 'events', 'goals', 'habits']) data[c] = data[c].filter((x) => !x.sample);
      mergeData(data, remote);
      migrate(data);
    }
    const firstTime = !data.syncedOnce;
    data.syncedOnce = true;
    const after = canon(syncView(data));
    if (after !== before || firstTime) { resetSigs(); await flush(true); if (after !== before) changeCb?.(); }
    if (!remote || after !== canon(syncView(remote))) await invoke('cloud_push', { json: JSON.stringify(syncView(data)) });
    cloudState = { enabled: true, email: r.email, ok: true };
  } catch (e) {
    cloudState = { enabled: true, ok: false, error: String(e) };
  } finally {
    cloudBusy = false;
    try { doneCb?.(cloudState); } catch {}
    if (cloudAgain) { cloudAgain = false; scheduleCloud(800); }
  }
  return cloudState;
}

/** Jalankan sinkron otomatis: saat dibuka, saat kembali ke aplikasi, dan berkala. Hanya jendela utama. */
export function startCloud(onChange, onDone) {
  changeCb = onChange; doneCb = onDone;
  if (!isApp || winLabel !== 'main') return;
  scheduleCloud(1200);
  setInterval(() => scheduleCloud(0), 3 * 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleCloud(600); });
  window.addEventListener('focus', () => scheduleCloud(600));
}
