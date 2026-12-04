export const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => iso(new Date());
export const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const dow = (d) => (d.getDay() + 6) % 7; // Senin = 0
export const HARI = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
export const HARI3 = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
export const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const BULAN3 = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const fmtLong = (d) => `${HARI[dow(d)]}, ${d.getDate()} ${BULAN[d.getMonth()]}`;
export const fmtShort = (d) => `${d.getDate()} ${BULAN3[d.getMonth()]}`;
export const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
export const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
export const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-5);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function dueLabel(due) {
  if (!due) return '';
  const diff = Math.round((parseISO(due) - parseISO(today())) / 86400000);
  if (diff === 0) return 'Hari ini';
  if (diff === 1) return 'Besok';
  if (diff === -1) return 'Kemarin';
  if (diff < 0) return `Telat ${-diff} hari`;
  if (diff < 7) return HARI[dow(parseISO(due))];
  return fmtShort(parseISO(due));
}

export function daysLeft(dateStr) {
  if (!dateStr) return null;
  return Math.round((parseISO(dateStr) - parseISO(today())) / 86400000);
}
