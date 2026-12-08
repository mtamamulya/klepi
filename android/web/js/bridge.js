// Klepi versi HP: pengganti backend Rust (Tauri) untuk Android.
// Aplikasi Android (Java) menyuntikkan objek window.KlepiNative; file ini membuat
// window.__TAURI__ tiruan supaya app.js / store.js bisa dipakai apa adanya.
// Sinkron Google & GitHub di sini adalah port langsung dari google.rs dan github.rs.
(function () {
  'use strict';
  const N = window.KlepiNative;
  if (!N) return; // dibuka di browser biasa: biarkan mode pratinjau
  window.__KLEPI_MOBILE = true;

  /* ---------- event ---------- */
  const listeners = {};
  const emit = (name, payload) => (listeners[name] || []).forEach((cb) => { try { cb({ payload }); } catch (e) { console.error(e); } });

  /* ---------- file & http lewat Java ---------- */
  const rd = (name) => { const v = N.read(name); return v == null || v === '' ? null : v; };
  const wr = (name, txt) => { if (!N.write(name, txt)) throw new Error('Gagal menyimpan ' + name); };

  let hid = 0;
  const pend = {};
  window.__klepiHttpDone = (id, status, body) => { const p = pend[id]; delete pend[id]; if (p) p({ status, body }); };
  const http = (method, url, headers = {}, body = '') => new Promise((res) => {
    const id = ++hid; pend[id] = res; N.http(id, method, url, JSON.stringify(headers), body || '');
  });

  let oauthWait = null;
  window.__klepiOauth = (code, err) => { const w = oauthWait; oauthWait = null; if (w) code ? w.res(code) : w.rej(err || 'Login dibatalkan'); };

  /* ---------- util ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const isoD = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const nowStamp = () => { const d = new Date(); return `${isoD(d)} ${hhmm(d)}`; };
  const dayNum = (s) => { const [y, m, d] = s.split('-').map(Number); return Math.round(new Date(y, m - 1, d).getTime() / 864e5); };
  const todayNum = () => dayNum(isoD(new Date()));
  const qs = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rand = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const firstLine = (s) => { const l = String(s || '').split('\n')[0].trim(); return [...l].length > 90 ? [...l].slice(0, 88).join('') + '…' : l; };

  /* =================================================================== */
  /*  Google Calendar + Classroom + iCal (port google.rs)                 */
  /* =================================================================== */
  const SCOPES = 'openid email https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/classroom.courses.readonly https://www.googleapis.com/auth/classroom.coursework.me.readonly https://www.googleapis.com/auth/drive.appdata';
  const PALETTE = ['langit', 'ungu', 'lapis', 'pisang', 'pandan', 'gula'];
  const access = {};
  let busy = false;

  function gconf() {
    let c = {};
    try { c = JSON.parse(rd('google.json') || '{}') || {}; } catch { c = {}; }
    c.client_id ||= ''; c.client_secret ||= ''; c.accounts ||= []; c.ics ||= [];
    c.last_sync ||= ''; c.last_error ||= ''; c.last_summary ||= '';
    c.accounts.forEach((a) => { a.email ||= ''; a.excluded ||= []; a.courses ||= []; if (a.calendar == null) a.calendar = true; if (a.classroom == null) a.classroom = true; });
    return c;
  }
  const gsave = (c) => wr('google.json', JSON.stringify(c));

  async function greq(method, url, { headers = {}, body = '' } = {}) {
    const r = await http(method, url, headers, body);
    if (r.status === 0) throw `Jaringan: ${r.body}`;
    if (r.status >= 400) {
      let msg = r.body;
      try {
        const v = JSON.parse(r.body); msg = v?.error?.message || v.error_description || (typeof v.error === 'string' ? v.error : msg);
        if (typeof v.error === 'string' && !msg.includes(v.error)) msg += ` (${v.error})`;
      } catch {}
      throw `HTTP ${r.status}: ${msg}`;
    }
    return r.body;
  }
  const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

  const RELOGIN_MSG = 'Sesi login Google sudah habis atau aksesnya dicabut. Klik Masuk ulang di Pengaturan.';
  const tokenRevoked = (m) => /invalid_grant|expired or revoked|Token has been expired/.test(String(m));
  function markNeedsLogin(acctId, on) {
    delete access[acctId];
    const c = gconf(); const a = c.accounts.find((x) => x.id === acctId);
    if (a && !!a.needs_login !== on) { a.needs_login = on; gsave(c); }
  }

  // relogin: id akun yang sesinya habis; tokennya diganti tanpa mengubah pilihan kelas/kalendernya
  async function connect(clientId, clientSecret, relogin) {
    clientId = (clientId || '').trim();
    const target = relogin ? gconf().accounts.find((x) => x.id === relogin) : null;
    clientSecret = (clientSecret || '').trim() || gconf().client_secret;
    if (!clientId.endsWith('.apps.googleusercontent.com')) throw 'Client ID tidak valid. Bentuknya seperti 12345-abc.apps.googleusercontent.com';
    const verifier = rand(48);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const state = rand(12);
    const port = N.oauthStart(state);
    if (!(port > 0)) throw 'Tidak bisa menyiapkan login';
    const redirect = `http://127.0.0.1:${port}`;
    const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + qs({ client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPES,
      code_challenge: challenge, code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent select_account',
      login_hint: target?.email || null });
    const codeP = new Promise((res, rej) => { oauthWait = { res, rej }; });
    N.openUrl(url);
    const code = await codeP;
    const tok = JSON.parse(await greq('POST', 'https://oauth2.googleapis.com/token', { headers: FORM, body: qs({
      client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirect }) }));
    if (!tok.refresh_token) throw 'Google tidak memberi refresh token. Hapus akses Klepi di myaccount.google.com/permissions lalu coba lagi.';
    let email = '';
    try { email = JSON.parse(await greq('GET', 'https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` } })).email || ''; } catch {}
    if (target?.email && email && target.email.toLowerCase() !== email.toLowerCase()) {
      try { await http('POST', 'https://oauth2.googleapis.com/revoke', FORM, qs({ token: tok.refresh_token })); } catch {}
      throw `Kamu masuk dengan ${email}, bukan ${target.email}. Ketuk Masuk ulang lagi dan pilih akun ${target.email}.`;
    }
    const c = gconf();
    const drive = String(tok.scope || '').includes('drive.appdata');
    c.client_id = clientId; c.client_secret = clientSecret; c.last_error = '';
    let a = c.accounts.find((x) => (email && x.email.toLowerCase() === email.toLowerCase()) || (target && x.id === target.id));
    if (a) { a.refresh_token = tok.refresh_token; a.drive = drive; a.needs_login = false; a.email ||= email; }
    else { a = { id: rand(6), email, refresh_token: tok.refresh_token, calendar: true, classroom: true, excluded: [], courses: [], drive }; c.accounts.push(a); }
    gsave(c);
    access[a.id] = { t: tok.access_token, exp: Date.now() + ((tok.expires_in || 3000) - 60) * 1000 };
    const s = await sync();
    return email ? `${email}: ${s}` : s;
  }

  async function disconnect(acctId) {
    const c = gconf();
    const t = c.accounts.find((a) => a.id === acctId)?.refresh_token || '';
    c.accounts = c.accounts.filter((a) => a.id !== acctId);
    c.last_error = '';
    if (c.sync_acct === acctId) c.sync_acct = '';
    gsave(c);
    delete access[acctId];
    if (t) { try { await http('POST', 'https://oauth2.googleapis.com/revoke', FORM, qs({ token: t })); } catch {} }
    try { await sync(); } catch {}
  }

  async function accessToken(c, a) {
    const x = access[a.id];
    if (x && Date.now() < x.exp) return x.t;
    let tok;
    try {
      tok = JSON.parse(await greq('POST', 'https://oauth2.googleapis.com/token', { headers: FORM, body: qs({
        client_id: c.client_id, client_secret: c.client_secret, refresh_token: a.refresh_token, grant_type: 'refresh_token' }) }));
    } catch (e) {
      if (tokenRevoked(e)) { markNeedsLogin(a.id, true); throw RELOGIN_MSG; }
      throw e;
    }
    if (!tok.access_token) throw 'Token kosong';
    access[a.id] = { t: tok.access_token, exp: Date.now() + ((tok.expires_in || 3000) - 60) * 1000 };
    return tok.access_token;
  }

  const gget = async (token, url, q) => JSON.parse(await greq('GET', url + (q ? '?' + qs(q) : ''), { headers: { Authorization: `Bearer ${token}` } }));
  async function getAll(token, url, q, key) {
    const out = [];
    let page = '';
    for (let i = 0; i < 10; i++) {
      const v = await gget(token, url, page ? { ...q, pageToken: page } : q);
      if (Array.isArray(v[key])) out.push(...v[key]);
      if (v.nextPageToken) page = v.nextPageToken; else break;
    }
    return out;
  }

  function stripHtml(s) {
    s = s.replace(/<br\s*\/?>/g, '\n').replace(/<\/p>/g, '\n').replace(/<\/li>/g, '\n').replace(/<[^>]*>/g, '');
    return s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
  }

  function gcalEvent(e, color, calName, skipClassroom) {
    if (e.status === 'cancelled') return null;
    const rawDesc = e.description || '';
    if (skipClassroom && rawDesc.includes('classroom.google.com')) return null;
    if (!e.id || !e.start) return null;
    const meet = e.hangoutLink || (e.conferenceData?.entryPoints || []).find((p) => p.entryPointType === 'video')?.uri || '';
    const base = { title: e.summary || '(Tanpa judul)', place: e.location || '', color, repeat: 'once', source: 'google', link: e.htmlLink || '', cal: calName,
      desc: stripHtml(rawDesc), meet, organizer: e.organizer?.displayName || e.organizer?.email || '', guests: (e.attendees || []).length };
    if (e.start.date) return { id: `g_${e.id}_${e.start.date}`, date: e.start.date, start: '00:00', end: '', allDay: true, ...base };
    if (!e.start.dateTime) return null;
    const s = new Date(e.start.dateTime);
    const en = e.end?.dateTime ? new Date(e.end.dateTime) : null;
    const end = en ? (isoD(en) === isoD(s) ? hhmm(en) : '23:59') : '';
    return { id: `g_${e.id}`, date: isoD(s), start: hhmm(s), end, ...base };
  }

  async function syncCalendar(token, skipClassroom) {
    const cals = await getAll(token, 'https://www.googleapis.com/calendar/v3/users/me/calendarList', { minAccessRole: 'reader' }, 'items');
    const tmin = new Date(Date.now() - 14 * 864e5).toISOString();
    const tmax = new Date(Date.now() + 90 * 864e5).toISOString();
    const out = [];
    let email = '';
    let i = 0;
    for (const c of cals) {
      if (c.primary) email = c.id || '';
      if (!c.primary && !c.selected) continue;
      if (!c.id) continue;
      const color = PALETTE[i++ % PALETTE.length];
      let evs;
      try {
        evs = await getAll(token, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events`,
          { timeMin: tmin, timeMax: tmax, singleEvents: 'true', orderBy: 'startTime', maxResults: '250' }, 'items');
      } catch { continue; }
      for (const e of evs) { const x = gcalEvent(e, color, c.summaryOverride || c.summary || '', skipClassroom); if (x) out.push(x); }
    }
    return { out, email };
  }

  function dueLocal(cw) {
    const d = cw.dueDate;
    if (!d || !d.year || !d.month || !d.day) return { due: null, time: '' };
    const t = cw.dueTime;
    if (t && Object.keys(t).length) {
      const local = new Date(Date.UTC(d.year, d.month - 1, d.day, t.hours || 0, t.minutes || 0));
      return { due: isoD(local), time: hhmm(local) };
    }
    return { due: `${d.year}-${pad(d.month)}-${pad(d.day)}`, time: '' };
  }

  function materials(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.map((m) => {
      const d = m.driveFile?.driveFile || m.driveFile;
      if (d && d.title) return { type: 'drive', title: d.title, url: d.alternateLink || '', thumb: d.thumbnailUrl || '' };
      if (m.youtubeVideo) return { type: 'youtube', title: m.youtubeVideo.title || 'Video', url: m.youtubeVideo.alternateLink || '', thumb: m.youtubeVideo.thumbnailUrl || '' };
      if (m.link?.url) return { type: 'link', title: m.link.title || m.link.url, url: m.link.url, thumb: '' };
      if (m.form) return { type: 'form', title: m.form.title || 'Formulir', url: m.form.formUrl || '', thumb: '' };
      return null;
    }).filter(Boolean);
  }

  async function syncClassroom(token, excluded, email) {
    const courses = await getAll(token, 'https://classroom.googleapis.com/v1/courses', { courseStates: 'ACTIVE', studentId: 'me', pageSize: '50' }, 'courses');
    const today = todayNum();
    const out = [];
    const list = [];
    for (const c of courses) {
      const cid = c.id;
      if (!cid) continue;
      const cname = c.name || 'Kelas';
      list.push({ id: cid, name: cname, section: c.section || '' });
      if (excluded.includes(cid)) continue;
      const base = `https://classroom.googleapis.com/v1/courses/${cid}`;
      let works;
      try { works = await getAll(token, `${base}/courseWork`, { courseWorkStates: 'PUBLISHED', pageSize: '60', orderBy: 'updateTime desc' }, 'courseWork'); } catch { continue; }
      if (!works.length) continue;
      let subs = [];
      try { subs = await getAll(token, `${base}/courseWork/-/studentSubmissions`, { userId: 'me', pageSize: '100' }, 'studentSubmissions'); } catch {}
      const subm = {};
      subs.forEach((s) => { if (s.courseWorkId) subm[s.courseWorkId] = s; });
      for (const w of works) {
        if (!w.id) continue;
        const { due, time } = dueLocal(w);
        const sub = subm[w.id];
        const st = sub?.state || '';
        const ever = (sub?.submissionHistory || []).some((h) => h.stateHistory?.state === 'TURNED_IN');
        const turnedIn = st === 'TURNED_IN' || (st === 'RETURNED' && ever);
        if (due) {
          const age = today - dayNum(due);
          if (turnedIn && age > 14) continue;
          if ((turnedIn && age > 60) || age > 150) continue;
        } else if (turnedIn) continue;
        const grade = sub?.assignedGrade ?? sub?.draftGrade ?? null;
        out.push({
          id: `c_${w.id}`, title: w.title || 'Tugas', due, time, label: cname, source: 'classroom', link: w.alternateLink || '', desc: w.description || '',
          remoteDone: turnedIn, kind: w.workType || '', state: st, late: !!sub?.late, grade, points: w.maxPoints ?? null,
          materials: materials(w.materials), mine: materials(sub?.assignmentSubmission?.attachments), course: cname, account: email, courseId: cid,
          section: c.section || '', room: c.room || '', courseCreated: c.creationTime ? c.creationTime.slice(0, 10) : null,
          posted: w.creationTime ? isoD(new Date(w.creationTime)) : null, topicId: w.topicId || '',
        });
      }
    }
    return { out, list };
  }

  /* ---------- iCal ---------- */
  function icsDt(v, params) {
    v = (v || '').trim();
    if (!v) return null;
    if (params.includes('VALUE=DATE') || v.length === 8) {
      const m = v.match(/^(\d{4})(\d{2})(\d{2})/);
      return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: '', all: true } : null;
    }
    const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
    if (!m) return null;
    const d = m[7] ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return { date: isoD(d), time: hhmm(d), all: false };
  }

  function parseIcs(body, color, idx) {
    const lines = [];
    for (const l of body.split(/\r?\n/)) {
      if ((l.startsWith(' ') || l.startsWith('\t')) && lines.length) lines[lines.length - 1] += l.slice(1);
      else lines.push(l);
    }
    const today = todayNum();
    const out = [];
    let cur = null;
    const unesc = (s) => s.replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/g, ' ').replace(/\\\\/g, '\\');
    for (const l of lines) {
      if (l === 'BEGIN:VEVENT') { cur = {}; continue; }
      if (l === 'END:VEVENT') {
        const m = cur; cur = null;
        if (!m) continue;
        const g = (k) => m[k] || ['', ''];
        const s = icsDt(...g('DTSTART'));
        if (!s) continue;
        const e = icsDt(...g('DTEND'));
        const end = e && e.date === s.date && !s.all ? e.time : '';
        const title = unesc(g('SUMMARY')[0]);
        const rrule = g('RRULE')[0];
        const weekly = rrule.includes('FREQ=WEEKLY') && !rrule.includes('INTERVAL=2');
        const nd = dayNum(s.date);
        if (!weekly && (today - nd > 14 || nd - today > 120)) continue;
        if (weekly) {
          const u = rrule.split(';').find((p) => p.startsWith('UNTIL='));
          if (u) { const um = u.slice(6).match(/^(\d{4})(\d{2})(\d{2})/); if (um && dayNum(`${um[1]}-${um[2]}-${um[3]}`) < today) continue; }
        }
        const ev = { id: `i${idx}_${g('UID')[0]}_${s.date}`, title: title || '(Tanpa judul)', date: s.date, start: s.all ? '00:00' : s.time, end, allDay: s.all,
          place: unesc(g('LOCATION')[0]), color, repeat: weekly && !s.all ? 'weekly' : 'once', source: 'ical' };
        if (weekly && !s.all) { const [y, mo, d] = s.date.split('-').map(Number); ev.dow = (new Date(y, mo - 1, d).getDay() + 6) % 7; }
        out.push(ev);
        continue;
      }
      if (cur) {
        const i = l.indexOf(':');
        if (i < 0) continue;
        const k = l.slice(0, i); const v = l.slice(i + 1);
        const j = k.indexOf(';');
        const name = j < 0 ? k : k.slice(0, j); const params = j < 0 ? '' : k.slice(j + 1);
        if (!(name in cur)) cur[name] = [v, params];
      }
    }
    return out;
  }

  async function syncIcs(urls) {
    const out = []; const errs = [];
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i].trim().replace(/^webcal:\/\//, 'https://');
      if (!url) continue;
      try {
        const b = await greq('GET', url);
        if (b.includes('BEGIN:VCALENDAR')) out.push(...parseIcs(b, PALETTE[(i + 2) % PALETTE.length], i));
        else errs.push(`Link iCal ke-${i + 1} bukan file kalender`);
      } catch (e) { errs.push(`Link iCal ke-${i + 1}: ${e}`); }
    }
    return { out, errs };
  }

  /* ---------- gabungkan ---------- */
  const dedupeById = (v) => { const seen = new Set(); return v.filter((e) => !seen.has(e.id) && seen.add(e.id)); };
  function dedupeTasks(v) {
    const rank = (t) => (t.remoteDone ? 2 : 0) + (t.grade != null ? 1 : 0);
    const order = []; const best = {}; const accts = {};
    for (const t of v) {
      (accts[t.id] ||= []);
      if (t.account && !accts[t.id].includes(t.account)) accts[t.id].push(t.account);
      if (!best[t.id]) { order.push(t.id); best[t.id] = t; } else if (rank(t) > rank(best[t.id])) best[t.id] = t;
    }
    return order.map((id) => { const t = best[id]; if (accts[id].length > 1) t.accounts = accts[id]; return t; });
  }

  function merge(gcal, classroom, ical) {
    let data = {};
    try { data = JSON.parse(rd('klepi-data.json') || '{}'); } catch {}
    if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
    if (!Array.isArray(data.events)) data.events = [];
    if (!Array.isArray(data.tasks)) data.tasks = [];
    if (gcal) data.events = data.events.filter((e) => e.source !== 'google').concat(gcal);
    if (ical) data.events = data.events.filter((e) => e.source !== 'ical').concat(ical);
    if (classroom) {
      const old = {};
      data.tasks.filter((t) => t.source === 'classroom').forEach((t) => { old[t.id] = t; });
      data.tasks = data.tasks.filter((t) => t.source !== 'classroom');
      const today = isoD(new Date());
      for (const n of classroom) {
        const prev = old[n.id];
        for (const k of ['priority', 'subtasks', 'notes', 'focus', 'localDone']) if (prev && k in prev) n[k] = prev[k];
        if (n.priority == null) n.priority = 1;
        const done = !!n.localDone || !!n.remoteDone;
        n.done = done;
        n.doneAt = done ? (prev?.doneAt || today) : null;
        n.repeat = 'none';
        data.tasks.push(n);
      }
    }
    wr('klepi-data.json', JSON.stringify(data));
    planReminders(data);
    emit('data-changed', 'google');
  }

  async function sync() {
    if (busy) throw 'Sedang sinkron, tunggu sebentar';
    busy = true;
    try {
      const c = gconf();
      const parts = []; const errs = [];
      let gcal = []; let classroom = [];
      let calFailed = false; let clsFailed = false;
      const courseLists = {}; const emails = {};
      let nCal = 0; let nCls = 0; let relogin = 0;
      for (const a of c.accounts) {
        const who = a.email || 'Akun Google';
        // akun yang perlu login ulang: data lamanya dipertahankan, pesannya tampil di kartu akun
        if (a.needs_login) { relogin++; calFailed = clsFailed = true; continue; }
        let tok;
        try { tok = await accessToken(c, a); } catch (e) {
          calFailed = clsFailed = true;
          if (e === RELOGIN_MSG) relogin++; else errs.push(`${who}: ${e}`);
          continue;
        }
        if (a.calendar) {
          try {
            const { out, email } = await syncCalendar(tok, a.classroom);
            const em2 = a.email || email;
            out.forEach((e) => { e.account = em2; });
            nCal += out.length;
            if (em2 && !a.email) emails[a.id] = em2;
            gcal = gcal.concat(out);
          } catch (e) { errs.push(`${who} Calendar: ${e}`); calFailed = true; }
        }
        try {
          const { out, list } = await syncClassroom(tok, a.classroom ? a.excluded : [], a.email);
          courseLists[a.id] = list;
          if (a.classroom) { nCls += out.length; classroom = classroom.concat(out); }
        } catch (e) { if (a.classroom) { errs.push(`${who} Classroom: ${e}`); clsFailed = true; } }
      }
      classroom = dedupeTasks(classroom);
      gcal = dedupeById(gcal);
      if (nCal + nCls > 0) { nCal = gcal.length; nCls = classroom.length; }
      if (c.accounts.length) { parts.push(`${nCal} agenda Calendar`); parts.push(`${nCls} tugas Classroom`); }
      const ics = await syncIcs(c.ics);
      if (c.ics.length) parts.push(`${ics.out.length} agenda iCal`);
      errs.push(...ics.errs);
      merge(calFailed ? null : gcal, clsFailed ? null : classroom, ics.out);
      if (relogin) parts.push(`${relogin} akun perlu masuk ulang`);
      const summary = parts.length ? parts.join(', ') : 'Belum ada yang disinkronkan';
      const cc = gconf();
      cc.accounts.forEach((a) => { if (courseLists[a.id]) a.courses = courseLists[a.id]; if (emails[a.id]) a.email = emails[a.id]; });
      cc.last_sync = nowStamp(); cc.last_error = errs.join(' | '); cc.last_summary = summary;
      gsave(cc);
      emit('google-changed');
      if (errs.length) throw errs.join(' | ');
      return summary;
    } finally { busy = false; }
  }

  function gstatus() {
    const c = gconf();
    return {
      connected: c.accounts.length > 0,
      accounts: c.accounts.map((a) => ({ id: a.id, email: a.email, calendar: a.calendar, classroom: a.classroom, excluded: a.excluded, courses: a.courses, needsLogin: !!a.needs_login })),
      clientId: c.client_id, hasSecret: !!c.client_secret, ics: c.ics, lastSync: c.last_sync, lastError: c.last_error, lastSummary: c.last_summary,
      cloud: cloudStatus(c),
    };
  }

  /* =================================================================== */
  /*  Sinkron data HP <-> laptop lewat Google Drive (port cloud_* google.rs) */
  /* =================================================================== */
  const SYNC_FILE = 'klepi-sync.json';
  const driveFile = {};
  function syncAccount(c) {
    if (c.sync_acct) { const a = c.accounts.find((x) => x.id === c.sync_acct && x.drive); if (a) return a; }
    return c.accounts.find((x) => x.drive) || null;
  }
  function cloudStatus(c) {
    const a = syncAccount(c);
    return { enabled: !!a, acct: a?.id || '', email: a?.email || '', choices: c.accounts.filter((x) => x.drive).map((x) => ({ id: x.id, email: x.email })),
      last: c.cloud_last || '', error: c.cloud_error || '' };
  }
  function driveErr(m) {
    m = String(m);
    if (/has not been used|is disabled|SERVICE_DISABLED/.test(m)) return 'Google Drive API belum diaktifkan di proyek Google Cloud kamu. Aktifkan dulu (tombol di bawah), tunggu 1 menit, lalu coba lagi.';
    if (/insufficient|PERMISSION_DENIED/.test(m)) return `Izin Google Drive belum diberikan. Login ulang akunnya dan centang semua izin. (${m})`;
    return m;
  }
  function cloudNote(ok, err) {
    const c = gconf();
    if (ok) { c.cloud_last = nowStamp(); c.cloud_error = ''; } else c.cloud_error = err;
    gsave(c);
  }
  async function findSyncFile(t) {
    const v = await gget(t, 'https://www.googleapis.com/drive/v3/files', { spaces: 'appDataFolder', q: `name = '${SYNC_FILE}' and trashed = false`,
      fields: 'files(id)', orderBy: 'modifiedTime desc', pageSize: '10' });
    return v.files?.[0]?.id || null;
  }
  let cloudChain = Promise.resolve();
  const cloudLock = (f) => { const p = cloudChain.then(f, f); cloudChain = p.catch(() => {}); return p; };
  async function withCloud(f) {
    const c = gconf();
    const a = syncAccount(c);
    if (!a) return null;
    if (a.needs_login) { cloudNote(false, RELOGIN_MSG); throw RELOGIN_MSG; }
    try { return await f(a, await accessToken(c, a)); } catch (e) { const m = driveErr(e); cloudNote(false, m); throw m; }
  }
  const cloudPull = () => cloudLock(async () => {
    const r = await withCloud(async (a, t) => {
      const id = await findSyncFile(t);
      if (!id) { delete driveFile[a.id]; return { enabled: true, email: a.email, json: null }; }
      driveFile[a.id] = id;
      const body = await greq('GET', `https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: `Bearer ${t}` } });
      return { enabled: true, email: a.email, json: body };
    });
    if (!r) return { enabled: false };
    cloudNote(true, '');
    return r;
  });
  async function createSyncFile(auth, body) {
    const b = 'klepi_batas_7f3a91';
    const meta = JSON.stringify({ name: SYNC_FILE, parents: ['appDataFolder'], mimeType: 'application/json' });
    const payload = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${body}\r\n--${b}--`;
    const v = JSON.parse(await greq('POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
      { headers: { Authorization: auth, 'Content-Type': `multipart/related; boundary=${b}` }, body: payload }));
    if (!v.id) throw 'Drive tidak memberi id file';
    return v.id;
  }
  const cloudPush = (json) => cloudLock(async () => {
    const r = await withCloud(async (a, t) => {
      const auth = `Bearer ${t}`;
      let id = driveFile[a.id] || await findSyncFile(t);
      if (id) {
        // HttpURLConnection di Android tidak mengenal PATCH: pakai POST + X-HTTP-Method-Override (didukung Google API)
        try {
          await greq('POST', `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`,
            { headers: { Authorization: auth, 'Content-Type': 'application/json; charset=UTF-8', 'X-HTTP-Method-Override': 'PATCH' }, body: json });
        } catch (e) { if (String(e).startsWith('HTTP 404')) id = await createSyncFile(auth, json); else throw e; }
      } else id = await createSyncFile(auth, json);
      driveFile[a.id] = id;
      return true;
    });
    if (r) cloudNote(true, '');
    return null;
  });

  /* =================================================================== */
  /*  GitHub (port github.rs)                                             */
  /* =================================================================== */
  function ghconf() { try { return { user: '', token: '', cache: null, fetched_at: 0, error: '', ...JSON.parse(rd('github.json') || '{}') }; } catch { return { user: '', token: '', cache: null, fetched_at: 0, error: '' }; } }
  const ghsave = (c) => wr('github.json', JSON.stringify(c));
  const ghstatus = () => { const c = ghconf(); return { user: c.user, hasToken: !!c.token, data: c.cache, fetchedAt: c.fetched_at, error: c.error }; };
  function ghset(user, token) {
    const c = ghconf();
    user = (user || '').trim().replace(/^@/, '').replace(/^https:\/\/github\.com\//, '').replace(/^\/+|\/+$/g, '');
    if (user !== c.user) { c.cache = null; c.fetched_at = 0; }
    c.user = user;
    if (token != null) c.token = String(token).trim();
    c.error = '';
    ghsave(c);
    return ghstatus();
  }
  async function ghget(url, token, accept) {
    const h = { Accept: accept, 'User-Agent': 'Klepi-planner' };
    if (token) h.Authorization = `Bearer ${token}`;
    const r = await http('GET', url, h);
    if (r.status === 0) throw `Jaringan: ${r.body}`;
    if (r.status === 404) throw 'Username GitHub tidak ditemukan';
    if (r.status === 401) throw 'Token GitHub tidak valid atau kedaluwarsa';
    if (r.status === 403 || r.status === 429) throw 'GitHub sedang membatasi permintaan, coba lagi nanti';
    if (r.status >= 400) throw `GitHub HTTP ${r.status}`;
    return r.body;
  }
  const attr = (tag, name) => { const m = tag.match(new RegExp(` ${name}="([^"]*)"`)); return m ? m[1] : null; };
  async function calendarPublic(user) {
    const html = await ghget(`https://github.com/users/${user}/contributions`, '', 'text/html');
    const tips = {};
    for (const m of html.matchAll(/<tool-tip([^>]*)>([^<]*)<\/tool-tip>/g)) {
      const f = attr(m[1], 'for');
      if (f) tips[f] = parseInt((m[2].trim().split(/\s+/)[0] || '').replace(/,/g, ''), 10) || 0;
    }
    const days = [];
    for (const m of html.matchAll(/<td([^>]*)>/g)) {
      const tag = m[1];
      const d = attr(tag, 'data-date');
      if (!d) continue;
      const level = parseInt(attr(tag, 'data-level') || '0', 10) || 0;
      const dc = attr(tag, 'data-count');
      const id = attr(tag, 'id');
      const count = dc != null && !isNaN(+dc) ? +dc : (id && id in tips ? tips[id] : (level > 0 ? level : 0));
      days.push({ d, c: count, l: level });
    }
    if (!days.length) throw 'Grafik kontribusi tidak terbaca';
    days.sort((a, b) => (a.d < b.d ? -1 : 1));
    return { days, total: days.reduce((s, x) => s + x.c, 0) };
  }
  async function calendarToken(user, token) {
    const q = { query: 'query($u:String!){user(login:$u){contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount contributionLevel}}}}}}', variables: { u: user } };
    const r = await http('POST', 'https://api.github.com/graphql', { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'Klepi-planner' }, JSON.stringify(q));
    if (r.status === 401) throw 'Token GitHub tidak valid atau kedaluwarsa';
    if (r.status === 0 || r.status >= 400) throw `GitHub: ${r.status || r.body}`;
    const cal = JSON.parse(r.body)?.data?.user?.contributionsCollection?.contributionCalendar;
    if (!cal) throw 'Username GitHub tidak ditemukan';
    const lvl = { FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
    const days = [];
    (cal.weeks || []).forEach((w) => (w.contributionDays || []).forEach((d) => days.push({ d: d.date, c: d.contributionCount, l: lvl[d.contributionLevel] || 0 })));
    return { days, total: cal.totalContributions || 0 };
  }
  async function ghEvents(user, token) {
    const arr = JSON.parse(await ghget(`https://api.github.com/users/${user}/events?per_page=60`, token, 'application/vnd.github+json'));
    const out = [];
    for (const e of arr) {
      const repo = e.repo?.name || ''; const date = e.created_at || ''; const p = e.payload || {};
      const repoUrl = `https://github.com/${repo}`;
      let r = null;
      switch (e.type) {
        case 'PushEvent': {
          const br = (p.ref || '').replace(/^refs\/heads\//, '');
          const commits = p.commits || [];
          const n = p.size ?? commits.length;
          const msg = commits.length ? firstLine(commits[commits.length - 1].message) : '';
          r = ['push', msg || `Push ke ${br}`, p.head ? `${repoUrl}/commit/${p.head}` : repoUrl, n > 0 ? n : 1];
          break;
        }
        case 'PullRequestEvent': {
          const act = { opened: 'Membuka PR', reopened: 'Membuka lagi PR' }[p.action] || (p.action === 'closed' ? (p.pull_request?.merged ? 'Merge PR' : 'Menutup PR') : null);
          if (!act) break;
          const t = p.pull_request?.title || '';
          const num = p.number || p.pull_request?.number || 0;
          let label = t ? firstLine(t) : num ? `#${num}` : '';
          const headRef = p.pull_request?.head?.ref || '';
          if (headRef && !t) label = `${label} dari ${headRef}`;
          r = ['pr', label ? `${act} ${label}` : act, p.pull_request?.html_url || (num ? `${repoUrl}/pull/${num}` : repoUrl), 1];
          break;
        }
        case 'CreateEvent': {
          const t = { repository: 'Membuat repo baru', branch: `Membuat branch ${p.ref}`, tag: `Membuat tag ${p.ref}` }[p.ref_type];
          if (t) r = ['create', t, repoUrl, 1];
          break;
        }
        case 'IssuesEvent': if (p.action === 'opened') r = ['issue', `Membuka issue: ${firstLine(p.issue?.title)}`, p.issue?.html_url || repoUrl, 1]; break;
        case 'ReleaseEvent': r = ['create', `Rilis ${p.release?.tag_name || ''}`, repoUrl, 1]; break;
        case 'WatchEvent': r = ['star', 'Memberi bintang', repoUrl, 1]; break;
        case 'ForkEvent': r = ['create', 'Fork repo', repoUrl, 1]; break;
      }
      if (r) out.push({ kind: r[0], repo, text: r[1], date, url: r[2], count: r[3] });
    }
    return out;
  }
  async function ghCommits(user, token) {
    try {
      const v = JSON.parse(await ghget(`https://api.github.com/search/commits?q=author:${user}&sort=author-date&order=desc&per_page=15`, token, 'application/vnd.github+json'));
      return (v.items || []).map((c) => ({ repo: c.repository?.full_name || '', msg: firstLine(c.commit?.message), date: c.commit?.author?.date || '', url: c.html_url || '' }));
    } catch { return []; }
  }
  async function ghfetch() {
    const c = ghconf();
    if (!c.user) throw 'Isi username GitHub dulu';
    const settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) }));
    let cal = c.token ? await settle(calendarToken(c.user, c.token)) : null;
    if (!cal || !cal.ok) cal = await settle(calendarPublic(c.user));
    const ev = await settle(ghEvents(c.user, c.token));
    const c2 = ghconf();
    if (c2.user !== c.user) return ghstatus();
    if (!cal.ok && !ev.ok) c2.error = cal.e;
    else {
      c2.cache = { user: c.user, days: cal.ok ? cal.v.days : [], total: cal.ok ? cal.v.total : 0, events: ev.ok ? ev.v : [], commits: await ghCommits(c.user, c.token) };
      c2.fetched_at = Math.floor(Date.now() / 1000);
      c2.error = [cal.ok ? '' : cal.e, ev.ok ? '' : ev.e].filter(Boolean).join('. ');
    }
    ghsave(c2);
    return ghstatus();
  }

  /* =================================================================== */
  /*  Pengingat: dijadwalkan ke AlarmManager Android (jalan walau app tutup) */
  /* =================================================================== */
  const toMin = (s) => { const m = String(s || '').match(/^(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };
  function onDay(e, date, wd) {
    if (e.allDay) return e.date === date;
    return e.repeat === 'weekly' ? e.dow === wd : e.date === date;
  }
  function planReminders(d) {
    try {
      const s = d.settings || {};
      const before = s.notifyBefore ?? 10;
      const out = [];
      const now = Date.now();
      for (let k = 0; k < 2; k++) {
        const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() + k);
        const date = isoD(day); const wd = (day.getDay() + 6) % 7;
        const at = (min) => day.getTime() + min * 60000;
        const evs = (d.events || []).filter((e) => onDay(e, date, wd)).sort((a, b) => (toMin(a.start) || 0) - (toMin(b.start) || 0));
        if (s.morning !== false && at(7 * 60) > now) {
          const n = (d.tasks || []).filter((t) => !t.done && t.due && t.due <= date).length;
          const first = evs.find((e) => !e.allDay);
          out.push({ at: at(7 * 60), title: 'Selamat pagi dari Klepi 🌱', body: `Hari ini ada ${n} tugas dan ${evs.length} agenda.${first ? ` Pertama: ${first.title} jam ${first.start}.` : ''}` });
        }
        if (before > 0) {
          for (const e of evs) {
            const m = toMin(e.start);
            if (e.allDay || m == null || at(m - before) <= now) continue;
            out.push({ at: at(m - before), title: e.title, body: `Mulai ${e.start}${e.place ? ` di ${e.place}` : ''} (${before} menit lagi)` });
          }
          for (const t of d.tasks || []) {
            const m = toMin(t.time);
            if (t.done || t.due !== date || m == null || at(m - before) <= now) continue;
            out.push({ at: at(m - before), title: `Tugas: ${t.title}`, body: `Tenggat jam ${t.time} (${before} menit lagi)` });
          }
        }
      }
      out.sort((a, b) => a.at - b.at);
      N.setReminders(JSON.stringify(out.slice(0, 40)));
    } catch (e) { console.error('pengingat', e); }
  }

  /* =================================================================== */
  /*  Tiruan window.__TAURI__                                             */
  /* =================================================================== */
  const cmds = {
    load_data: () => rd('klepi-data.json'),
    save_data: ({ json, source }) => { wr('klepi-data.json', json); try { planReminders(JSON.parse(json)); } catch {} emit('data-changed', source); },
    widget_states: () => ({}),
    open_widget: () => { throw 'Widget belum tersedia di HP'; },
    close_widget: () => null,
    set_widget_pin: () => null,
    open_main: () => null,
    notify: ({ title, body }) => { N.notify(title, body); },
    get_autostart: () => false,
    set_autostart: () => null,
    export_data: () => N.exportData(`Klepi-cadangan-${isoD(new Date())}.json`, rd('klepi-data.json') || '{}'),
    google_status: () => gstatus(),
    google_connect: ({ clientId, clientSecret, reloginAcct }) => connect(clientId, clientSecret, reloginAcct),
    google_sync: () => sync(),
    google_disconnect: ({ acctId }) => disconnect(acctId),
    google_set_account: ({ acctId, calendar, classroom, excluded }) => { const c = gconf(); const a = c.accounts.find((x) => x.id === acctId); if (a) Object.assign(a, { calendar, classroom, excluded }); gsave(c); },
    cloud_pull: () => cloudPull(),
    cloud_push: ({ json }) => cloudPush(json),
    cloud_set_account: ({ acctId }) => { const c = gconf(); c.sync_acct = acctId || ''; c.cloud_error = ''; gsave(c); },
    google_set_ics: ({ ics }) => { const c = gconf(); c.ics = (ics || []).map((s) => s.trim()).filter(Boolean); gsave(c); },
    github_status: () => ghstatus(),
    github_set: ({ user, token }) => ghset(user, token),
    github_fetch: () => ghfetch(),
    open_url: ({ url }) => { if (!/^https?:\/\//.test(url)) throw 'Link tidak valid'; N.openUrl(url); },
  };

  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args = {}) => {
        const f = cmds[cmd];
        if (!f) throw `Perintah tidak dikenal: ${cmd}`;
        try { return await f(args); } catch (e) { throw typeof e === 'string' ? e : (e?.message || String(e)); }
      },
    },
    window: { getCurrentWindow: () => ({ label: 'main' }) },
    event: { listen: (name, cb) => { (listeners[name] ||= []).push(cb); return Promise.resolve(() => { listeners[name] = listeners[name].filter((x) => x !== cb); }); } },
  };

  // Warna status bar & navigation bar ikut tema
  window.__klepiBars = () => {
    const cs = getComputedStyle(document.documentElement);
    const dark = document.documentElement.dataset.theme === 'dark';
    N.setBars(cs.getPropertyValue('--bg').trim() || '#E7F2DF', cs.getPropertyValue('--sheet').trim() || '#FFFDF7', !dark);
  };
  window.__klepiNight = () => window.__klepiRerender?.();

  // Pengingat awal + sinkron Google tiap 30 menit selama aplikasi terbuka
  try { const d = rd('klepi-data.json'); if (d) planReminders(JSON.parse(d)); } catch {}
  const hasSources = () => { const c = gconf(); return c.accounts.length > 0 || c.ics.length > 0; };
  let lastSync = 0;
  const maybeSync = () => { if (hasSources() && Date.now() - lastSync > 30 * 60000) { lastSync = Date.now(); sync().catch(() => {}); } };
  setTimeout(maybeSync, 4000);
  setInterval(maybeSync, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(maybeSync, 1500); });
})();
