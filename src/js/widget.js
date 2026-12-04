import * as S from './store.js';
import { klepiMini } from './klepi.js';
import { icon } from './icons.js';
import { esc, today, toMin, nowMin, dueLabel, clamp, parseISO, fmtLong, HARI } from './util.js';

const $ = (s) => document.querySelector(s);
const kind = window.__KLEPI_WIDGET || new URLSearchParams(location.search).get('w') || 'tasks';
const TITLES = { tasks: 'Tugas hari ini', schedule: 'Jadwal', goals: 'Target & kebiasaan' };
let pinned = false;

function applyTheme() {
  const t = S.data.settings.theme;
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
}

const tint = (c) => `color-mix(in srgb, ${S.COLORS[c] || S.COLORS.pandan} calc(var(--tint-a) * 110%), transparent)`;

function tasksW() {
  const tt = S.todayTasks();
  const done = tt.filter((x) => x.done).length;
  if (!tt.length) return `<div class="wempty">${klepiMini('happy', 56)}Tidak ada tugas hari ini.<br>Santai dulu!</div>`;
  return `<div class="wprog"><div class="bar"><i style="width:${(done / tt.length) * 100}%"></i></div>${done}/${tt.length}</div>
    ${tt.map((t) => `<div class="wrow ${t.done ? 'done' : ''}">
      <button class="kcheck ${t.done ? 'on' : ''}" data-task="${t.id}" aria-label="Selesaikan ${esc(t.title)}"></button>
      <span class="tt" title="${esc(t.title)}">${esc(t.title)}</span>
      ${t.subtasks?.length ? `<span class="mini">${t.subtasks.filter((x) => x.done).length}/${t.subtasks.length}</span>` : ''}
      ${t.time && !t.done ? `<span class="tag">${t.time}</span>` : ''}
      ${t.due && t.due < today() && !t.done ? `<span class="tag late">${dueLabel(t.due)}</span>` : `<span class="prio prio-${t.priority || 0}"></span>`}
    </div>`).join('')}`;
}

function scheduleW() {
  const nx = S.nextEvent();
  const n = nowMin();
  const rest = S.eventsOn(today()).filter((e) => toMin(e.end || e.start) > n && e !== nx?.ev);
  if (!nx) return `<div class="wempty">${klepiMini('sleepy', 56)}Seminggu ke depan kosong.</div>`;
  const e = nx.ev;
  const isToday = nx.date === today();
  const st = toMin(e.start);
  let when = isToday ? (st <= n ? 'Sedang berlangsung' : st - n < 60 ? `${st - n} menit lagi` : `Hari ini, ${e.start}`) : `${dueLabel(nx.date)}, ${e.start}`;
  return `<div class="next" style="background:${tint(e.color, .2)}"><div class="when" style="color:color-mix(in srgb, ${S.COLORS[e.color] || S.COLORS.pandan} 55%, var(--ink))">${when}</div>
    <b>${esc(e.title)}</b><span>${e.start}${e.end ? `–${e.end}` : ''}${e.place ? `, ${esc(e.place)}` : ''}</span></div>
    ${rest.length ? `<div class="wsub">Sisa hari ini</div>${rest.map((r) => `<div class="mini-ev"><time>${r.start}</time><b>${esc(r.title)}</b></div>`).join('')}` : ''}`;
}

function goalsW() {
  const t = today();
  const g = S.data.goals.slice(0, 4).map((x) => {
    const pct = x.target ? clamp((x.current / x.target) * 100, 0, 100) : 0;
    return `<div class="wgoal"><div class="top">${esc(x.title)}<span>${Math.round(x.current * 100) / 100}/${x.target} ${esc(x.unit)}</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
  }).join('');
  const h = S.data.habits.map((x) => `<button class="whabit ${x.log[t] ? 'on' : ''}" data-habit="${x.id}"><span class="em">${esc(x.icon || '🌱')}</span>${esc(x.title)}</button>`).join('');
  if (!g && !h) return `<div class="wempty">${klepiMini('focus', 56)}Belum ada target.</div>`;
  return `${g}${h ? `<div class="wsub">Kebiasaan hari ini</div><div class="whabits">${h}</div>` : ''}`;
}

function render() {
  applyTheme();
  $('#wKlepi').innerHTML = klepiMini(S.mood(), 30);
  $('#wTitle').textContent = TITLES[kind];
  $('#wPin').innerHTML = icon(pinned ? 'pinOn' : 'pin', 16);
  $('#wPin').classList.toggle('on', pinned);
  $('#wPin').title = pinned ? 'Selalu di atas (aktif)' : 'Selalu di atas';
  $('#wOpen').innerHTML = icon('home', 16);
  $('#wClose').innerHTML = icon('x', 16);
  $('#wBody').innerHTML = kind === 'schedule' ? scheduleW() : kind === 'goals' ? goalsW() : tasksW();
}

document.addEventListener('click', async (e) => {
  const tk = e.target.closest('[data-task]');
  if (tk) { S.toggleTask(tk.dataset.task); tk.classList.add('on', 'pop'); setTimeout(render, 250); return; }
  const hb = e.target.closest('[data-habit]');
  if (hb) { S.toggleHabit(hb.dataset.habit); render(); return; }
  if (e.target.closest('#wClose')) S.call('close_widget', { kind });
  if (e.target.closest('#wOpen')) S.call('open_main');
  if (e.target.closest('#wPin')) { pinned = !pinned; await S.call('set_widget_pin', { kind, pinned }); render(); }
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

(async function init() {
  await S.load();
  try { const st = await S.call('widget_states'); pinned = !!st?.[kind]?.pinned; } catch {}
  render();
  S.onExternalChange(render);
  setInterval(render, 60_000); // cukup sekali per menit
})();
