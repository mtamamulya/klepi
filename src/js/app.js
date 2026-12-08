import * as M from './money.js';
import * as S from './store.js';
import { klepiSVG, klepiMini } from './klepi.js';
import { icon } from './icons.js';
import { parseQuick, REPEAT_LABEL } from './quick.js';
import { esc, today, iso, parseISO, addDays, dow, fmtLong, fmtShort, HARI, HARI3, BULAN, toMin, nowMin, pad, uid, dueLabel, daysLeft, clamp } from './util.js';

const $ = (s, r = document) => r.querySelector(s);
// Versi HP (Android): jembatan native ada di js/bridge.js
const MOBILE = !!window.__KLEPI_MOBILE;
if (MOBILE) document.documentElement.classList.add('mobile');
const view = $('#view');
const dlg = $('#dlg');
const form = $('#dlgForm');

const PAGES = [
  { id: 'home', label: 'Hari Ini', icon: 'home' },
  { id: 'tasks', label: 'Tugas', icon: 'tasks' },
  { id: 'schedule', label: 'Jadwal', icon: 'calendar' },
  { id: 'goals', label: 'Target', icon: 'target' },
  { id: 'stats', label: 'Rekap', icon: 'chart' },
  { id: 'focus', label: 'Fokus', icon: 'timer' },
  { id: 'money', label: 'Dompet', icon: 'wallet' },
  { id: 'settings', label: 'Pengaturan', icon: 'gear' },
];
let page = 'home';
try { page = sessionStorage.getItem('klepi-page') || 'home'; } catch {}
const ui = { moneyMonth: 0, moneyCat: null, taskFilter: 'aktif', weekOffset: 0, who: 'all', calMonth: 0, calDay: null, openSems: new Set() };

/* ---------------- util UI ---------------- */
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 1800);
}

function burst(el) {
  el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = el.getBoundingClientRect();
  for (let i = 0; i < 9; i++) {
    const f = document.createElement('i');
    f.className = 'flake';
    const a = (Math.PI * 2 * i) / 9 + Math.random() * .4;
    const dist = 18 + Math.random() * 14;
    f.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;--dx:${Math.cos(a) * dist}px;--dy:${Math.sin(a) * dist}px;--r:${Math.random() * 180}deg`;
    document.body.appendChild(f);
    setTimeout(() => f.remove(), 650);
  }
}

function applyTheme() {
  const t = S.data.settings.theme;
  if (t === 'auto' && MOBILE) document.documentElement.dataset.theme = window.KlepiNative?.isNight?.() ? 'dark' : 'light';
  else if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = t;
  if (MOBILE) requestAnimationFrame(() => window.__klepiBars?.());
}

/* ---------------- shell ---------------- */
const TABS = ['home', 'tasks', 'schedule', 'money'];
let moreOpen = false;
function renderNavMobile(od) {
  const btn = (p) => `<button data-nav="${p.id}" ${p.id === page ? 'aria-current="page"' : ''}>${icon(p.icon, 22)}<span class="lbl">${p.label}</span>
      ${p.id === 'tasks' && od ? `<span class="count">${od}</span>` : ''}</button>`;
  const inMore = !TABS.includes(page);
  $('#nav').innerHTML = PAGES.filter((p) => TABS.includes(p.id)).map(btn).join('') +
    `<button data-act="more" ${inMore ? 'aria-current="page"' : ''} aria-expanded="${moreOpen}">${icon('menu', 22)}<span class="lbl">Lainnya</span></button>`;
  let sh = $('#moreSheet');
  if (!sh) { sh = document.createElement('div'); sh.id = 'moreSheet'; document.body.appendChild(sh); }
  sh.className = moreOpen ? 'open' : '';
  sh.innerHTML = `<div class="ms-back" data-act="more-close"></div><div class="ms-card"><i class="ms-grip"></i>
    <button class="ms-search" data-act="search">${icon('search', 20)}<span>Cari tugas, agenda, target...</span></button>
    <div class="ms-grid">${PAGES.filter((p) => !TABS.includes(p.id)).map((p) => `<button data-nav="${p.id}" ${p.id === page ? 'aria-current="page"' : ''}>${icon(p.icon, 24)}<span>${p.label}</span></button>`).join('')}</div></div>`;
}

function renderNav() {
  const od = S.overdue().length;
  if (MOBILE) return renderNavMobile(od);
  $('#nav').innerHTML = `<button class="searchbtn" data-act="search" title="Cari (Ctrl+K)">${icon('search')}<span class="lbl">Cari</span><kbd class="lbl">Ctrl K</kbd></button>` + PAGES.map((p) => `
    <button data-nav="${p.id}" ${p.id === page ? 'aria-current="page"' : ''} title="${p.label}">
      ${icon(p.icon)}<span class="lbl">${p.label}</span>
      ${p.id === 'tasks' && od ? `<span class="count" title="${od} tugas telat">${od}</span>` : ''}
    </button>`).join('');
  const nx = S.nextEvent();
  $('#sideFoot').innerHTML = nx
    ? `Berikutnya<b>${esc(nx.ev.title)}</b>${nx.date === today() ? 'Hari ini' : dueLabel(nx.date)}, ${nx.ev.start}`
    : `Belum ada jadwal<b>Minggu ini santai</b>`;
}

function render() {
  applyTheme();
  renderNav();
  const fn = { home: renderHome, tasks: renderTasks, schedule: renderSchedule, goals: renderGoals, stats: renderStats, focus: renderFocus, money: renderMoney, settings: renderSettings }[page];
  view.innerHTML = fn();
  if (page === 'focus') paintTimer();
  if (MOBILE && page === 'schedule') { const w = $('.weekscroll'); const td = $('.week .wh.today'); if (w && td) w.scrollLeft = Math.max(0, td.offsetLeft - 100); }
}

function go(p) {
  page = p;
  moreOpen = false;
  try { sessionStorage.setItem('klepi-page', p); } catch {}
  render();
  view.scrollTop = 0;
  view.focus({ preventScroll: true });
}

/* ---------------- potongan bersama ---------------- */
const fmtNum = (v) => (Math.round(v * 100) / 100).toLocaleString('id-ID');
const STATUS = { missing: ['Belum dikumpulkan', 'late'], turned: ['Sudah dikumpulkan', 'ok'], turnedLate: ['Dikumpulkan terlambat', 'warn'], returned: ['Dikembalikan', 'ok'], assigned: ['Ditugaskan', ''] };
const taskRow = (t, { showDue = true, subs = true } = {}) => {
  const late = !t.done && t.due && t.due < today();
  const st = t.subtasks || [];
  const stDone = st.filter((x) => x.done).length;
  const cls = S.isClass(t);
  const cs = cls ? S.classStatus(t) : null;
  return `<li class="trow ${t.done ? 'done' : ''} ${cls ? 'is-class' : 'is-mine'}">
    <button class="kcheck ${t.done ? 'on' : ''}" data-act="task-toggle" data-id="${t.id}" aria-label="${t.done ? 'Batalkan' : 'Selesaikan'} ${esc(t.title)}" aria-pressed="${t.done}"></button>
    <span class="who" title="${cls ? `Dari kelas: ${esc(t.course || t.label)}` : 'Tugas buatanmu'}">${icon(cls ? 'school' : 'user', 15)}</span>
    <button class="tt" data-act="task-edit" data-id="${t.id}" title="Buka detail">${esc(t.title)}
      ${cls ? `<small class="course">${esc(t.course || t.label)}${S.semOf(t).sem ? `<i class="smt">Smt ${S.semOf(t).sem}</i>` : ''}</small>` : ''}</button>
    <span class="meta">
      ${cls && cs !== 'assigned' ? `<span class="tag ${STATUS[cs][1]}">${STATUS[cs][0]}${cs === 'returned' && t.grade != null ? `, ${fmtNum(t.grade)}${t.points ? `/${fmtNum(t.points)}` : ''}` : ''}</span>` : ''}
      ${st.length ? `<span class="mini" title="Subtugas">${icon('sub', 14)}${stDone}/${st.length}</span>` : ''}
      ${t.notes ? `<span class="mini" title="${esc(t.notes)}">${icon('note', 14)}</span>` : ''}
      ${t.focus ? `<span class="mini" title="${t.focus} sesi fokus">${icon('timer', 14)}${t.focus}</span>` : ''}
      ${t.repeat && t.repeat !== 'none' ? `<span class="mini" title="${REPEAT_LABEL[t.repeat]}">${icon('repeat', 14)}</span>` : ''}
      ${!cls && t.label ? `<span class="tag">${esc(t.label)}</span>` : ''}
      ${t.time ? `<span class="tag">${t.time}</span>` : ''}
      ${showDue && t.due ? `<span class="tag ${late ? 'late' : t.due === today() ? 'today' : ''}">${t.done && t.due < today() ? fmtShort(parseISO(t.due)) : dueLabel(t.due)}</span>` : ''}
      ${showDue && !t.due && !t.done ? '<span class="tag">Tanpa tenggat</span>' : ''}
    </span>
    <span class="acts">
      ${cls ? '' : `<button class="icon-btn" data-act="task-del" data-id="${t.id}" aria-label="Hapus">${icon('trash', 17)}</button>`}
    </span>
  </li>
  ${subs && st.length && !t.done ? `<li class="subs">${st.map((x) => `<button class="subt ${x.done ? 'on' : ''}" data-act="sub-toggle" data-id="${t.id}" data-sub="${x.id}" aria-pressed="${x.done}"><i></i>${esc(x.t)}</button>`).join('')}</li>` : ''}`;
};

const whoSeg = () => `<div class="seg who-seg" role="group" aria-label="Sumber tugas">
  ${[['all', 'Semua', ''], ['class', 'Dari kelas', 'school'], ['mine', 'Buatanku', 'user']].map(([k, l, ic]) => `<button data-act="who" data-w="${k}" aria-pressed="${ui.who === k}">${ic ? icon(ic, 15) : ''}${l}</button>`).join('')}</div>`;

const SRC = { google: 'Google Calendar', ical: 'Kalender iCal', classroom: 'Google Classroom' };
const srcBadge = (x) => (x.source ? `<span class="gsrc" title="Dari ${SRC[x.source]}">${x.source === 'classroom' ? 'C' : 'G'}</span>` : '');

const colorOf = (c) => S.COLORS[c] || S.COLORS.pandan;
const tint = (c, k = 1) => `color-mix(in srgb, ${colorOf(c)} calc(var(--tint-a) * ${k * 100}%), transparent)`;

const quickAdd = (due, big = false) => `
  <form class="quick ${big ? 'sheet big' : ''}" data-form="smart" data-due="${due || ''}">
    <span class="qi">${icon('sparkle', 18)}</span>
    <input name="title" placeholder="${big ? 'Ketik bebas: laporan besok jam 14 #kuliah !' : 'Tambah tugas, misal: balas chat jam 16'}" autocomplete="off" aria-label="Tugas baru" data-smart>
    <button class="btn" aria-label="Tambah tugas">${icon('plus', 18)}</button>
    <div class="qprev" aria-live="polite"></div>
  </form>`;

function previewChips(r, fallbackDue) {
  const due = r.due || fallbackDue;
  const c = [];
  if (due) c.push(`<span class="tag today">${dueLabel(due)}</span>`);
  if (r.time) c.push(`<span class="tag">${r.time}</span>`);
  if (r.label) c.push(`<span class="tag">#${esc(r.label)}</span>`);
  if (r.priority === 2) c.push('<span class="tag late">Penting</span>');
  if (r.priority === 0) c.push('<span class="tag">Santai</span>');
  if (r.repeat !== 'none') c.push(`<span class="tag">${REPEAT_LABEL[r.repeat]}</span>`);
  return c.join('');
}

/* ---------------- Hari Ini ---------------- */
function renderHome() {
  const m = S.mood();
  const t = today();
  const [pend] = S.splitSemester(S.pending());
  const missing = S.missingClass();
  const habitsDone = S.data.habits.filter((h) => h.log[t]).length;
  const evToday = S.eventsOn(t).length;
  const [list, oldSems] = S.splitSemester(S.pending(ui.who));
  const groups = groupTasks(list);

  return `
  ${S.hasSamples() ? `<div class="sample-note">${klepiMini('happy', 30)}<span>Ini contoh isian supaya kamu bisa lihat-lihat dulu. Kalau sudah paham, hapus saja.</span>
    <button class="btn soft" data-act="clear-samples">Hapus contoh</button></div>` : ''}
  <header class="hero compact">
    ${klepiSVG(missing.length ? 'worried' : m, { size: 104 })}
    <div>
      <h1>${fmtLong(new Date())}</h1>
      <div class="bubble">${esc(missing.length ? `Ada ${missing.length} tugas kelas yang sudah lewat tenggat tapi belum dikumpulkan. Yuk dicicil!` : S.klepiLine(m))}</div>
      <div class="hero-stats">
        <span class="pill"><b>${pend.length}</b> belum selesai</span>
        <span class="pill"><b>${pend.filter(S.isClass).length}</b> dari kelas</span>
        <span class="pill"><b>${evToday}</b> agenda hari ini</span>
        <span class="pill"><b>${habitsDone}/${S.data.habits.length}</b> kebiasaan</span>
        ${S.data.money.items.length ? `<button class="pill" data-nav="money"><b>${M.rpShort(M.summary(S.data.money.items, M.monthOf(0)).todayN)}</b> keluar hari ini</button>` : ''}
      </div>
    </div>
  </header>

  ${missing.length ? `<section class="missing">
    <h2>${icon('alert', 20)}Lewat tenggat, belum dikumpulkan <span class="tag late">${missing.length}</span></h2>
    <ul>${missing.map((x) => { const d = -daysLeft(x.due); return `<li><button data-act="task-edit" data-id="${x.id}">
      <b>${esc(x.title)}</b><span>${esc(x.course || x.label)}</span>
      <em>${d > 0 ? `telat ${d} hari` : `lewat jam ${x.time}`}</em></button></li>`; }).join('')}</ul>
  </section>` : ''}

  <div class="home-grid">
    <div class="home-left">
      <section class="sheet calbox">${miniCal()}</section>
      <section class="sheet hmoney">${homeMoney()}</section>
    </div>
    <section class="sheet">
      <div class="h2row"><h2>Belum selesai <span class="sub">${list.length}</span></h2>${whoSeg()}</div>
      ${list.length ? groupsHtml(groups) : `<div class="empty">${klepiMini('cheer', 40)}<span>${ui.who === 'class' ? 'Tidak ada tugas kelas yang tertunda semester ini.' : 'Semua beres!'}</span></div>`}
      ${oldSemHtml(oldSems)}
      ${quickAdd(t)}
    </section>
  </div>

  <div class="grid-2 home-hg">
    <section class="sheet">
      <div class="h2row"><h2>${icon('flame', 19)} Kebiasaan <span class="sub">centang tiap hari</span></h2>${S.data.habits.length ? `<button class="btn soft sm" data-act="habit-new">${icon('plus', 16)}Tambah</button>` : ''}</div>
      ${S.data.habits.length ? `<div class="habits">${S.data.habits.map((h) => {
        const on = !!h.log[t]; const sk = S.streak(h);
        return `<button class="habit ${on ? 'on' : ''}" data-act="habit-toggle" data-id="${h.id}" aria-pressed="${on}">
          <span class="em">${esc(h.icon || '🌱')}</span>${esc(h.title)}
          ${sk ? `<span class="flame">${icon('flame', 15)}${sk}</span>` : ''}</button>`;
      }).join('')}</div>` : `<div class="cta">${klepiMini('happy', 44)}<div><b>Belum ada kebiasaan</b><p>Kebiasaan kecil yang mau kamu ulang tiap hari, misalnya minum air atau baca 10 halaman. Klik untuk mencentang, Klepi hitung streak-nya.</p>
        <button class="btn" data-act="habit-new">${icon('plus', 17)}Tambah kebiasaan</button></div></div>`}
    </section>
    <section class="sheet">
      <div class="h2row"><h2>${icon('target', 19)} Target <span class="sub">tujuan jangka panjang</span></h2>${S.data.goals.length ? `<button class="btn soft sm" data-act="goal-new">${icon('plus', 16)}Tambah</button>` : ''}</div>
      ${S.data.goals.length ? S.data.goals.map(goalLine).join('') : `<div class="cta">${klepiMini('cheer', 44)}<div><b>Belum ada target</b><p>Sesuatu yang mau dicapai pelan-pelan, misalnya nabung 2 juta atau baca 12 buku. Klepi tampilkan progresnya di sini.</p>
        <button class="btn" data-act="goal-new">${icon('plus', 17)}Pasang target</button></div></div>`}
    </section>
  </div>`;
}

/* Grup tugas. Grup yang panjang punya scroll sendiri supaya halaman tidak memanjang. */
const CAP = 5;
const groupsHtml = (groups, rowOpts = () => ({}), ulAttr = '') => groups.map(([title, items, cls]) => `
  <div class="group-title ${cls || ''}">${title} <span class="tag">${items.length}</span>${items.length > CAP ? '<span class="sub scroll-hint">geser untuk lihat semua</span>' : ''}</div>
  <ul class="tlist ${items.length > CAP ? 'capped' : ''}" ${ulAttr}>${items.map((x) => taskRow(x, rowOpts(title))).join('')}</ul>`).join('');
/* Semester lama: diciutkan, buka kalau perlu. */
const oldSemHtml = (sems, ulAttr = '') => (sems.length ? `<div class="semold-wrap">
  <div class="group-title">${icon('school', 16)}Semester sebelumnya <span class="sub">disembunyikan supaya fokus ke semester ini</span></div>
  ${sems.map(([s, items]) => `<details class="semold" ${ui.openSems.has(s.p) ? 'open' : ''} data-sem="${s.p}">
    <summary><b>Semester ${s.sem}</b><span class="sub">${s.label}</span><span class="tag">${items.length} belum selesai</span>${icon('chevR', 16)}</summary>
    <ul class="tlist ${items.length > CAP ? 'capped' : ''}" ${ulAttr}>${items.slice().sort(S.taskSort).map((x) => taskRow(x)).join('')}</ul>
  </details>`).join('')}</div>` : '');

document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement) || !d.dataset.sem) return;
  if (d.open) ui.openSems.add(+d.dataset.sem); else ui.openSems.delete(+d.dataset.sem);
}, true);

