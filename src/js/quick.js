// Tambah tugas pintar: "Laporan praktikum besok jam 14 #kuliah !"
// Mengerti: hari ini, besok, lusa, nama hari, "tgl 12", "12/12", "12 des", jam (14, 14.30, 14:30),
// pengulangan (tiap hari/minggu/bulan, hari kerja, tiap senin), #label, ! (penting) dan !! / !sedang.
import { iso, addDays, dow, pad, HARI } from './util.js';

const HARI_RX = HARI.map((h) => h.toLowerCase());
const BLN = ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu', 'sep', 'okt', 'nov', 'des'];

function nextDow(target, includeToday = false) {
  const now = new Date();
  let diff = (target - dow(now) + 7) % 7;
  if (diff === 0 && !includeToday) diff = 7;
  return iso(addDays(now, diff));
}

export function parseQuick(input) {
  let s = ` ${input} `;
  const r = { title: '', due: null, time: '', priority: 1, label: '', repeat: 'none' };
  const cut = (rx, fn) => { s = s.replace(rx, (...m) => { fn(m); return ' '; }); };

  cut(/\s#([\p{L}\p{N}_-]+)/u, (m) => { r.label = m[1].replace(/_/g, ' '); r.label = r.label[0].toUpperCase() + r.label.slice(1); });
  cut(/\s!(penting|tinggi|!)?(?=\s)/i, () => { r.priority = 2; });
  cut(/\s!(sedang)(?=\s)/i, () => { r.priority = 1; });
  cut(/\s!(santai|rendah)(?=\s)/i, () => { r.priority = 0; });

  cut(/\s(?:tiap|setiap)\s+hari\s+kerja(?=\s)|\shari\s+kerja(?=\s)/i, () => { r.repeat = 'weekdays'; });
  cut(/\s(?:tiap|setiap)\s+hari(?=\s)/i, () => { r.repeat = 'daily'; });
  cut(/\s(?:tiap|setiap)\s+minggu(?=\s)/i, () => { r.repeat = 'weekly'; });
  cut(/\s(?:tiap|setiap)\s+bulan(?=\s)/i, () => { r.repeat = 'monthly'; });
  cut(new RegExp(`\\s(?:tiap|setiap)\\s+(${HARI_RX.join('|')})(?=\\s)`, 'i'), (m) => { r.repeat = 'weekly'; r.due = nextDow(HARI_RX.indexOf(m[1].toLowerCase()), true); });

  cut(/\s(?:jam|pukul)\s+(\d{1,2})(?:[.:](\d{2}))?(?=\s)/i, (m) => { r.time = `${pad(+m[1] % 24)}:${m[2] || '00'}`; });
  cut(/\s(\d{1,2})[:.](\d{2})(?=\s)/, (m) => { if (+m[1] < 24 && +m[2] < 60) r.time = `${pad(+m[1])}:${m[2]}`; });

  const now = new Date();
  cut(/\shari\s+ini(?=\s)/i, () => { r.due = iso(now); });
  cut(/\sbesok(?=\s)/i, () => { r.due = iso(addDays(now, 1)); });
  cut(/\slusa(?=\s)/i, () => { r.due = iso(addDays(now, 2)); });
  cut(/\sminggu\s+depan(?=\s)/i, () => { r.due = iso(addDays(now, 7)); });
  cut(new RegExp(`\\s(?:hari\\s+)?(${HARI_RX.join('|')})(?=\\s)`, 'i'), (m) => { r.due = nextDow(HARI_RX.indexOf(m[1].toLowerCase())); });
  const mkDate = (d, mo) => {
    let y = now.getFullYear();
    let dt = new Date(y, mo, d);
    if (dt < new Date(now.getFullYear(), now.getMonth(), now.getDate())) dt = new Date(y + 1, mo, d);
    return iso(dt);
  };
  cut(/\s(?:tgl\s+|tanggal\s+)?(\d{1,2})\/(\d{1,2})(?=\s)/i, (m) => { r.due = mkDate(+m[1], +m[2] - 1); });
  cut(new RegExp(`\\s(?:tgl\\s+|tanggal\\s+)?(\\d{1,2})\\s+(${BLN.join('|')})[a-z]*(?=\\s)`, 'i'), (m) => { r.due = mkDate(+m[1], BLN.indexOf(m[2].toLowerCase().slice(0, 3))); });
  cut(/\s(?:tgl|tanggal)\s+(\d{1,2})(?=\s)/i, (m) => {
    const d = +m[1];
    r.due = mkDate(d, d < now.getDate() ? now.getMonth() + 1 : now.getMonth());
  });

  if (r.repeat !== 'none' && !r.due) r.due = iso(now);
  if (r.time && !r.due) r.due = iso(now);
  r.title = s.replace(/\s+/g, ' ').trim();
  return r;
}

export const REPEAT_LABEL = { none: 'Tidak berulang', daily: 'Tiap hari', weekdays: 'Hari kerja', weekly: 'Tiap minggu', monthly: 'Tiap bulan' };
