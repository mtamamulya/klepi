// Dompet: catatan pengeluaran harian + rekap bulanan.
import { today, iso, addDays, parseISO } from './util.js';

export const CATS = {
  makan: { l: 'Makan', e: '🍚', c: '#E8955A', k: 'makan nasi ayam bakso mie mi sarapan siang malam lunch dinner warteg padang geprek soto sate martabak gofood grabfood shopeefood pecel lalapan seblak nasgor bubur gorengan lauk penyetan' },
  jajan: { l: 'Jajan & kopi', e: '🧋', c: '#C98B5B', k: 'kopi es boba teh jajan snack cemilan camilan roti susu jus minum minuman kue donat cilok cireng thai tea mixue' },
  transport: { l: 'Transport', e: '🛵', c: '#5BA3D9', k: 'bensin ojek ojol gojek goride grab grabbike maxim parkir krl kereta bus angkot tol transjakarta mrt travel tiket servis motor pertalite pertamax' },
  kuliah: { l: 'Kuliah', e: '📚', c: '#4FA86B', k: 'fotokopi fotocopy print printer buku ukt spp praktikum modul jilid kampus kuliah alat tulis pulpen kertas skripsi' },
  belanja: { l: 'Belanja', e: '🛍️', c: '#B39DDB', k: 'belanja sabun shampo shampoo odol indomaret alfamart shopee tokped tokopedia lazada baju celana sepatu kaos skincare deterjen tisu' },
  pulsa: { l: 'Pulsa & internet', e: '📶', c: '#7CC4E8', k: 'pulsa kuota paket data wifi internet indihome' },
  hiburan: { l: 'Hiburan', e: '🎮', c: '#F28AA5', k: 'nonton bioskop game spotify netflix youtube topup top-up steam diamond voucher karaoke main jalan' },
  tagihan: { l: 'Kos & tagihan', e: '🏠', c: '#A0623C', k: 'kos kost listrik air token laundry sewa cicilan bpjs iuran kontrakan galon gas' },
  sehat: { l: 'Kesehatan', e: '💊', c: '#6CC3A0', k: 'obat apotek dokter vitamin klinik masker' },
  lain: { l: 'Lainnya', e: '🌀', c: '#9AA3B5', k: '' },
  masuk: { l: 'Pemasukan', e: '💰', c: '#4FA86B', k: '' },
};
export const OUT_CATS = Object.keys(CATS).filter((k) => k !== 'masuk');
const INCOME = /\b(gaji|kiriman|dikirim|transfer masuk|uang masuk|pemasukan|dapat|dapet|bonus|beasiswa|jajan dari|thr|refund|cashback)\b/i;

export const rp = (n) => `Rp${Math.round(n).toLocaleString('id-ID')}`;
/** Rp1,2 jt / Rp850 rb untuk tampilan ringkas */
export function rpShort(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return `Rp${(n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`;
  if (a >= 1e4) return `Rp${Math.round(n / 1e3).toLocaleString('id-ID')} rb`;
  return rp(n);
}

/** "nasi padang 15rb", "bensin 20k #transport", "+500rb kiriman ibu", "kopi 12.000 kemarin" */
export function parseMoney(text) {
  let s = ` ${text.trim()} `;
  let amount = 0;
  const re = /(\d+(?:[.,]\d+)*)\s*(rb|ribu|k|jt|juta)?(?=\s|$)/gi;
  let m; let best = null;
  while ((m = re.exec(s))) {
    const unit = (m[2] || '').toLowerCase();
    let raw = m[1];
    let v;
    if (unit) {
      v = parseFloat(raw.replace(/\./g, '').replace(',', '.')) * (unit.startsWith('j') ? 1e6 : 1e3);
      if (/^\d+\.\d{1,2}$/.test(raw)) v = parseFloat(raw) * (unit.startsWith('j') ? 1e6 : 1e3); // 1.5jt
    } else {
      v = parseFloat(raw.replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'));
    }
    if (!best || unit || v > best.v) best = { v, str: m[0], unit };
    if (unit) break;
  }
  if (best) { amount = best.v; s = s.replace(best.str, ' '); }
  let income = false;
  if (/^\s*\+/.test(s)) { income = true; s = s.replace('+', ' '); }
  if (INCOME.test(s)) income = true;
  let date = today();
  if (/\bkemarin\b/i.test(s)) { date = iso(addDays(new Date(), -1)); s = s.replace(/\bkemarin\b/i, ' '); }
  const ago = s.match(/\b(\d)\s*hari\s*(lalu|yg lalu|yang lalu)\b/i);
  if (ago) { date = iso(addDays(new Date(), -+ago[1])); s = s.replace(ago[0], ' '); }
  let cat = null;
  const tag = s.match(/#(\S+)/);
  if (tag) {
    const t = tag[1].toLowerCase();
    cat = Object.keys(CATS).find((k) => k === t || CATS[k].l.toLowerCase().startsWith(t)) || null;
    s = s.replace(tag[0], ' ');
  }
  const note = s.replace(/\s+/g, ' ').replace(/^\s*(rp\.?)\s*/i, '').replace(/\brp\.?\s*$/i, '').trim();
  if (income) cat = 'masuk';
  if (!cat) cat = guessCat(note);
  return { amount: Math.round(amount) || 0, note, cat, date, income };
}
export function guessCat(note) {
  const words = note.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
  for (const k of OUT_CATS) {
    const keys = CATS[k].k.split(' ');
    if (words.some((w) => keys.includes(w))) return k;
  }
  for (const k of OUT_CATS) { // frasa dua kata, misal "thai tea"
    if (CATS[k].k && CATS[k].k.split(' ').some((kw) => kw.length > 3 && note.toLowerCase().includes(kw))) return k;
  }
  return 'lain';
}

/* ---------- hitungan bulanan ---------- */
export const monthKey = (d) => d.slice(0, 7);
export function monthOf(offset = 0) {
  const n = new Date(); const d = new Date(n.getFullYear(), n.getMonth() + offset, 1);
  return iso(d).slice(0, 7);
}
export function summary(items, mk, budget = 0) {
  const list = items.filter((x) => monthKey(x.date) === mk);
  const out = list.filter((x) => x.cat !== 'masuk');
  const inc = list.filter((x) => x.cat === 'masuk');
  const total = out.reduce((a, x) => a + x.amount, 0);
  const income = inc.reduce((a, x) => a + x.amount, 0);
  const [y, m] = mk.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const isCur = mk === today().slice(0, 7);
  const passed = isCur ? +today().slice(8) : mk < today().slice(0, 7) ? days : 0;
  const perDay = Array(days).fill(0);
  for (const x of out) perDay[+x.date.slice(8) - 1] += x.amount;
  const byCat = {};
  for (const x of out) byCat[x.cat] = (byCat[x.cat] || 0) + x.amount;
  const todayN = isCur ? perDay[passed - 1] : 0;
  const avg = passed ? total / passed : 0;
  const left = budget ? budget - total : 0;
  const daysLeft = isCur ? days - passed + 1 : 0;
  return { list, total, income, days, passed, perDay, byCat: Object.entries(byCat).sort((a, b) => b[1] - a[1]), todayN, avg, left, daysLeft,
    safeDaily: budget && daysLeft ? Math.max(0, (budget - (total - todayN)) / daysLeft) : 0 };
}
export const monthName = (mk) => parseISO(`${mk}-01`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