function groupTasks(list) {
  const t = today();
  const tm = iso(addDays(new Date(), 1));
  const wk = iso(addDays(new Date(), 7));
  const g = { late: [], today: [], tomorrow: [], week: [], later: [], none: [] };
  for (const x of list) {
    if (!x.due) g.none.push(x);
    else if (x.due < t) g.late.push(x);
    else if (x.due === t) g.today.push(x);
    else if (x.due === tm) g.tomorrow.push(x);
    else if (x.due <= wk) g.week.push(x);
    else g.later.push(x);
  }
  return [['Telat', g.late, 'late'], ['Hari ini', g.today], ['Besok', g.tomorrow], ['7 hari ke depan', g.week], ['Nanti', g.later], ['Tanpa tenggat', g.none]].filter((x) => x[1].length);
}

/* Kalender kecil: titik hijau = tugasku, biru = tugas kelas, ungu = agenda */
function miniCal() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + ui.calMonth, 1);
  const start = addDays(first, -dow(first));
  const sel = ui.calDay || today();
  const t = today();
  const cells = [...Array(42)].map((_, i) => addDays(start, i));
  const rows = cells[35].getMonth() !== first.getMonth() ? 35 : 42;
  const day = S.itemsOn(sel);
  const selD = parseISO(sel);
  return `
  <div class="mc-head"><h2>${BULAN[first.getMonth()]} ${first.getFullYear()}</h2>
    <button class="icon-btn" data-act="cal-m" data-d="-1" aria-label="Bulan sebelumnya">${icon('chevL', 18)}</button>
    <button class="icon-btn" data-act="cal-m" data-d="0" aria-label="Bulan ini" title="Hari ini">${icon('home', 16)}</button>
    <button class="icon-btn" data-act="cal-m" data-d="1" aria-label="Bulan berikutnya">${icon('chevR', 18)}</button></div>
  <div class="mc">
    ${HARI3.map((h) => `<span class="mc-d">${h[0]}</span>`).join('')}
    ${cells.slice(0, rows).map((d) => {
      const ds = iso(d); const it = S.itemsOn(ds);
      const open = it.tasks.filter((x) => !x.done);
      const dots = [
        open.some((x) => !S.isClass(x)) ? '<i class="d-mine"></i>' : '',
        open.some(S.isClass) ? '<i class="d-class"></i>' : '',
        it.events.length ? '<i class="d-ev"></i>' : '',
      ].join('');
      const miss = open.some((x) => S.isClass(x) && ds < t);
      return `<button class="mc-c ${d.getMonth() !== first.getMonth() ? 'out' : ''} ${ds === t ? 'today' : ''} ${ds === sel ? 'sel' : ''} ${miss ? 'miss' : ''}" data-act="cal-day" data-date="${ds}" aria-label="${fmtLong(d)}">
        <span>${d.getDate()}</span><b>${dots}</b></button>`;
    }).join('')}
  </div>
  <div class="mc-legend"><span><i class="d-mine"></i>Tugasku</span><span><i class="d-class"></i>Tugas kelas</span><span><i class="d-ev"></i>Agenda</span></div>
  <div class="mc-day">
    <h3>${sel === t ? 'Hari ini' : fmtLong(selD)}</h3>
    ${!day.events.length && !day.tasks.length ? '<p class="sub">Kosong. Hari yang santai.</p>' : ''}
    ${day.events.map((e) => `<button class="mc-item is-ev" data-act="ev-edit" data-id="${e.id}" style="--c:${colorOf(e.color)}">
      <time>${e.allDay ? 'Seharian' : e.start}</time><span>${esc(e.title)}${srcBadge(e)}</span></button>`).join('')}
    ${day.tasks.map((x) => `<button class="mc-item ${S.isClass(x) ? 'cls' : 'mine'} ${x.done ? 'done' : ''}" data-act="task-edit" data-id="${x.id}">
      <time>${x.time || 'Tugas'}</time><span>${esc(x.title)}${S.isClass(x) ? `<small>${esc(x.course || x.label)}</small>` : ''}</span></button>`).join('')}
  </div>`;
}

const goalLine = (g) => {
  const pct = g.target ? clamp((g.current / g.target) * 100, 0, 100) : 0;
  return `<div class="goal"><div class="goal-top"><b>${esc(g.title)}</b>
    <span class="num">${fmtNum(g.current)}<small> / ${fmtNum(g.target)} ${esc(g.unit)}</small></span>
    <button class="icon-btn" data-act="goal-bump" data-id="${g.id}" data-d="1" aria-label="Tambah progres">${icon('plus', 17)}</button></div>
    <div class="bar" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div></div>`;
};

/* ---------------- Tugas ---------------- */
function renderTasks() {
  const f = ui.taskFilter;
  const t = today();
  const tm = iso(addDays(new Date(), 1));
  const wk = iso(addDays(new Date(), 7));
  let list = S.data.tasks.slice().sort(S.taskSort);
  if (ui.who !== 'all') list = list.filter((x) => (ui.who === 'class') === S.isClass(x));
  if (f === 'aktif') list = list.filter((x) => !x.done);
  if (f === 'selesai') list = list.filter((x) => x.done).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''));
  let oldSems = [];
  if (f !== 'selesai') [list, oldSems] = S.splitSemester(list);

  let groups;
  if (f === 'selesai') groups = [['Sudah selesai', list]];
  else {
    const g = { late: [], today: [], tomorrow: [], week: [], later: [], none: [], done: [] };
    for (const x of list) {
      if (x.done) g.done.push(x);
      else if (!x.due) g.none.push(x);
      else if (x.due < t) g.late.push(x);
      else if (x.due === t) g.today.push(x);
      else if (x.due === tm) g.tomorrow.push(x);
      else if (x.due <= wk) g.week.push(x);
      else g.later.push(x);
    }
    groups = [['Telat', g.late, 'late'], ['Hari ini', g.today], ['Besok', g.tomorrow], ['7 hari ke depan', g.week], ['Nanti', g.later], ['Tanpa tenggat', g.none], ['Selesai', g.done]];
  }

  return `
  <div class="page-head"><h1>Tugas</h1><span class="sp"></span>
    <div class="seg" role="group" aria-label="Saring tugas">
      ${[['aktif', 'Belum selesai'], ['semua', 'Semua'], ['selesai', 'Selesai']].map(([k, l]) => `<button data-act="task-filter" data-f="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}
    </div>
    <button class="btn" data-act="task-new">${icon('plus', 18)}Tugas baru</button>
  </div>
  <div class="who-row">${whoSeg()}<span class="legend"><span class="who-c">${icon('school', 14)}</span>dari dosen / Classroom <span class="who-m">${icon('user', 14)}</span>buatanmu sendiri</span></div>
  ${quickAdd('', true)}
  <p class="sub hint">Klepi mengerti: <b>hari ini, besok, lusa, jumat, 12/12, 3 des</b>, jam <b>14</b> atau <b>14.30</b>, <b>#label</b>, <b>!</b> untuk penting, dan <b>tiap hari / tiap senin / hari kerja</b>.</p>
  ${list.length ? groupsHtml(groups.filter((g) => g[1].length), (title) => ({ showDue: title !== 'Hari ini' }), 'data-sheet') + oldSemHtml(oldSems, 'data-sheet')
  : oldSems.length ? oldSemHtml(oldSems, 'data-sheet') : `<div class="empty" style="padding:40px 0;justify-content:center">${klepiSVG(f === 'selesai' ? 'happy' : 'cheer', { size: 90 })}
      <span>${f === 'selesai' ? 'Belum ada yang selesai. Centang satu tugas dulu, nanti muncul di sini.' : 'Semua beres! Tambahkan tugas baru di kolom atas.'}</span></div>`}`;
}

/* ---------------- Jadwal ---------------- */
function renderSchedule() {
  const base = addDays(new Date(), ui.weekOffset * 7);
  const monday = addDays(base, -dow(base));
  const days = [...Array(7)].map((_, i) => addDays(monday, i));
  const dayEvs = days.map((d) => S.eventsOn(iso(d)));
  const allEvs = dayEvs.map((l) => l.filter((e) => !e.allDay));
  const allDayEvs = dayEvs.map((l) => l.filter((e) => e.allDay));
  let minH = 7, maxH = 21;
  allEvs.flat().forEach((e) => { minH = Math.min(minH, Math.floor(toMin(e.start) / 60)); maxH = Math.max(maxH, Math.ceil(toMin(e.end || e.start) / 60)); });
  const HH = 52;
  const hours = [...Array(maxH - minH)].map((_, i) => minH + i);
  const t = today();
  const sun = days[6];
  const rangeLbl = monday.getMonth() === sun.getMonth()
    ? `${monday.getDate()}–${sun.getDate()} ${BULAN[sun.getMonth()]}` : `${fmtShort(monday)} – ${fmtShort(sun)}`;

  return `
  <div class="page-head"><h1>Jadwal</h1><span class="sub" style="font-size:16px;font-weight:700">${rangeLbl}</span><span class="sp"></span>
    <button class="icon-btn" data-act="week" data-d="-1" aria-label="Minggu sebelumnya" style="transform:scaleX(-1)">${icon('play', 16)}</button>
    <button class="btn ghost" data-act="week" data-d="0">Minggu ini</button>
    <button class="icon-btn" data-act="week" data-d="1" aria-label="Minggu berikutnya">${icon('play', 16)}</button>
    <button class="btn" data-act="ev-new">${icon('plus', 18)}Agenda</button>
  </div>
  <p class="sub" style="margin:-10px 0 14px">${MOBILE ? 'Geser ke samping untuk melihat hari lain. Ketuk kotak kosong untuk menambah agenda.' : 'Klik kotak kosong untuk menambah agenda di jam itu.'}</p>
  <div class="weekscroll"><div class="week" style="--hh:${HH}px">
    <div class="wh"></div>
    ${days.map((d, i) => `<div class="wh ${iso(d) === t ? 'today' : ''}">${HARI3[dow(d)]}<small>${d.getDate()}</small>
      ${allDayEvs[i].map((e) => `<button class="adev" data-act="ev-edit" data-id="${e.id}" style="background:${tint(e.color, 1.4)}" title="${esc(e.title)}">${esc(e.title)}</button>`).join('')}</div>`).join('')}
    <div class="hours">${hours.map((h) => `<div>${pad(h)}.00</div>`).join('')}</div>
    ${days.map((d, i) => {
      const ds = iso(d);
      const isToday = ds === t;
      const nm = nowMin();
      return `<div class="col ${isToday ? 'today' : ''}" data-act="slot" data-date="${ds}" data-min="${minH * 60}" data-hh="${HH}" style="height:${hours.length * HH}px">
        ${allEvs[i].map((e) => {
          const top = ((toMin(e.start) - minH * 60) / 60) * HH;
          const h = Math.max(26, ((toMin(e.end || e.start) - toMin(e.start)) / 60) * HH - 3);
          return `<div class="ev" data-act="ev-edit" data-id="${e.id}" style="top:${top}px;height:${h}px;background:${tint(e.color, 1.2)};border-color:${colorOf(e.color)}">
            <b>${esc(e.title)}${srcBadge(e)}</b>${e.start}${e.end ? `–${e.end}` : ''}${e.place ? `<br>${esc(e.place)}` : ''}</div>`;
        }).join('')}
        ${isToday && nm >= minH * 60 && nm <= maxH * 60 ? `<div class="nowline" style="top:${((nm - minH * 60) / 60) * HH}px"></div>` : ''}
      </div>`;
    }).join('')}
  </div></div>`;
}

/* ---------------- Target & kebiasaan ---------------- */
function renderGoals() {
  const days = [...Array(7)].map((_, i) => addDays(new Date(), i - 6));
  const t = today();
  return `
  <div class="page-head"><h1>Target</h1><span class="sp"></span><button class="btn" data-act="goal-new">${icon('plus', 18)}Target baru</button></div>
  ${S.data.goals.length ? `<div class="goal-cards">${S.data.goals.map((g) => {
    const pct = g.target ? clamp((g.current / g.target) * 100, 0, 100) : 0;
    const dl = daysLeft(g.deadline);
    const step = g.target >= 50 ? Math.round(g.target / 20) : g.target % 1 || g.current % 1 ? 0.5 : 1;
    return `<article class="gcard">
      <div class="corner"><button class="icon-btn" data-act="goal-edit" data-id="${g.id}" aria-label="Ubah target">${icon('edit', 17)}</button></div>
      <h3>${esc(g.title)}</h3>
      <div class="big">${fmtNum(g.current)}<small> / ${fmtNum(g.target)} ${esc(g.unit)}</small></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="row"><span class="sub">${pct >= 100 ? 'Tercapai! 🎉' : `${Math.round(pct)}%`}${dl !== null ? (dl >= 0 ? `, sisa ${dl} hari` : ', lewat tenggat') : ''}</span>
        <button class="icon-btn" data-act="goal-bump" data-id="${g.id}" data-d="${-step}" aria-label="Kurangi">${icon('minus', 18)}</button>
        <button class="btn soft" data-act="goal-bump" data-id="${g.id}" data-d="${step}">${icon('plus', 16)}${fmtNum(step)}</button></div>
    </article>`;
  }).join('')}</div>`
  : `<div class="empty" style="margin-bottom:30px">${klepiMini('focus', 44)}<span>Belum ada target. Contoh: "Baca 12 buku" atau "Nabung 5 juta".</span></div>`}

  <div class="page-head" style="margin-bottom:10px"><h2 style="margin:0">Kebiasaan harian</h2><span class="sp"></span><button class="btn ghost" data-act="habit-new">${icon('plus', 18)}Kebiasaan</button></div>
  ${S.data.habits.length ? `<div class="hscroll"><table class="htable"><thead><tr><th>Kebiasaan</th>${days.map((d) => `<th>${HARI3[dow(d)]}<br>${d.getDate()}</th>`).join('')}<th>Streak</th><th></th></tr></thead>
  <tbody>${S.data.habits.map((h) => `<tr><td>${esc(h.icon || '🌱')} ${esc(h.title)}</td>
    ${days.map((d) => { const ds = iso(d); return `<td><button class="hdot ${h.log[ds] ? 'on' : ''} ${ds === t ? 'today' : ''}" data-act="habit-day" data-id="${h.id}" data-date="${ds}" aria-label="${esc(h.title)} ${fmtShort(d)}" aria-pressed="${!!h.log[ds]}"></button></td>`; }).join('')}
    <td><span class="flame">${icon('flame', 16)}${S.streak(h)}</span></td>
    <td><button class="icon-btn" data-act="habit-edit" data-id="${h.id}" aria-label="Ubah kebiasaan">${icon('edit', 17)}</button></td></tr>`).join('')}</tbody></table></div>`
  : `<div class="empty">Tambahkan kebiasaan kecil, misalnya minum air atau jalan kaki.</div>`}`;
}

/* ---------------- Rekap ---------------- */
function renderStats() {
  const now = new Date();
  const last7 = [...Array(7)].map((_, i) => addDays(now, i - 6));
  const prev7 = [...Array(7)].map((_, i) => addDays(now, i - 13));
  const doneW = last7.reduce((a, d) => a + S.doneOn(iso(d)), 0);
  const doneP = prev7.reduce((a, d) => a + S.doneOn(iso(d)), 0);
  const focusW = last7.reduce((a, d) => a + (S.data.focusLog[iso(d)] || 0), 0);
  const habitW = Math.round((last7.reduce((a, d) => a + S.habitRate(iso(d)), 0) / 7) * 100);
  const goalsDone = S.data.goals.filter((g) => g.current >= g.target).length;
  const diff = doneW - doneP;
  const line = doneW === 0 ? 'Minggu ini belum ada tugas yang dicentang. Mulai dari yang paling kecil, yuk.'
    : diff > 0 ? `Minggu ini kamu menyelesaikan ${doneW} tugas, ${diff} lebih banyak dari minggu lalu. Keren!`
    : diff < 0 ? `Minggu ini ${doneW} tugas selesai. Sedikit lebih santai dari minggu lalu, tidak apa-apa.`
    : `Minggu ini ${doneW} tugas selesai, sama stabilnya dengan minggu lalu.`;
  const max = Math.max(1, ...last7.map((d) => S.doneOn(iso(d))));
  const weeks = 16;
  const start = addDays(now, -dow(now) - (weeks - 1) * 7);
  const byLabel = {};
  S.data.tasks.filter((t) => t.done && t.doneAt && t.doneAt >= iso(addDays(now, -29))).forEach((t) => { const k = t.label || 'Tanpa label'; byLabel[k] = (byLabel[k] || 0) + 1; });
  const labels = Object.entries(byLabel).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const lmax = Math.max(1, ...labels.map((x) => x[1]));

  return `
  <div class="page-head"><h1>Rekap</h1><span class="sub" style="font-size:16px;font-weight:700">7 hari terakhir</span></div>
  <header class="hero" style="margin-bottom:20px">${klepiSVG(doneW && diff >= 0 ? 'proud' : 'happy', { size: 96 })}
    <div><div class="bubble" style="margin:0">${esc(line)}</div></div></header>
  <div class="facts sheet">
    <div><b>${doneW}</b><span>tugas selesai</span></div>
    <div><b>${focusW}</b><span>sesi fokus</span></div>
    <div><b>${habitW}%</b><span>kebiasaan tercentang</span></div>
    <div><b>${goalsDone}/${S.data.goals.length}</b><span>target tercapai</span></div>
  </div>
  <div class="grid-2" style="margin-top:26px">
    <section class="sheet"><h2>Tugas selesai per hari</h2>
      <div class="bars">${last7.map((d) => { const n = S.doneOn(iso(d)); const f = S.data.focusLog[iso(d)] || 0;
        return `<div class="bcol ${iso(d) === today() ? 'today' : ''}"><span class="bn">${n || ''}</span><i style="height:${(n / max) * 100}%"></i>
          <span class="bf" title="${f} sesi fokus">${'<em></em>'.repeat(Math.min(f, 6))}</span><span class="bd">${HARI3[dow(d)]}</span></div>`; }).join('')}</div>
      <p class="sub" style="margin:10px 0 0">Titik cokelat di bawah batang = sesi fokus hari itu.</p>
    </section>
    <section class="sheet"><h2>Label paling sering selesai <span class="sub">30 hari</span></h2>
      ${labels.length ? labels.map(([k, n]) => `<div class="hbar"><span>${esc(k)}</span><div class="bar"><i style="width:${(n / lmax) * 100}%"></i></div><b>${n}</b></div>`).join('')
      : '<div class="empty">Belum ada tugas selesai bulan ini.</div>'}
    </section>
  </div>
  <div class="grid-2 rk-bottom">
  <section class="sheet"><h2>Peta kebiasaan <span class="sub">${weeks} minggu terakhir, makin hijau makin rajin</span></h2>
    <div class="heat">
      <div class="heat-days">${HARI3.map((h, i) => `<span>${i % 2 === 0 ? h : ''}</span>`).join('')}</div>
      <div class="heat-grid">${[...Array(weeks * 7)].map((_, i) => {
        const d = addDays(start, Math.floor(i / 7) * 7 + (i % 7)); const ds = iso(d);
        if (d > now) return '<i class="fut"></i>';
        const r = S.habitRate(ds);
        return `<i style="--v:${r}" title="${fmtShort(d)}: ${Math.round(r * 100)}%"></i>`;
      }).join('')}</div>
    </div>
    ${S.data.habits.length ? `<div class="hrec">${S.data.habits.map((h) => `<span class="pill">${esc(h.icon || '🌱')} ${esc(h.title)}: streak terpanjang <b>${S.longestStreak(h)} hari</b></span>`).join('')}</div>`
    : `<div class="cta rk-cta">${klepiMini('happy', 40)}<div><b>Peta ini masih kosong</b><p>Tambahkan kebiasaan harian. Setiap kamu mencentangnya, bulatan di sini makin hijau.</p>
      <button class="btn" data-act="habit-new">${icon('plus', 17)}Tambah kebiasaan</button></div></div>`}
  </section>
  <section class="sheet gh">${ghCard()}</section>
  </div>`;
}

/* ---------------- Dompet ---------------- */
function homeMoney() {
  const money = S.data.money;
  const sm = M.summary(money.items, M.monthOf(0), money.budget);
  const head = `<div class="h2row"><h2>${icon('wallet', 19)} Dompet <span class="sub">${M.monthName(M.monthOf(0))}</span></h2><button class="btn soft sm" data-nav="money">Buka</button></div>`;
  const quick = `<form class="quick hm-quick" data-mform><input name="t" placeholder="Catat cepat: kopi 12rb" autocomplete="off" aria-label="Catat pengeluaran" data-mq><button class="btn" aria-label="Catat">${icon('plus', 18)}</button><div class="qprev" aria-live="polite"></div></form>`;
  if (!sm.list.length) return `${head}<p class="sub" style="margin:4px 0 0">Belum ada catatan bulan ini. Tulis pengeluaranmu di bawah, ringkasannya muncul di sini.</p>${quick}`;
  const pct = money.budget ? Math.min(1, sm.total / money.budget) : 0;
  const over = money.budget && sm.total > money.budget;
  const top = sm.byCat.slice(0, 3);
  const last = sm.list.slice().sort((a, b) => (b.date + (b.t || '')).localeCompare(a.date + (a.t || ''))).slice(0, 3);
  return `${head}
    <div class="hm-nums"><div><b>${M.rpShort(sm.total)}</b><span>keluar bulan ini</span></div><div><b>${M.rpShort(sm.todayN)}</b><span>hari ini</span></div>
      ${sm.income ? `<div><b class="in">+${M.rpShort(sm.income)}</b><span>uang masuk</span></div>` : ''}</div>
    ${money.budget ? `<div class="bbar sm ${over ? 'over' : ''}"><i style="width:${pct * 100}%"></i><em style="left:${(sm.passed / sm.days) * 100}%"></em></div>
      <p class="hm-note">${over ? `Lewat anggaran <b class="neg">${M.rpShort(sm.total - money.budget)}</b>` : `Sisa <b>${M.rpShort(sm.left)}</b>, aman <b>${M.rpShort(sm.safeDaily)}</b> per hari`}</p>` : ''}
    ${top.length ? `<div class="hm-cats">${top.map(([k, v]) => `<div><span>${M.CATS[k].e} ${M.CATS[k].l}</span><b>${M.rpShort(v)}</b><i><em style="width:${(v / top[0][1]) * 100}%;background:${M.CATS[k].c}"></em></i></div>`).join('')}</div>` : ''}
    <ul class="hm-last">${last.map((x) => `<li><span>${M.CATS[x.cat]?.e || '🌀'}</span><b>${esc(x.note || M.CATS[x.cat]?.l)}</b><small>${x.date === today() ? (x.t || 'hari ini') : dueLabel(x.date)}</small><em class="${x.cat === 'masuk' ? 'in' : ''}">${x.cat === 'masuk' ? '+' : '-'}${M.rpShort(x.amount)}</em></li>`).join('')}</ul>
    ${quick}`;
}

function renderMoney() {
  const mk = M.monthOf(ui.moneyMonth);
  const money = S.data.money;
  const sm = M.summary(money.items, mk, money.budget);
  const isCur = ui.moneyMonth === 0;
  const prev = M.summary(money.items, M.monthOf(ui.moneyMonth - 1));
  const pct = money.budget ? Math.min(1, sm.total / money.budget) : 0;
  const pace = sm.days ? sm.passed / sm.days : 0;
  const over = money.budget && sm.total > money.budget;
  const mood = over ? 'worried' : money.budget && pct > pace + 0.1 ? 'worried' : 'happy';
  const line = !sm.list.length ? (isCur ? 'Belum ada catatan bulan ini. Ketik pengeluaran pertamamu di bawah, misalnya "nasi padang 15rb".' : 'Tidak ada catatan di bulan ini.')
    : over ? `Pengeluaran bulan ini sudah lewat anggaran ${M.rpShort(sm.total - money.budget)}. Coba rem dulu jajannya, ya.`
    : money.budget && isCur ? `Sudah keluar ${M.rpShort(sm.total)}. Biar aman sampai akhir bulan, jatahmu sekitar ${M.rpShort(sm.safeDaily)} per hari.`
    : prev.total && isCur ? `Sudah keluar ${M.rpShort(sm.total)}. Bulan lalu totalnya ${M.rpShort(prev.total)}.`
    : `Total pengeluaran ${M.rpShort(sm.total)}, rata-rata ${M.rpShort(sm.avg)} per hari.`;
  const maxD = Math.max(1, ...sm.perDay);
  const daily = money.budget ? money.budget / sm.days : 0;
  const catMax = Math.max(1, ...sm.byCat.map((x) => x[1]));
  let items = sm.list.slice().sort((a, b) => (b.date + (b.t || '')).localeCompare(a.date + (a.t || '')));
  if (ui.moneyCat) items = items.filter((x) => x.cat === ui.moneyCat);
  const byDay = [];
  for (const x of items) { const g = byDay[byDay.length - 1]; if (g && g[0] === x.date) g[1].push(x); else byDay.push([x.date, [x]]); }
  const catSel = ui.moneyPick || '';

  return `
  <div class="page-head"><h1>Dompet</h1><span class="sp"></span>
    <div class="monthnav"><button class="icon-btn" data-act="m-month" data-d="-1" aria-label="Bulan sebelumnya">${icon('chevL', 18)}</button>
      <b>${M.monthName(mk)}</b>
      <button class="icon-btn" data-act="m-month" data-d="1" aria-label="Bulan berikutnya" ${isCur ? 'disabled' : ''}>${icon('chevR', 18)}</button></div>
  </div>
  <header class="hero compact">${klepiSVG(mood, { size: 96 })}<div><div class="bubble" style="margin:0">${esc(line)}</div></div></header>

  ${isCur ? `<form class="quick sheet big mquick" data-mform>
    <span class="qi">${icon('wallet', 18)}</span>
    <input name="t" placeholder="Ketik bebas: nasi padang 15rb, bensin 20k, +500rb kiriman" autocomplete="off" aria-label="Catat pengeluaran" data-mq>
    <button class="btn" aria-label="Catat">${icon('plus', 18)}</button>
    <div class="qprev" aria-live="polite"></div>
    <div class="mcats" role="group" aria-label="Kategori">${M.OUT_CATS.map((k) => `<button type="button" class="mcat ${catSel === k ? 'on' : ''}" data-act="m-pick" data-c="${k}" title="${M.CATS[k].l}">${M.CATS[k].e}<span>${M.CATS[k].l}</span></button>`).join('')}</div>
  </form>
  <p class="sub hint">Klepi menebak kategorinya sendiri. Bisa juga pakai <b>#transport</b>, tulis <b>kemarin</b>, atau awali dengan <b>+</b> untuk uang masuk.</p>` : ''}

  <div class="facts sheet mfacts">
    <div><b>${M.rpShort(sm.total)}</b><span>keluar ${isCur ? 'bulan ini' : ''}</span></div>
    ${isCur ? `<div><b>${M.rpShort(sm.todayN)}</b><span>hari ini</span></div>` : `<div><b>${sm.list.filter((x) => x.cat !== 'masuk').length}</b><span>catatan</span></div>`}
    <div><b>${M.rpShort(sm.avg)}</b><span>rata-rata per hari</span></div>
    <div><b class="${sm.income ? 'in' : ''}">${sm.income ? `+${M.rpShort(sm.income)}` : M.rpShort(0)}</b><span>uang masuk${sm.income ? (sm.income >= sm.total ? `, sisa ${M.rpShort(sm.income - sm.total)}` : `, kurang ${M.rpShort(sm.total - sm.income)}`) : ''}</span></div>
  </div>

  <section class="sheet budget ${over ? 'over' : ''}">
    <div class="h2row"><h2>Anggaran bulanan</h2><button class="btn soft" data-act="m-budget">${money.budget ? 'Ubah' : 'Atur anggaran'}</button></div>
    ${money.budget ? `<div class="bbar"><i style="width:${pct * 100}%"></i>${isCur ? `<em style="left:${pace * 100}%" title="Batas wajar hari ini"></em>` : ''}</div>
      <div class="bnums"><span><b>${M.rp(sm.total)}</b> dari ${M.rp(money.budget)}</span>
      <span>${over ? `<b class="neg">lewat ${M.rp(-sm.left)}</b>` : `sisa <b>${M.rp(sm.left)}</b>${isCur ? `, aman ${M.rpShort(sm.safeDaily)}/hari` : ''}`}</span></div>`
    : '<p class="sub" style="margin:0">Pasang anggaran supaya Klepi bisa bilang kalau jajanmu mulai kebablasan.</p>'}
  </section>

  <div class="grid-2">
    <section class="sheet"><h2>Per hari <span class="sub">${money.budget ? 'garis putus = jatah harian' : ''}</span></h2>
      <div class="mbars" style="--n:${sm.days}">${daily ? `<span class="mline" style="bottom:${Math.min(100, (daily / maxD) * 100)}%"></span>` : ''}
      ${sm.perDay.map((v, i) => `<div class="mb ${isCur && i + 1 === sm.passed ? 'today' : ''} ${daily && v > daily ? 'hi' : ''}" title="${i + 1}: ${M.rp(v)}"><i style="height:${(v / maxD) * 100}%"></i>${(i + 1) % 5 === 0 || i === 0 ? `<span>${i + 1}</span>` : ''}</div>`).join('')}</div>
    </section>
    <section class="sheet"><h2>Per kategori</h2>
      ${sm.byCat.length ? sm.byCat.map(([k, v]) => `<button class="mcrow ${ui.moneyCat === k ? 'on' : ''}" data-act="m-filter" data-c="${k}">
        <span class="em">${M.CATS[k].e}</span><span class="nm">${M.CATS[k].l}</span>
        <span class="bar"><i style="width:${(v / catMax) * 100}%;background:${M.CATS[k].c}"></i></span>
        <b>${M.rpShort(v)}</b><small>${Math.round((v / sm.total) * 100)}%</small></button>`).join('')
      : '<div class="empty">Belum ada pengeluaran.</div>'}
    </section>
  </div>

  <section class="sheet mhist">
    <div class="h2row"><h2>Riwayat ${ui.moneyCat ? `<span class="tag">${M.CATS[ui.moneyCat].e} ${M.CATS[ui.moneyCat].l} <button class="x" data-act="m-filter" data-c="${ui.moneyCat}" aria-label="Hapus saringan">${icon('x', 12)}</button></span>` : ''}</h2></div>
    ${byDay.length ? byDay.map(([d, xs]) => {
      const out = xs.filter((x) => x.cat !== 'masuk').reduce((a, x) => a + x.amount, 0);
      return `<div class="mday"><div class="mday-h"><b>${d === today() ? 'Hari ini' : fmtLong(parseISO(d))}</b><span>${out ? `-${M.rp(out)}` : ''}</span></div>
        <ul>${xs.map((x) => `<li><button data-act="m-edit" data-id="${x.id}">
          <span class="em" style="--c:${M.CATS[x.cat]?.c || '#999'}">${M.CATS[x.cat]?.e || '🌀'}</span>
          <span class="nt"><b>${esc(x.note || M.CATS[x.cat]?.l || 'Pengeluaran')}</b><small>${M.CATS[x.cat]?.l || ''}${x.t ? `, ${x.t}` : ''}</small></span>
          <b class="amt ${x.cat === 'masuk' ? 'in' : ''}">${x.cat === 'masuk' ? '+' : '-'}${M.rp(x.amount)}</b></button></li>`).join('')}</ul></div>`;
    }).join('') : `<div class="empty">${klepiMini('happy', 34)}<span>Belum ada catatan${ui.moneyCat ? ' di kategori ini' : ''}.</span></div>`}
  </section>`;
}
function moneyForm(x) {
  const isNew = !x;
  x ||= { amount: '', note: '', cat: 'makan', date: today() };
  openForm({
    title: isNew ? 'Catat pengeluaran' : 'Ubah catatan',
    body: `<div class="two">${inp('amount', 'Jumlah (Rp)', x.amount, 'type="number" min="1" step="1" required')}${inp('date', 'Tanggal', x.date, 'type="date" required')}</div>
      ${inp('note', 'Untuk apa?', x.note, 'autocomplete="off" placeholder="nasi padang"')}
      <label>Kategori<select class="field" name="cat">${Object.keys(M.CATS).map((k) => `<option value="${k}" ${k === x.cat ? 'selected' : ''}>${M.CATS[k].e} ${M.CATS[k].l}</option>`).join('')}</select></label>`,
    onSave: (f) => {
      const v = { amount: Math.round(+f.amount) || 0, note: f.note.trim(), cat: f.cat, date: f.date || today() };
      if (!v.amount) return false;
      if (isNew) S.data.money.items.push({ id: uid(), t: '', ...v }); else Object.assign(x, v);
      S.save(); toast('Catatan disimpan');
    },
    onDelete: isNew ? null : () => { S.data.money.items = S.data.money.items.filter((y) => y !== x); S.save(); toast('Catatan dihapus'); },
  });
}
function budgetForm() {
  openForm({
    title: 'Anggaran bulanan',
    body: `${inp('budget', 'Berapa batas pengeluaranmu sebulan? (Rp)', S.data.money.budget || '', 'type="number" min="0" step="1000" placeholder="1500000"')}
      <p class="sub" style="margin:0">Isi 0 kalau tidak mau pakai anggaran. Klepi akan menghitung jatah aman per hari dari sisa anggaran.</p>`,
    onSave: (f) => { S.data.money.budget = Math.max(0, Math.round(+f.budget) || 0); S.save(); toast('Anggaran disimpan'); },
  });
}
view.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-mform]');
  if (!f) return;
  e.preventDefault();
  const v = f.t.value.trim();
  if (!v) return;
  const r = M.parseMoney(v);
  if (!r.amount) { toast('Tulis jumlahnya juga, misalnya 15rb'); return; }
  if (ui.moneyPick && !r.income) r.cat = ui.moneyPick;
  const now = new Date();
  S.data.money.items.push({ id: uid(), amount: r.amount, note: r.note, cat: r.cat, date: r.date, t: r.date === today() ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : '' });
  ui.moneyPick = null;
  S.save(); render();
  toast(`${M.CATS[r.cat].e} ${r.income ? '+' : '-'}${M.rp(r.amount)} tercatat`);
  setTimeout(() => view.querySelector('[data-mq]')?.focus(), 0);
});
document.addEventListener('input', (e) => {
  if (!e.target.matches('[data-mq]')) return;
  const v = e.target.value.trim();
  const box = e.target.form.querySelector('.qprev');
  if (!v) { box.innerHTML = ''; return; }
  const r = M.parseMoney(v);
  const cat = ui.moneyPick && !r.income ? ui.moneyPick : r.cat;
  box.innerHTML = `${r.amount ? `<span class="tag ${r.income ? 'ok' : ''}">${r.income ? '+' : ''}${M.rp(r.amount)}</span>` : '<span class="tag late">jumlah belum ada</span>'}
    <span class="tag">${M.CATS[cat].e} ${M.CATS[cat].l}</span>${r.date !== today() ? `<span class="tag today">${dueLabel(r.date)}</span>` : ''}`;
});

/* ---------------- GitHub ---------------- */
let gh = null; // {user, hasToken, data, fetchedAt, error}
let ghBusy = false;
let ghEdit = false;
const ago = (s) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(s).getTime()) / 60000));
  if (m < 1) return 'baru saja';
  if (m < 60) return `${m} menit lalu`;
  if (m < 1440) return `${Math.round(m / 60)} jam lalu`;
  const d = Math.round(m / 1440);
  return d < 30 ? `${d} hari lalu` : fmtShort(new Date(s));
};
const GH_IC = { push: 'commit', pr: 'pr', create: 'git', issue: 'alert', star: 'star' };
async function ghLoad(fetch = false) {
  if (!S.isApp) return;
  try {
    gh = await S.call('github_status');
    const stale = !gh.fetchedAt || Date.now() / 1000 - gh.fetchedAt > 20 * 60;
    if (gh.user && (fetch || stale) && !ghBusy) {
      ghBusy = true; if (page === 'stats') render();
      try { gh = await S.call('github_fetch'); } catch (e) { gh.error = String(e); }
      ghBusy = false;
    }
  } catch (e) { console.error(e); ghBusy = false; }
  if (page === 'stats') render();
}
function ghStats(days) {
  const t = today();
  const past = days.filter((d) => d.d <= t);
  let streak = 0;
  for (let i = past.length - 1; i >= 0; i--) {
    if (past[i].c > 0) streak++;
    else if (past[i].d === t) continue; // hari ini belum commit: streak masih aman
    else break;
  }
  const wk = iso(addDays(new Date(), -6));
  return { streak, week: past.filter((d) => d.d >= wk).reduce((a, d) => a + d.c, 0), todayN: past.find((d) => d.d === t)?.c || 0 };
}
function ghCard() {
  if (!S.isApp && !gh) return '<h2>Aktivitas GitHub</h2><div class="empty">Tersedia di aplikasi desktop.</div>';
  if (!gh) { ghLoad(); return `<h2>${icon('git', 20)} Aktivitas GitHub</h2><div class="empty">Memuat...</div>`; }
  if (!gh.user || ghEdit) {
    return `<div class="h2row"><h2>${icon('git', 20)} Aktivitas GitHub</h2></div>
    <p class="sub">Lihat commit, push, dan grafik kontribusimu di sini. Cukup isi username, tidak perlu login.</p>
    <form class="gh-form" data-gh-form>
      <label class="gh-user"><span>github.com/</span><input class="field" name="user" value="${esc(gh.user || '')}" placeholder="username" autocomplete="off" spellcheck="false" required></label>
      <details ${gh.hasToken ? 'open' : ''}><summary>Ikut hitung repo privat (opsional)</summary>
        <p class="sub">Buat token di GitHub: Settings, Developer settings, Personal access tokens, Fine-grained, cukup akses baca. Token disimpan hanya di laptop ini.</p>
        <input class="field" name="token" type="password" placeholder="${gh.hasToken ? 'Token sudah tersimpan. Isi untuk mengganti.' : 'github_pat_...'}" autocomplete="off">
        ${gh.hasToken ? '<label class="gh-clear"><input type="checkbox" name="cleartok"> Hapus token yang tersimpan</label>' : ''}</details>
      <div class="gh-actions">${ghEdit && gh.user ? '<button type="button" class="btn ghost" data-gh="cancel">Batal</button>' : ''}<button class="btn">Sambungkan</button></div>
    </form>`;
  }
  const d = gh.data || {};
  const days = (d.days || []).slice(-16 * 7);
  // ratakan ke awal minggu (Senin) supaya baris = hari
  const lead = days.length ? dow(parseISO(days[0].d)) : 0;
  const st = ghStats(d.days || []);
  const ev = (d.events || []).slice(0, 6);
  const list = ev.length ? ev : (d.commits || []).slice(0, 6).map((c) => ({ kind: 'push', text: c.msg, repo: c.repo, date: c.date, url: c.url }));
  return `<div class="h2row"><h2>${icon('git', 20)} GitHub <span class="sub">@${esc(gh.user)}</span></h2>
      <span class="gh-tools"><button class="icon-btn" data-gh="refresh" title="Muat ulang" ${ghBusy ? 'disabled' : ''}>${icon('reset', 17)}</button>
      <button class="icon-btn" data-gh="edit" title="Ganti akun">${icon('edit', 17)}</button></span></div>
    ${gh.error ? `<p class="gh-err">${icon('alert', 15)}${esc(gh.error)}</p>` : ''}
    ${!d.days && ghBusy ? '<div class="empty">Mengambil data dari GitHub...</div>' : ''}
    ${d.days ? `<div class="gh-facts">
      <div><b>${fmtNum(d.total || 0)}</b><span>kontribusi setahun</span></div>
      <div><b>${st.week}</b><span>7 hari terakhir</span></div>
      <div><b>${st.streak}</b><span>hari beruntun</span></div></div>
    <div class="heat gh-heat">
      <div class="heat-days">${HARI3.map((h, i) => `<span>${i % 2 === 0 ? h : ''}</span>`).join('')}</div>
      <div class="heat-grid">${'<i class="fut"></i>'.repeat(lead)}${days.map((x) => `<i class="${x.d > today() ? 'fut' : ''}" style="--v:${x.l / 4}" title="${fmtShort(parseISO(x.d))}: ${x.c} kontribusi"></i>`).join('')}</div>
    </div>` : ''}
    ${list.length ? `<h3 class="gh-h">Terbaru</h3><ul class="gh-list">${list.map((x) => `<li><button data-open="${esc(x.url || `https://github.com/${x.repo}`)}" title="Buka di GitHub">
      <span class="gh-ic k-${x.kind}">${icon(GH_IC[x.kind] || 'git', 15)}</span>
      <span class="gh-t"><b>${esc(x.text)}</b><small>${esc(x.repo)}${x.kind === 'push' && x.count > 1 ? `, ${x.count} commit` : ''}</small></span>
      <time>${ago(x.date)}</time></button></li>`).join('')}</ul>` : d.days ? '<p class="sub">Belum ada aktivitas publik terbaru.</p>' : ''}
    <p class="sub gh-foot">${gh.fetchedAt ? `Diperbarui ${ago(gh.fetchedAt * 1000)}` : ''}${ghBusy ? ', memuat...' : ''}</p>`;
}
view.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-gh-form]');
  if (!f) return;
  e.preventDefault();
  const user = f.user.value.trim();
  const tok = f.token.value.trim();
  if (!user) return;
  gh = await S.call('github_set', { user, token: tok || (f.cleartok?.checked ? '' : null) });
  ghEdit = false;
  await ghLoad(true);
});
view.addEventListener('click', (e) => {
  const b = e.target.closest('[data-gh]');
  if (!b) return;
  if (b.dataset.gh === 'refresh') ghLoad(true);
  if (b.dataset.gh === 'edit') { ghEdit = true; render(); }
  if (b.dataset.gh === 'cancel') { ghEdit = false; render(); }
});

/* ---------------- Cari cepat (Ctrl+K) ---------------- */
const sdlg = document.createElement('dialog');
sdlg.id = 'search';
sdlg.innerHTML = `<div class="sbox">${icon('search', 20)}<input placeholder="Cari tugas, agenda, target..." aria-label="Cari"><kbd>Esc</kbd></div><ul class="sres"></ul>`;
document.body.appendChild(sdlg);
const sIn = sdlg.querySelector('input');
const sRes = sdlg.querySelector('.sres');
let sSel = 0;
const KIND = { task: ['Tugas', 'tasks'], event: ['Agenda', 'calendar'], goal: ['Target', 'target'], habit: ['Kebiasaan', 'flame'] };
function paintSearch() {
  const res = S.search(sIn.value);
  sSel = Math.min(sSel, Math.max(0, res.length - 1));
  sRes.innerHTML = res.length ? res.map((r, i) => `<li><button data-i="${i}" class="${i === sSel ? 'sel' : ''} ${r.kind === 'task' && r.x.done ? 'done' : ''}">${icon(KIND[r.kind][1], 17)}
      <span class="t">${esc(r.x.title)}</span><span class="tag">${r.kind === 'task' && r.x.due ? dueLabel(r.x.due) : r.kind === 'event' ? (r.x.repeat === 'weekly' ? `Tiap ${HARI[r.x.dow]}` : dueLabel(r.x.date)) : KIND[r.kind][0]}</span></button></li>`).join('')
    : sIn.value.trim() ? `<li class="none">Tidak ada yang cocok. Tekan Enter untuk menjadikannya tugas baru.</li>` : `<li class="none">Ketik untuk mencari. Panah atas/bawah untuk memilih.</li>`;
  sRes._res = res;
}
function pickSearch(i) {
  const r = sRes._res?.[i];
  sdlg.close();
  if (!r) return;
  if (r.kind === 'task') (S.isClass(r.x) ? openDrawer(r.x) : taskForm(r.x));
  else if (r.kind === 'event') eventForm(r.x);
  else if (r.kind === 'goal') goalForm(r.x);
  else habitForm(r.x);
}
function openSearch() { if (moreOpen) { moreOpen = false; renderNav(); } sIn.value = ''; sSel = 0; paintSearch(); sdlg.showModal(); sIn.focus(); }
sIn.addEventListener('input', () => { sSel = 0; paintSearch(); });
sIn.addEventListener('keydown', (e) => {
  const n = sRes._res?.length || 0;
  if (e.key === 'ArrowDown') { e.preventDefault(); sSel = (sSel + 1) % Math.max(1, n); paintSearch(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); sSel = (sSel - 1 + n) % Math.max(1, n); paintSearch(); }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (n) pickSearch(sSel);
    else if (sIn.value.trim()) {
      const r = parseQuick(sIn.value);
      S.data.tasks.push({ id: uid(), title: r.title || sIn.value.trim(), due: r.due || today(), time: r.time, priority: r.priority, label: r.label, repeat: r.repeat, notes: '', subtasks: [], done: false });
      S.save(); sdlg.close(); render(); toast('Tugas ditambahkan');
    }
  }
});
sRes.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) pickSearch(+b.dataset.i); });
sdlg.addEventListener('click', (e) => { if (e.target === sdlg) sdlg.close(); });

/* ---------------- Fokus (pomodoro) ---------------- */
const timer = { mode: 'fokus', left: null, running: false, iv: null, taskId: '' };
const totalSec = () => (timer.mode === 'fokus' ? S.data.settings.focusMin : S.data.settings.breakMin) * 60;

function renderFocus() {
  if (timer.left == null) timer.left = totalSec();
  const sessions = S.data.focusLog[today()] || 0;
  return `
  <div class="page-head"><h1>Fokus</h1><span class="sp"></span>
    <div class="seg" role="group" aria-label="Mode">
      <button data-act="focus-mode" data-m="fokus" aria-pressed="${timer.mode === 'fokus'}">Fokus ${S.data.settings.focusMin}m</button>
      <button data-act="focus-mode" data-m="istirahat" aria-pressed="${timer.mode === 'istirahat'}">Istirahat ${S.data.settings.breakMin}m</button>
    </div></div>
  <div class="focus-wrap">
    <div class="ring">
      <svg class="track" viewBox="0 0 300 300"><circle cx="150" cy="150" r="136" fill="none" stroke="var(--gula-soft)" stroke-width="14"/>
        <circle id="ringFg" cx="150" cy="150" r="136" fill="none" stroke="${timer.mode === 'fokus' ? 'var(--pandan)' : 'var(--pisang)'}" stroke-width="14" stroke-linecap="round" stroke-dasharray="854.5" stroke-dashoffset="0"/></svg>
      <div class="center">${klepiSVG(timer.running ? (timer.mode === 'fokus' ? 'focus' : 'sleepy') : 'happy', { size: 110, leaf: false })}<div class="time" id="ringTime">25:00</div></div>
    </div>
    <div class="focus-ctrl">
      <button class="btn" data-act="focus-toggle" style="padding:12px 26px;font-size:17px">${icon(timer.running ? 'pause' : 'play', 18)}${timer.running ? 'Jeda' : 'Mulai'}</button>
      <button class="btn ghost" data-act="focus-reset">${icon('reset', 18)}Ulang</button>
    </div>
    <label class="ftask">Sedang mengerjakan
      <select class="field" data-focus-task>
        <option value="">Bebas, tanpa tugas khusus</option>
        ${S.data.tasks.filter((t) => !t.done && (!t.due || t.due <= iso(addDays(new Date(), 2)))).sort(S.taskSort).map((t) => `<option value="${t.id}" ${timer.taskId === t.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}
      </select></label>
    <p class="sub">Sesi fokus hari ini: <b>${sessions}</b></p>
    <div class="done-dots">${'<i></i>'.repeat(Math.min(sessions, 24))}</div>
  </div>`;
}

function paintTimer() {
  const el = $('#ringTime'); if (!el) return;
  const l = Math.max(0, timer.left);
  el.textContent = `${pad(Math.floor(l / 60))}:${pad(l % 60)}`;
  $('#ringFg').setAttribute('stroke-dashoffset', String(854.5 * (1 - l / totalSec())));
  document.title = timer.running ? `${el.textContent} · Klepi` : 'Klepi';
}

function tick() {
  timer.left--;
  if (timer.left <= 0) {
    clearInterval(timer.iv); timer.running = false;
    if (timer.mode === 'fokus') {
      const t = today(); S.data.focusLog[t] = (S.data.focusLog[t] || 0) + 1;
      const tk = S.data.tasks.find((x) => x.id === timer.taskId);
      if (tk) tk.focus = (tk.focus || 0) + 1;
      S.save();
      S.call('notify', { title: 'Sesi fokus selesai 🎉', body: tk ? `${tk.focus} sesi untuk "${tk.title}". Istirahat sebentar dulu ya.` : 'Waktunya istirahat sebentar. Regangkan badan dulu ya.' });
      timer.mode = 'istirahat';
    } else {
      S.call('notify', { title: 'Istirahat selesai', body: 'Siap lanjut fokus lagi?' });
      timer.mode = 'fokus';
    }
    timer.left = totalSec();
    if (page === 'focus') render();
    return;
  }
  if (page === 'focus') paintTimer();
}

/* ---------------- Pengaturan ---------------- */
let widgetState = {};
let gstat = null;
let gbusy = '';
let autostart = false;
const WIDGETS = [['tasks', 'Tugas hari ini', 'Centang tugas langsung dari desktop'], ['schedule', 'Jadwal berikutnya', 'Agenda terdekat dan sisa hari ini'], ['goals', 'Target & kebiasaan', 'Progres target dan centang kebiasaan']];

function renderSettings() {
  const s = S.data.settings;
  const sw = (act, on, extra = '') => `<button class="switch" role="switch" aria-checked="${on}" data-act="${act}" ${extra}></button>`;
  return `
  <div class="page-head"><h1>Pengaturan</h1></div>
  <div class="set">
    <section><h2>Kamu</h2>
      <div class="srow"><div><b>Nama panggilan</b><span class="sub">Supaya Klepi bisa menyapamu</span></div>
        <input class="field" data-set="name" value="${esc(s.name)}" placeholder="misal: Tama" style="width:180px"></div>
      <div class="srow"><div><b>Tema</b></div>
        <div class="seg">${[['auto', 'Ikuti sistem'], ['light', 'Terang'], ['dark', 'Gelap']].map(([k, l]) => `<button data-act="theme" data-v="${k}" aria-pressed="${s.theme === k}">${l}</button>`).join('')}</div></div>
    </section>
    ${MOBILE ? '' : `<section><h2>${icon('widget')}Widget desktop</h2>
      ${S.isApp ? '' : '<p class="sub">Widget hanya tersedia di aplikasi desktop. Ini mode pratinjau browser.</p>'}
      ${WIDGETS.map(([k, l, d]) => `<div class="srow"><div><b>${l}</b><span class="sub">${d}</span></div>${sw('widget', !!widgetState[k]?.open, `data-k="${k}"`)}</div>`).join('')}
      <p class="sub" style="margin:8px 0 0">Geser widget lewat bagian atasnya. Ikon pin membuatnya selalu di atas jendela lain; tanpa pin, widget menempel di desktop.</p>
    </section>`}
    ${cloudSection()}
    ${googleSection()}
    <section><h2>${icon('bell')}Pengingat & startup</h2>
      <div class="srow"><div><b>Ingatkan sebelum agenda</b><span class="sub">Untuk agenda dan tugas yang punya jam. Tetap jalan walau ${MOBILE ? 'aplikasi ditutup' : 'jendela utama ditutup'}</span></div>
        <select class="field" data-set="notifyBefore">${[0, 5, 10, 15, 30, 60].map((v) => `<option value="${v}" ${s.notifyBefore == v ? 'selected' : ''}>${v ? `${v} menit` : 'Mati'}</option>`).join('')}</select></div>
      <div class="srow"><div><b>Ringkasan pagi</b><span class="sub">Notifikasi jam 07.00 berisi tugas dan agenda hari ini</span></div>${sw('morning', s.morning !== false)}</div>
      ${MOBILE ? '' : `<div class="srow"><div><b>Jalankan saat komputer menyala</b><span class="sub">Langsung tampilkan widget tanpa membuka jendela utama</span></div>${sw('autostart', autostart)}</div>`}
      <div class="srow"><div><b>Durasi fokus / istirahat</b></div>
        <input class="field" type="number" min="5" max="120" data-set="focusMin" value="${s.focusMin}" style="width:80px" aria-label="Menit fokus">
        <input class="field" type="number" min="1" max="60" data-set="breakMin" value="${s.breakMin}" style="width:80px" aria-label="Menit istirahat"></div>
    </section>
    <section><h2>Data</h2>
      <div class="srow"><div><b>Cadangkan data</b><span class="sub">Simpan salinan JSON ke folder ${MOBILE ? 'Download di HP' : 'Dokumen'}</span></div><button class="btn soft" data-act="export">Ekspor</button></div>
      <div class="srow"><div><b>Pulihkan dari cadangan</b><span class="sub">Menimpa data yang sekarang</span></div>
        <label class="btn ghost">Impor<input type="file" accept=".json,application/json" data-act="import" hidden></label></div>
      ${S.hasSamples() ? `<div class="srow"><div><b>Hapus isian contoh</b></div><button class="btn danger" data-act="clear-samples">Hapus contoh</button></div>` : ''}
    </section>
    <p class="sub" style="display:flex;align-items:center;gap:10px">${klepiMini('happy', 28)} Klepi ${MOBILE ? '1.5.1 untuk HP. Data tersimpan di HP-mu sendiri' : '1.5.1. Data tersimpan di komputermu sendiri'}${gstat?.cloud?.enabled ? ', dengan salinan di Google Drive-mu untuk sinkron' : ', tidak dikirim ke mana pun'}.</p>
  </div>`;
}

const DRIVE_API = 'https://console.cloud.google.com/apis/library/drive.googleapis.com';
const GAUDIENCE = 'https://console.cloud.google.com/auth/audience';
let cloudBusyUI = false;
function cloudSection() {
  if (!S.isApp) return '';
  const g = gstat;
  if (!g) return '';
  const cl = g.cloud || { enabled: false, choices: [] };
  const other = MOBILE ? 'laptop' : 'HP';
  const head = `<section><h2>${icon('repeat')}Sinkron dengan ${other}</h2>`;
  if (!g.accounts.length) {
    return `${head}<p class="sub" style="margin-top:0">Tugas, jadwal, target, kebiasaan, dan Dompet bisa sama persis di HP dan laptop. Caranya: hubungkan akun Google di bagian bawah, di HP dan di laptop dengan akun yang sama. Setelah itu Klepi menyinkronkan sendiri.</p></section>`;
  }
  if (!cl.enabled) {
    return `${head}<p class="sub" style="margin-top:0">Satu langkah lagi supaya data di HP dan laptop selalu sama:</p>
      <ol class="cloud-steps">
        <li>Aktifkan <b>Google Drive API</b> di proyek Google Cloud Klepi. <button class="btn soft small" data-open="${DRIVE_API}">Buka halaman Drive API</button></li>
        <li>Login ulang dengan akun yang sama supaya Klepi boleh menyimpan data di folder tersembunyinya di Drive. <button class="btn small" data-act="g-connect" ${gbusy ? 'disabled' : ''}>${gbusy === 'connect' ? 'Menunggu login...' : 'Login ulang'}</button></li>
      </ol>
      <p class="sub">Lakukan juga di ${other}, pakai akun Google yang sama. Klepi hanya bisa melihat filenya sendiri, bukan isi Drive-mu yang lain.</p>
      ${cl.error ? `<p class="gerr">${esc(cl.error)}</p>` : ''}</section>`;
  }
  const when = cl.last ? `Terakhir sinkron ${esc(cl.last.slice(0, 10) === today() ? cl.last.slice(11) : cl.last)}.` : 'Belum pernah sinkron.';
  return `${head}
    <div class="srow"><div><b>Aktif lewat ${esc(cl.email || 'akun Google')}</b><span class="sub">${when} Otomatis saat dibuka, saat ada perubahan, dan tiap beberapa menit. Di ${other} pakai akun yang sama.</span></div>
      <button class="btn soft small" data-act="cloud-sync" ${cloudBusyUI ? 'disabled' : ''}>${cloudBusyUI ? 'Menyinkronkan...' : 'Sinkronkan sekarang'}</button></div>
    ${cl.choices.length > 1 ? `<div class="srow"><div><b>Akun untuk sinkron</b><span class="sub">Harus sama di HP dan laptop</span></div>
      <select class="field" data-act="cloud-acct">${cl.choices.map((a) => `<option value="${a.id}" ${a.id === cl.acct ? 'selected' : ''}>${esc(a.email || 'Akun Google')}</option>`).join('')}</select></div>` : ''}
    ${cl.error ? `<p class="gerr">${esc(cl.error)}${/Drive API/.test(cl.error) ? ` <button class="btn soft small" data-open="${DRIVE_API}">Aktifkan Drive API</button>` : ''}</p>` : ''}
  </section>`;
}

function googleSection() {
  const g = gstat;
  const steps = `<details class="gsteps"${g?.connected ? '' : ' open'}><summary>Cara menyiapkan (sekali saja, sekitar 10 menit)</summary>
    <ol>
      <li>Buka <a href="#" data-open="https://console.cloud.google.com/projectcreate">console.cloud.google.com</a> dengan akun Google yang dipakai untuk Classroom, lalu buat proyek baru bernama <b>Klepi</b>.</li>
      <li>Aktifkan tiga API: <a href="#" data-open="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">Google Calendar API</a>, <a href="#" data-open="https://console.cloud.google.com/apis/library/classroom.googleapis.com">Google Classroom API</a>, dan <a href="#" data-open="${DRIVE_API}">Google Drive API</a> (klik <b>Enable</b> di masing-masing). Drive dipakai untuk sinkron HP dan laptop.</li>
      <li>Buka <a href="#" data-open="https://console.cloud.google.com/auth/branding">Google Auth Platform</a>, klik <b>Get started</b>. Isi nama aplikasi Klepi dan email kamu, pilih <b>External</b>, lalu selesaikan.</li>
      <li>Di menu <a href="#" data-open="${GAUDIENCE}">Audience</a>, klik <b>Publish app</b> lalu konfirmasi sampai <b>Publishing status</b> tertulis <b>In production</b>. Penting: kalau masih <b>Testing</b>, Google membuat login kedaluwarsa tiap 7 hari dan muncul error "Token has been expired or revoked". Tidak perlu verifikasi Google, cukup status In production.</li>
      <li>Di menu <a href="#" data-open="https://console.cloud.google.com/auth/clients">Clients</a>, klik <b>Create client</b>, pilih jenis <b>Desktop app</b>, beri nama Klepi, lalu <b>Create</b>.</li>
      <li>Salin <b>Client ID</b> dan <b>Client secret</b> yang muncul ke kolom di bawah, lalu klik <b>Hubungkan</b>.${MOBILE ? ' Kalau sudah pernah membuatnya untuk Klepi di laptop, pakai yang sama saja.' : ''}</li>
      <li>Di browser akan muncul peringatan "Google hasn't verified this app". Itu wajar karena aplikasinya buatanmu sendiri: klik <b>Advanced</b>, lalu <b>Go to Klepi</b>, lalu centang semua izin.</li>
    </ol>
    <p class="sub">Akun sekolah/kampus kadang diblokir admin untuk aplikasi pihak ketiga. Kalau login ditolak, pakai cara link iCal di bawah untuk kalendernya.</p></details>`;
  if (!S.isApp) return `<section><h2>${icon('calendar')}Google Calendar & Classroom</h2><p class="sub">Sambungan Google hanya tersedia di aplikasi desktop.</p></section>`;
  if (!g) return '';
  const sw = (act, on, extra = '') => `<button class="switch" role="switch" aria-checked="${on}" data-act="${act}" ${extra}></button>`;
  const ready = g.clientId && g.hasSecret;
  const form = `<div class="gform">
        <label>Client ID<input class="field" id="gId" value="${esc(g.clientId)}" placeholder="12345-abc.apps.googleusercontent.com" autocomplete="off" spellcheck="false"></label>
        <label>Client secret<input class="field" id="gSecret" type="password" placeholder="${g.hasSecret ? 'tersimpan, isi untuk mengganti' : 'GOCSPX-...'}" autocomplete="off" spellcheck="false"></label>
        <button class="btn" data-act="g-connect" ${gbusy ? 'disabled' : ''}>${gbusy === 'connect' ? 'Menunggu login di browser...' : 'Hubungkan akun Google'}</button>
        ${MOBILE ? '<p class="sub">Login dibuka di Chrome. Setelah muncul tulisan "Tersambung!", ketuk tombol Kembali ke Klepi.</p>' : ''}
      </div>`;
  return `<section><h2>${icon('calendar')}Google Calendar & Classroom</h2>
    ${g.accounts.length ? `
      <p class="sub" style="margin-top:0">${g.lastSync ? `Terakhir sinkron ${esc(g.lastSync.slice(11))}: ${esc(g.lastSummary)}. ` : ''}Otomatis tiap 30 menit.
        <button class="btn soft small" data-act="g-sync" ${gbusy ? 'disabled' : ''}>${gbusy === 'sync' ? 'Menyinkronkan...' : 'Sinkronkan sekarang'}</button></p>
      ${g.accounts.map((a) => `<div class="gacct" data-acct="${a.id}">
        <div class="gacct-head">${icon('user', 18)}<b>${esc(a.email || 'Akun Google')}</b><span class="sp"></span>
          <button class="btn danger small" data-act="g-remove" data-acct="${a.id}">Hapus akun</button></div>
        ${a.needsLogin ? `<div class="grelogin">
          <p><b>Perlu masuk ulang.</b> Sesi login akun ini sudah habis atau aksesnya dicabut, jadi Klepi belum bisa mengambil agenda dan tugas terbaru. Data lama dan pilihan kelasmu tetap aman.</p>
          <button class="btn small" data-act="g-relogin" data-acct="${a.id}" ${gbusy ? 'disabled' : ''}>${gbusy === 'relogin' ? 'Menunggu login di browser...' : 'Masuk ulang'}</button>
          <p class="sub">Kalau ini terjadi tiap sekitar 7 hari, aplikasi Klepi di Google Cloud masih berstatus Testing. Ubah ke In production di menu <a href="#" data-open="${GAUDIENCE}">Audience</a> (klik Publish app), lalu masuk ulang sekali lagi.</p>
        </div>` : ''}
        <div class="srow"><div><b>Agenda Google Calendar</b><span class="sub">Masuk ke Jadwal dan kalender kecil</span></div>${sw('g-acct-cal', a.calendar, `data-acct="${a.id}"`)}</div>
        <div class="srow"><div><b>Tugas Google Classroom</b><span class="sub">Masuk ke Tugas, lengkap dengan instruksi, materi, dan status pengumpulan</span></div>${sw('g-acct-cls', a.classroom, `data-acct="${a.id}"`)}</div>
        ${a.classroom && a.courses.length ? `<div class="gcourses"><span class="sub">Kelas yang disinkron (hapus centang kelas yang tidak sengaja kamu ikuti):</span>
          ${a.courses.map((c) => `<label class="gcourse"><input type="checkbox" data-act="g-course" data-acct="${a.id}" data-course="${c.id}" ${a.excluded.includes(c.id) ? '' : 'checked'}>
            <span>${esc(c.name)}${c.section ? ` <small>${esc(c.section)}</small>` : ''}</span></label>`).join('')}</div>` : ''}
      </div>`).join('')}
      ${ready ? `<button class="btn ghost" data-act="g-connect" ${gbusy ? 'disabled' : ''}>${icon('plus', 16)}${gbusy === 'connect' ? 'Menunggu login di browser...' : 'Tambah akun Google lain'}</button>
        <p class="sub">Pakai ini untuk menambahkan akun kampus. Saat login, pilih akun yang benar di halaman Google.</p>` : form}
      <details class="gsteps"><summary>Panduan menyiapkan Google Cloud</summary>${steps.replace(/^<details[^>]*><summary>.*?<\/summary>/, '').replace(/<\/details>$/, '')}</details>`
    : `<p class="sub" style="margin-top:0">Agenda Calendar masuk ke Jadwal, tugas Classroom masuk ke Tugas lengkap dengan instruksi, materi, dan statusnya. Klepi hanya membaca, tidak mengubah apa pun di Google.</p>
      ${steps}${form}`}
    ${g.lastError ? `<p class="gerr">${esc(g.lastError)}</p>` : ''}
    <div class="srow" style="align-items:flex-start"><div><b>Link kalender iCal</b><span class="sub">Cara tanpa login: di Google Calendar buka Setelan kalender, salin "Alamat rahasia dalam format iCal". Satu link per baris.</span>
      <textarea class="field" id="gIcs" rows="2" placeholder="https://calendar.google.com/calendar/ical/.../basic.ics" spellcheck="false">${esc((g.ics || []).join('\n'))}</textarea></div>
      <button class="btn soft" data-act="g-ics">Simpan</button></div>
  </section>`;
}

async function gAcct(id, patch) {
  const a = gstat.accounts.find((x) => x.id === id);
  if (!a) return;
  const o = { acctId: id, calendar: a.calendar, classroom: a.classroom, excluded: a.excluded, ...patch };
  await S.call('google_set_account', o);
  await refreshSystemState();
  gbusy = 'sync'; render();
  try { await S.call('google_sync'); } catch {}
  gbusy = ''; await refreshSystemState();
}

async function refreshSystemState() {
  if (!S.isApp) return;
  try { widgetState = (await S.call('widget_states')) || {}; autostart = !!(await S.call('get_autostart')); gstat = await S.call('google_status'); } catch (e) { console.error(e); }
  if (page === 'settings') render();
  // beri tahu sekali per sesi kalau ada akun Google yang perlu masuk ulang
  const stale = (gstat?.accounts || []).filter((x) => x.needsLogin && !reloginWarned.has(x.id));
  if (stale.length && page !== 'settings') toast(`${stale.map((x) => x.email || 'Akun Google').join(', ')} perlu masuk ulang. Buka Pengaturan.`);
  stale.forEach((x) => reloginWarned.add(x.id));
}
const reloginWarned = new Set();

/* ---------------- Dialog form ---------------- */
function openForm({ title, body, onSave, onDelete }) {
  form.innerHTML = `<h3>${title}</h3>${body}
    <div class="foot">${onDelete ? `<button type="button" class="btn danger" data-dlg="del">${icon('trash', 17)}Hapus</button>` : ''}<span class="sp"></span>
    <button type="button" class="btn ghost" data-dlg="cancel">Batal</button><button class="btn" value="ok">Simpan</button></div>`;
  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    if (onSave(fd) !== false) { dlg.close(); render(); }
  };
  form.onclick = (e) => {
    const b = e.target.closest('[data-dlg]'); if (!b) return;
    if (b.dataset.dlg === 'cancel') dlg.close();
    if (b.dataset.dlg === 'del' && confirmDel()) { onDelete(); dlg.close(); render(); }
  };
  dlg.showModal();
  form.querySelector('input,select')?.focus();
}
const confirmDel = () => true; // hapus langsung; data lain tidak terpengaruh

const inp = (name, label, val = '', attrs = '') => `<label>${label}<input class="field" name="${name}" value="${esc(val)}" ${attrs}></label>`;
const swatches = (cur) => `<label>Warna<div class="swatches">${Object.entries(S.COLORS).map(([k, v]) => `<input type="radio" name="color" value="${k}" ${k === cur ? 'checked' : ''} style="background:${v}" aria-label="${k}">`).join('')}</div></label>`;

function taskForm(t) {
  const isNew = !t;
  t ||= { title: '', due: today(), time: '', priority: 1, label: '', repeat: 'none', notes: '', subtasks: [] };
  const labels = [...new Set(S.data.tasks.map((x) => x.label).filter(Boolean))];
  const subRow = (x = { id: uid(), t: '', done: false }) => `<div class="srow-sub" data-sid="${x.id}">
    <button type="button" class="kcheck ${x.done ? 'on' : ''}" data-subcheck aria-label="Selesai"></button>
    <input class="field" name="sub_${x.id}" value="${esc(x.t)}" placeholder="Langkah kecil..." autocomplete="off">
    <button type="button" class="icon-btn" data-subdel aria-label="Hapus subtugas">${icon('x', 15)}</button></div>`;
  openForm({
    title: isNew ? 'Tugas baru' : 'Detail tugas',
    body: `${inp('title', 'Judul', t.title, 'required autocomplete="off"')}
      <div class="three">${inp('due', 'Tenggat', t.due || '', 'type="date"')}${inp('time', 'Jam (opsional)', t.time || '', 'type="time"')}
      <label>Prioritas<select class="field" name="priority">${['Santai', 'Sedang', 'Penting'].map((l, i) => `<option value="${i}" ${t.priority == i ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="two">${inp('label', 'Label', t.label, 'list="dlgLabels" placeholder="Kuliah, Kerja..."')}
      <label>Ulangi<select class="field" name="repeat">${Object.entries(REPEAT_LABEL).map(([k, l]) => `<option value="${k}" ${t.repeat === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <datalist id="dlgLabels">${labels.map((l) => `<option value="${esc(l)}">`).join('')}</datalist>
      <div class="lbl" id="subBox">Subtugas<div class="subed">${(t.subtasks || []).map(subRow).join('')}</div>
        <button type="button" class="btn ghost small" data-subadd>${icon('plus', 15)}Tambah langkah</button></div>
      ${t.source === 'classroom' ? `<div class="ginfo"><span class="gsrc big">C</span><div>Tugas dari Google Classroom, kelas <b>${esc(t.label)}</b>. Judul dan tenggat mengikuti Classroom, tapi subtugas, catatan, dan prioritas di sini milikmu.
        ${t.desc ? `<p class="gdesc">${esc(t.desc)}</p>` : ''}${t.link ? `<button type="button" class="btn soft small" data-open="${esc(t.link)}">Buka di Classroom</button>` : ''}</div></div>` : ''}
      <label>Catatan<textarea class="field" name="notes" rows="3" placeholder="Link, detail, apa pun yang perlu diingat">${esc(t.notes || '')}</textarea></label>
      ${t.time ? '' : '<p class="sub" style="margin:0">Isi jam supaya Klepi mengingatkanmu lewat notifikasi.</p>'}`,
    onSave: (f) => {
      if (!f.title.trim()) return false;
      const subs = [...form.querySelectorAll('.srow-sub')].map((r) => ({ id: r.dataset.sid, t: r.querySelector('input').value.trim(), done: r.querySelector('.kcheck').classList.contains('on') })).filter((x) => x.t);
      const v = { title: f.title.trim(), due: f.due || null, time: f.time || '', priority: +f.priority, label: f.label.trim(), repeat: f.repeat, notes: f.notes.trim(), subtasks: subs };
      if (isNew) S.data.tasks.push({ id: uid(), done: false, ...v }); else Object.assign(t, v, { sample: false });
      S.save(); toast(isNew ? 'Tugas ditambahkan' : 'Tugas disimpan');
    },
    onDelete: isNew ? null : () => { S.data.tasks = S.data.tasks.filter((x) => x !== t); S.save(); toast('Tugas dihapus'); },
  });
  const ed = form.querySelector('.subed');
  form.querySelector('#subBox').onclick = (e) => {
    if (e.target.closest('[data-subadd]')) { ed.insertAdjacentHTML('beforeend', subRow()); ed.lastElementChild.querySelector('input').focus(); }
    const del = e.target.closest('[data-subdel]'); if (del) del.parentElement.remove();
    const ck = e.target.closest('[data-subcheck]'); if (ck) ck.classList.toggle('on');
  };
}

/* ---------------- Panel detail (Classroom & Calendar) di dalam Klepi ---------------- */
const drawer = document.createElement('dialog');
drawer.id = 'drawer';
document.body.appendChild(drawer);
drawer.addEventListener('click', (e) => { if (e.target === drawer) drawer.close(); });
drawer.addEventListener('close', () => render());

const linkify = (txt) => esc(txt).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]]/g, (u) => `<a href="#" data-open="${u}">${u.length > 60 ? `${u.slice(0, 57)}...` : u}</a>`);
const MAT_IC = { drive: 'file', youtube: 'video', link: 'link', form: 'form' };
const matCard = (m) => `<button class="mat" data-open="${esc(m.url)}" title="${esc(m.title)}">
  <span class="mat-ic">${icon(MAT_IC[m.type] || 'file', 20)}</span><span class="mat-t">${esc(m.title)}</span>
  <small>${{ drive: 'Google Drive', youtube: 'YouTube', link: 'Tautan', form: 'Google Form' }[m.type] || ''}</small></button>`;
const KIND_LBL = { ASSIGNMENT: 'Tugas', SHORT_ANSWER_QUESTION: 'Pertanyaan', MULTIPLE_CHOICE_QUESTION: 'Pertanyaan pilihan ganda' };

function openDrawer(x) {
  if (x.source === 'classroom') drawer.innerHTML = classDetail(x);
  else drawer.innerHTML = eventDetail(x);
  drawer.dataset.id = x.id;
  drawer.showModal();
  drawer.scrollTop = 0;
}

function classDetail(t) {
  const cs = S.classStatus(t);
  const [sl, sc] = STATUS[cs];
  const late = cs === 'missing' ? -daysLeft(t.due) : 0;
  const st = t.subtasks || [];
  return `<div class="dr">
    <header class="dr-head cls"><span class="dr-ic">${icon('school', 22)}</span><div><small>${esc(t.course || t.label)}${t.section ? `, ${esc(t.section)}` : ''}</small>
      <h3>${esc(t.title)}</h3></div><button class="icon-btn" data-dr="close" aria-label="Tutup">${icon('x', 18)}</button></header>
    <div class="dr-status ${sc}">${sl}${cs === 'missing' ? (late > 0 ? `, telat ${late} hari` : ', tenggat sudah lewat') : ''}${t.late && cs === 'returned' ? ', dikumpulkan terlambat' : ''}
      ${t.grade != null ? `<b>Nilai ${fmtNum(t.grade)}${t.points ? ` / ${fmtNum(t.points)}` : ''}</b>` : ''}</div>
    <dl class="dr-facts">
      <div><dt>Tenggat</dt><dd>${t.due ? `${fmtLong(parseISO(t.due))}${t.time ? `, ${t.time}` : ''}` : 'Tanpa tenggat'}</dd></div>
      ${t.points ? `<div><dt>Poin</dt><dd>${fmtNum(t.points)}</dd></div>` : ''}
      ${t.posted ? `<div><dt>Diposting</dt><dd>${fmtLong(parseISO(t.posted))}</dd></div>` : ''}
      ${t.kind && KIND_LBL[t.kind] ? `<div><dt>Jenis</dt><dd>${KIND_LBL[t.kind]}</dd></div>` : ''}
      ${t.accounts?.length > 1 ? `<div><dt>Akun</dt><dd>${t.accounts.map(esc).join(', ')}</dd></div>` : t.account ? `<div><dt>Akun</dt><dd>${esc(t.account)}</dd></div>` : ''}
    </dl>
    ${t.desc ? `<section><h4>Instruksi</h4><div class="dr-desc">${linkify(t.desc)}</div></section>` : '<p class="sub">Dosen tidak menulis instruksi.</p>'}
    ${t.materials?.length ? `<section><h4>Materi dari dosen</h4><div class="mats">${t.materials.map(matCard).join('')}</div></section>` : ''}
    ${t.mine?.length ? `<section><h4>File yang kamu lampirkan</h4><div class="mats">${t.mine.map(matCard).join('')}</div></section>` : ''}
    <section class="dr-mine"><h4>${icon('user', 16)}Catatanku di Klepi</h4>
      <label class="dr-check"><button class="kcheck ${t.done ? 'on' : ''}" data-dr="done" aria-pressed="${!!t.done}" ${t.remoteDone ? 'disabled' : ''}></button>
        <span>Tandai sudah kukerjakan<small>${t.remoteDone ? 'Sudah dikumpulkan di Classroom, jadi otomatis selesai.' : 'Status di Classroom tetap "belum dikumpulkan" sampai kamu mengumpulkannya di sana.'}</small></span></label>
      <div class="dr-subs">${st.map((x) => `<button class="subt ${x.done ? 'on' : ''}" data-dr="sub" data-sub="${x.id}"><i></i>${esc(x.t)}</button>`).join('')}
        <form class="dr-addsub" data-dr-form="sub"><input class="field" placeholder="Tambah langkah kecil, lalu Enter" autocomplete="off"></form></div>
      <textarea class="field" data-dr-notes rows="3" placeholder="Catatan pribadi untuk tugas ini">${esc(t.notes || '')}</textarea>
      <label class="dr-prio">Prioritas <select class="field" data-dr-prio>${['Santai', 'Sedang', 'Penting'].map((l, i) => `<option value="${i}" ${t.priority == i ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </section>
    <footer class="dr-foot">${t.link ? `<button class="btn ghost" data-open="${esc(t.link)}">Kumpulkan di Classroom</button>` : ''}
      <span class="sp"></span><button class="btn" data-dr="close">Selesai</button></footer>
  </div>`;
}

function eventDetail(e) {
  return `<div class="dr">
    <header class="dr-head" style="--c:${colorOf(e.color)}"><span class="dr-ic ev">${icon('calendar', 22)}</span><div><small>${SRC[e.source]}${e.cal ? `, ${esc(e.cal)}` : ''}</small>
      <h3>${esc(e.title)}</h3></div><button class="icon-btn" data-dr="close" aria-label="Tutup">${icon('x', 18)}</button></header>
    <dl class="dr-facts">
      <div><dt>Waktu</dt><dd>${e.date ? fmtLong(parseISO(e.date)) : e.repeat === 'weekly' ? `Tiap ${HARI[e.dow]}` : ''}${e.allDay ? ', sepanjang hari' : `, ${e.start}${e.end ? `–${e.end}` : ''}`}</dd></div>
      ${e.place ? `<div><dt>Tempat</dt><dd>${linkify(e.place)}</dd></div>` : ''}
      ${e.organizer ? `<div><dt>Penyelenggara</dt><dd>${esc(e.organizer)}</dd></div>` : ''}
      ${e.guests ? `<div><dt>Tamu</dt><dd>${e.guests} orang</dd></div>` : ''}
      ${e.account ? `<div><dt>Akun</dt><dd>${esc(e.account)}</dd></div>` : ''}
    </dl>
    ${e.desc ? `<section><h4>Keterangan</h4><div class="dr-desc">${linkify(e.desc)}</div></section>` : ''}
    <p class="sub">Agenda ini dari ${SRC[e.source]}, jadi hanya bisa diubah di sana.</p>
    <footer class="dr-foot">${e.meet ? `<button class="btn" data-open="${esc(e.meet)}">${icon('video', 18)}Gabung Google Meet</button>` : ''}
      <span class="sp"></span><button class="btn ${e.meet ? 'ghost' : ''}" data-dr="close">Tutup</button></footer>
  </div>`;
}

drawer.addEventListener('click', (e) => {
  const b = e.target.closest('[data-dr]');
  if (!b) return;
  const t = S.data.tasks.find((x) => x.id === drawer.dataset.id);
  if (b.dataset.dr === 'close') { drawer.close(); return; }
  if (!t) return;
  if (b.dataset.dr === 'done') {
    t.localDone = !t.localDone; t.done = t.localDone || !!t.remoteDone; t.doneAt = t.done ? today() : null;
    if (t.localDone) burst(b);
  }
  if (b.dataset.dr === 'sub') { const x = t.subtasks.find((y) => y.id === b.dataset.sub); if (x) x.done = !x.done; }
  S.save(); drawer.innerHTML = classDetail(t);
});
drawer.addEventListener('submit', (e) => {
  e.preventDefault();
  const t = S.data.tasks.find((x) => x.id === drawer.dataset.id);
  const inp = e.target.querySelector('input');
  if (!t || !inp.value.trim()) return;
  (t.subtasks ||= []).push({ id: uid(), t: inp.value.trim(), done: false });
  S.save(); drawer.innerHTML = classDetail(t);
  drawer.querySelector('.dr-addsub input')?.focus();
});
drawer.addEventListener('change', (e) => {
  const t = S.data.tasks.find((x) => x.id === drawer.dataset.id);
  if (!t) return;
  if (e.target.matches('[data-dr-notes]')) t.notes = e.target.value.trim();
  if (e.target.matches('[data-dr-prio]')) t.priority = +e.target.value;
  S.save();
});

function eventForm(e, preset = {}) {
  if (e?.source) return openDrawer(e);
  const isNew = !e;
  e ||= { title: '', start: preset.start || '08:00', end: preset.end || '09:00', place: '', color: 'pandan', repeat: 'once', date: preset.date || today(), dow: dow(parseISO(preset.date || today())) };
  const dateVal = e.repeat === 'weekly' ? (preset.date || iso(addDays(new Date(), (e.dow - dow(new Date()) + 7) % 7))) : e.date;
  openForm({
    title: isNew ? 'Agenda baru' : 'Ubah agenda',
    body: `${inp('title', 'Nama agenda', e.title, 'required autocomplete="off"')}
      <div class="two">${inp('start', 'Mulai', e.start, 'type="time" required')}${inp('end', 'Selesai', e.end, 'type="time"')}</div>
      <div class="two">${inp('date', 'Tanggal', dateVal, 'type="date" required')}
      <label>Ulangi<select class="field" name="repeat"><option value="once" ${e.repeat === 'once' ? 'selected' : ''}>Sekali saja</option><option value="weekly" ${e.repeat === 'weekly' ? 'selected' : ''}>Setiap minggu</option></select></label></div>
      ${inp('place', 'Tempat', e.place, 'placeholder="opsional"')}${swatches(e.color)}`,
    onSave: (f) => {
      if (!f.title.trim()) return false;
      if (f.end && toMin(f.end) <= toMin(f.start)) { toast('Jam selesai harus setelah jam mulai'); return false; }
      const v = { title: f.title.trim(), start: f.start, end: f.end, place: f.place.trim(), color: f.color || 'pandan', repeat: f.repeat, date: f.date, dow: dow(parseISO(f.date)) };
      if (isNew) S.data.events.push({ id: uid(), ...v }); else Object.assign(e, v, { sample: false });
      S.save(); toast('Agenda disimpan');
    },
    onDelete: isNew ? null : () => { S.data.events = S.data.events.filter((x) => x !== e); S.save(); toast('Agenda dihapus'); },
  });
}

function goalForm(g) {
  const isNew = !g;
  g ||= { title: '', current: 0, target: 10, unit: '', deadline: '', color: 'gula' };
  openForm({
    title: isNew ? 'Target baru' : 'Ubah target',
    body: `${inp('title', 'Mau mencapai apa?', g.title, 'required autocomplete="off" placeholder="Baca buku"')}
      <div class="two">${inp('current', 'Sekarang', g.current, 'type="number" step="any" min="0"')}${inp('target', 'Target', g.target, 'type="number" step="any" min="0.01" required')}</div>
      <div class="two">${inp('unit', 'Satuan', g.unit, 'placeholder="buku, km, juta"')}${inp('deadline', 'Batas waktu', g.deadline, 'type="date"')}</div>`,
    onSave: (f) => {
      if (!f.title.trim()) return false;
      const v = { title: f.title.trim(), current: +f.current || 0, target: +f.target || 1, unit: f.unit.trim(), deadline: f.deadline };
      if (isNew) S.data.goals.push({ id: uid(), color: 'gula', ...v }); else Object.assign(g, v, { sample: false });
      S.save(); toast('Target disimpan');
    },
    onDelete: isNew ? null : () => { S.data.goals = S.data.goals.filter((x) => x !== g); S.save(); toast('Target dihapus'); },
  });
}

function habitForm(h) {
  const isNew = !h;
  h ||= { title: '', icon: '🌱', log: {} };
  const emo = ['🌱', '💧', '🏃', '📖', '🧘', '🍎', '😴', '✍️', '🎸', '🧹', '💊', '🙏'];
  openForm({
    title: isNew ? 'Kebiasaan baru' : 'Ubah kebiasaan',
    body: `${inp('title', 'Kebiasaan', h.title, 'required autocomplete="off" placeholder="Minum 8 gelas air"')}
      <label>Ikon<div class="swatches" style="flex-wrap:wrap">${emo.map((m) => `<input type="radio" name="icon" value="${m}" ${m === h.icon ? 'checked' : ''} aria-label="${m}" style="background:var(--sheet-2);width:34px;height:34px;display:grid;place-items:center" data-e="${m}">`).join('')}</div></label>`,
    onSave: (f) => {
      if (!f.title.trim()) return false;
      if (isNew) S.data.habits.push({ id: uid(), title: f.title.trim(), icon: f.icon || '🌱', log: {} });
      else Object.assign(h, { title: f.title.trim(), icon: f.icon || h.icon, sample: false });
      S.save(); toast('Kebiasaan disimpan');
    },
    onDelete: isNew ? null : () => { S.data.habits = S.data.habits.filter((x) => x !== h); S.save(); toast('Kebiasaan dihapus'); },
  });
  // tampilkan emoji di atas radio
  form.querySelectorAll('[data-e]').forEach((r) => { r.outerHTML = `<span style="position:relative;display:inline-grid">${r.outerHTML}<span style="position:absolute;inset:0;display:grid;place-items:center;pointer-events:none">${r.dataset.e}</span></span>`; });
}

/* ---------------- event delegation ---------------- */
document.addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]');
  if (!o) return;
  e.preventDefault();
  if (S.isApp) S.call('open_url', { url: o.dataset.open }).catch((err) => toast(String(err)));
  else window.open(o.dataset.open, '_blank', 'noopener');
}, true);

document.addEventListener('click', async (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) { e.preventDefault(); go(nav.dataset.nav); return; }
  const el = e.target.closest('[data-act]');
  if (!el || el.closest('dialog')) return;
  const { act, id } = el.dataset;
  const find = (k) => S.data[k].find((x) => x.id === id);

  switch (act) {
    case 'more': moreOpen = !moreOpen; renderNav(); break;
    case 'more-close': moreOpen = false; renderNav(); break; { const on = S.toggleSub(id, el.dataset.sub); if (on) burst(el.querySelector('i')); setTimeout(render, on ? 200 : 0); break; }
    case 'search': openSearch(); break;
    case 'who': ui.who = el.dataset.w; render(); break;
    case 'cal-m': ui.calMonth = +el.dataset.d === 0 ? 0 : ui.calMonth + +el.dataset.d; if (+el.dataset.d === 0) ui.calDay = null; render(); break;
    case 'cal-day': ui.calDay = el.dataset.date; render(); break;
    case 'morning': S.data.settings.morning = !S.data.settings.morning; S.save(); render(); break;
    case 'm-month': ui.moneyMonth = Math.min(0, ui.moneyMonth + +el.dataset.d); ui.moneyCat = null; render(); break;
    case 'm-pick': ui.moneyPick = ui.moneyPick === el.dataset.c ? null : el.dataset.c; view.querySelectorAll('.mcat').forEach((b) => b.classList.toggle('on', b.dataset.c === ui.moneyPick)); view.querySelector('[data-mq]')?.dispatchEvent(new Event('input', { bubbles: true })); view.querySelector('[data-mq]')?.focus(); break;
    case 'm-filter': ui.moneyCat = ui.moneyCat === el.dataset.c ? null : el.dataset.c; render(); break;
    case 'm-edit': moneyForm(S.data.money.items.find((x) => x.id === id)); break;
    case 'm-budget': budgetForm(); break;
    case 'task-toggle': { const on = S.toggleTask(id); if (on === 'locked') { toast('Tugas ini sudah dikumpulkan di Classroom'); break; } if (on) burst(el); setTimeout(render, on ? 260 : 0); break; }
    case 'task-edit': { const tk = find('tasks'); if (tk && S.isClass(tk)) openDrawer(tk); else taskForm(tk); break; }
    case 'task-new': taskForm(); break;
    case 'task-del': S.data.tasks = S.data.tasks.filter((x) => x.id !== id); S.save(); render(); toast('Tugas dihapus'); break;
    case 'task-filter': ui.taskFilter = el.dataset.f; render(); break;
    case 'habit-toggle': { const on = S.toggleHabit(id); if (on) burst(el.querySelector('.em')); setTimeout(render, on ? 260 : 0); break; }
    case 'habit-day': S.toggleHabit(id, el.dataset.date); render(); break;
    case 'habit-new': habitForm(); break;
    case 'habit-edit': habitForm(find('habits')); break;
    case 'goal-bump': S.bumpGoal(id, +el.dataset.d); render(); break;
    case 'goal-new': goalForm(); break;
    case 'goal-edit': goalForm(find('goals')); break;
    case 'ev-edit': e.stopPropagation(); eventForm(find('events')); break;
    case 'ev-new': eventForm(null, {}); break;
    case 'slot': {
      if (e.target !== el) break;
      const y = e.clientY - el.getBoundingClientRect().top;
      const m = +el.dataset.min + Math.floor((y / +el.dataset.hh) * 2) * 30;
      eventForm(null, { date: el.dataset.date, start: `${pad(Math.floor(m / 60))}:${pad(m % 60)}`, end: `${pad(Math.floor((m + 60) / 60))}:${pad(m % 60)}` });
      break;
    }
    case 'week': ui.weekOffset = +el.dataset.d === 0 ? 0 : ui.weekOffset + +el.dataset.d; render(); break;
    case 'clear-samples': S.clearSamples(); render(); toast('Contoh dihapus. Selamat mulai!'); break;
    case 'theme': S.data.settings.theme = el.dataset.v; S.save(); render(); break;
    case 'widget': {
      const k = el.dataset.k; const open = !widgetState[k]?.open;
      if (!S.isApp) { toast('Widget hanya ada di aplikasi desktop'); break; }
      el.setAttribute('aria-checked', String(open));
      try { await S.call(open ? 'open_widget' : 'close_widget', { kind: k }); }
      catch (err) { toast(`Widget gagal dibuka: ${err}`); }
      await refreshSystemState(); break;
    }
    case 'g-connect': {
      const id = $('#gId')?.value.trim() || gstat.clientId; const sec = $('#gSecret')?.value.trim() || '';
      if (!id) { toast('Isi Client ID dulu'); break; }
      if (!sec && !gstat.hasSecret) { toast('Isi Client secret dulu'); break; }
      gbusy = 'connect'; render(); toast('Lanjutkan login di browser, pilih akun yang benar');
      try { const r = await S.call('google_connect', { clientId: id, clientSecret: sec }); toast(`Tersambung! ${r}`); S.scheduleCloud(300); }
      catch (err) { toast('Belum tersambung, lihat pesan di Pengaturan'); gstat.lastError = String(err); }
      gbusy = ''; await refreshSystemState(); render(); break;
    }
    case 'g-relogin': {
      const a = gstat.accounts.find((x) => x.id === el.dataset.acct);
      if (!a || !gstat.clientId) { toast('Client ID belum tersimpan, isi lagi di panduan Google Cloud'); break; }
      gbusy = 'relogin'; render(); toast(`Lanjutkan login di browser, pilih ${a.email || 'akun yang sama'}`);
      try { await S.call('google_connect', { clientId: gstat.clientId, clientSecret: '', reloginAcct: a.id }); toast(`${a.email || 'Akun'} tersambung lagi`); S.scheduleCloud(300); }
      catch (err) { toast('Belum berhasil masuk ulang, lihat pesan di Pengaturan'); gstat.lastError = String(err); }
      gbusy = ''; await refreshSystemState(); render(); break;
    }
    case 'cloud-sync':
      cloudBusyUI = true; render();
      { const r = await S.cloudSync(); toast(r.ok ? 'Data HP dan laptop sudah sama' : 'Sinkron belum berhasil, lihat pesan di Pengaturan'); }
      cloudBusyUI = false; await refreshSystemState(); break;
    case 'g-sync':
      gbusy = 'sync'; render();
      try { toast(`Sinkron selesai: ${await S.call('google_sync')}`); } catch (err) { toast('Sinkron ada masalah'); }
      gbusy = ''; await refreshSystemState(); break;
    case 'g-remove': {
      const a = gstat.accounts.find((x) => x.id === el.dataset.acct);
      gbusy = 'sync'; render();
      await S.call('google_disconnect', { acctId: el.dataset.acct });
      gbusy = ''; toast(`${a?.email || 'Akun'} dihapus dari Klepi`); await refreshSystemState(); break;
    }
    case 'g-acct-cal': { const a = gstat.accounts.find((x) => x.id === el.dataset.acct); await gAcct(a.id, { calendar: !a.calendar }); break; }
    case 'g-acct-cls': { const a = gstat.accounts.find((x) => x.id === el.dataset.acct); await gAcct(a.id, { classroom: !a.classroom }); break; }
    case 'g-course': {
      const a = gstat.accounts.find((x) => x.id === el.dataset.acct);
      const c = el.dataset.course;
      const ex = el.checked ? a.excluded.filter((x) => x !== c) : [...a.excluded, c];
      await gAcct(a.id, { excluded: ex }); toast(el.checked ? 'Kelas disinkron lagi' : 'Kelas disembunyikan dari Klepi'); break;
    }
    case 'g-ics': {
      await S.call('google_set_ics', { ics: $('#gIcs').value.split(/\s+/).filter(Boolean) });
      toast('Link disimpan, menyinkronkan...');
      try { toast(`Sinkron selesai: ${await S.call('google_sync')}`); } catch (err) { toast('Ada link yang gagal dibaca'); }
      await refreshSystemState(); break;
    }
    case 'autostart':
      if (!S.isApp) { toast('Hanya di aplikasi desktop'); break; }
      try { await S.call('set_autostart', { enabled: !autostart }); } catch (err) { toast('Gagal mengubah startup'); }
      await refreshSystemState(); break;
    case 'export': {
      if (S.isApp) { await S.flush(); const p = await S.call('export_data'); toast(`Tersimpan di ${p}`); }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S.data, null, 2)], { type: 'application/json' })); a.download = `klepi-cadangan-${today()}.json`; a.click(); }
      break;
    }
    case 'focus-toggle':
      if (timer.running) { clearInterval(timer.iv); timer.running = false; }
      else { timer.running = true; timer.iv = setInterval(tick, 1000); }
      render(); break;
    case 'focus-reset': clearInterval(timer.iv); timer.running = false; timer.left = totalSec(); render(); break;
    case 'focus-mode': clearInterval(timer.iv); timer.running = false; timer.mode = el.dataset.m; timer.left = totalSec(); render(); break;
  }
});

document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-form="smart"]');
  if (!f) return;
  e.preventDefault();
  const raw = new FormData(f).get('title') || '';
  const r = parseQuick(raw);
  if (!r.title) { toast('Tulis nama tugasnya dulu'); return; }
  S.data.tasks.push({ id: uid(), title: r.title, due: r.due || f.dataset.due || null, time: r.time, priority: r.priority, label: r.label,
    repeat: r.repeat, notes: '', subtasks: [], done: false });
  S.save(); render();
  toast(`Ditambahkan${r.due || f.dataset.due ? ` untuk ${dueLabel(r.due || f.dataset.due).toLowerCase()}` : ''}`);
  setTimeout(() => view.querySelector('[data-smart]')?.focus(), 0);
});

document.addEventListener('input', (e) => {
  if (!e.target.matches('[data-smart]')) return;
  const f = e.target.form;
  const v = e.target.value.trim();
  f.querySelector('.qprev').innerHTML = v ? previewChips(parseQuick(v), f.dataset.due) : '';
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.matches('[data-focus-task]')) { timer.taskId = el.value; return; }
  if (el.dataset.act === 'cloud-acct') {
    S.call('cloud_set_account', { acctId: el.value }).then(async () => { await refreshSystemState(); await S.cloudSync(); await refreshSystemState(); toast('Akun sinkron diganti'); });
    return;
  }
  if (el.dataset.set) {
    const k = el.dataset.set;
    S.data.settings[k] = el.type === 'number' || k === 'notifyBefore' ? Math.max(0, +el.value || 0) : el.value.trim();
    if (k === 'focusMin' || k === 'breakMin') { S.data.settings[k] ||= 1; if (!timer.running) timer.left = null; }
    S.save(); renderNav();
    return;
  }
  if (el.dataset.act === 'import' && el.files[0]) {
    el.files[0].text().then((txt) => {
      try {
        const d = JSON.parse(txt);
        if (!Array.isArray(d.tasks)) throw new Error('format');
        Object.assign(S.data, d); S.save(); render(); toast('Data dipulihkan');
      } catch { toast('File itu bukan cadangan Klepi'); }
    });
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!dlg.open) openSearch(); return; }
  if (e.target.matches('input,textarea,select') || dlg.open || sdlg.open) return;
  if (e.key === '/') { e.preventDefault(); openSearch(); return; }
  const n = Number(e.key);
  if (n >= 1 && n <= PAGES.length && !e.ctrlKey && !e.altKey) go(PAGES[n - 1].id);
  if (e.key.toLowerCase() === 'n' && !e.ctrlKey) { e.preventDefault(); page === 'schedule' ? eventForm(null, {}) : page === 'goals' ? goalForm() : taskForm(); }
});

/* ---------------- tombol Kembali di HP ---------------- */
window.__klepiBack = () => {
  const d = document.querySelector('dialog[open]');
  if (d) { d.close(); return true; }
  if (moreOpen) { moreOpen = false; renderNav(); return true; }
  if (page !== 'home') { go('home'); return true; }
  return false;
};
window.__klepiRerender = () => { if (!document.querySelector('dialog[open]')) render(); else applyTheme(); };

/* ---------------- mulai ---------------- */
(async function init() {
  await S.load();
  $('#brandKlepi').innerHTML = klepiMini('happy', 38);
  render();
  refreshSystemState();
  S.onExternalChange(() => { if (!dlg.open) render(); });
  S.startCloud(() => { if (!dlg.open) render(); }, () => { if (page === 'settings') refreshSystemState(); });
  if (S.isApp) { window.__TAURI__.event.listen('widgets-changed', refreshSystemState); window.__TAURI__.event.listen('google-changed', refreshSystemState); }
  // segarkan tiap menit (jam, garis "sekarang", mood). Tidak ada polling lain.
  setInterval(() => { if (!dlg.open && page !== 'focus' && !document.hidden) render(); }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !dlg.open) render(); });
})();
