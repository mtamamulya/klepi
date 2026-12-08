// Sinkron Google Calendar + Google Classroom (+ link iCal) untuk Klepi.
// Semua berjalan di Rust (thread latar), jadi tetap jalan walau jendela utama ditutup.
// Token disimpan lokal di google.json, terpisah dari data utama (tidak ikut diekspor).

use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

const SCOPES: &str = "openid email https://www.googleapis.com/auth/calendar.readonly \
https://www.googleapis.com/auth/classroom.courses.readonly \
https://www.googleapis.com/auth/classroom.coursework.me.readonly \
https://www.googleapis.com/auth/drive.appdata";

/// Nama file data di folder tersembunyi Klepi (appDataFolder) di Google Drive.
const SYNC_FILE: &str = "klepi-sync.json";

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Course {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub section: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Acct {
    pub id: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default = "yes")]
    pub calendar: bool,
    #[serde(default = "yes")]
    pub classroom: bool,
    /// id kelas yang TIDAK disinkron
    #[serde(default)]
    pub excluded: Vec<String>,
    #[serde(default)]
    pub courses: Vec<Course>,
    /// izin Google Drive (appdata) sudah diberikan saat login
    #[serde(default)]
    pub drive: bool,
    /// refresh token ditolak Google (kedaluwarsa/dicabut): perlu login ulang
    #[serde(default)]
    pub needs_login: bool,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct GConf {
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub client_secret: String,
    #[serde(default)]
    pub accounts: Vec<Acct>,
    // bidang lama (v1.2), dipindah otomatis ke `accounts`
    #[serde(default, skip_serializing)]
    pub refresh_token: String,
    #[serde(default, skip_serializing)]
    pub email: String,
    #[serde(default)]
    pub ics: Vec<String>,
    #[serde(default)]
    pub last_sync: String,
    #[serde(default)]
    pub last_error: String,
    #[serde(default)]
    pub last_summary: String,
    /// akun yang dipakai untuk sinkron HP <-> laptop (kosong = otomatis)
    #[serde(default)]
    pub sync_acct: String,
    #[serde(default)]
    pub cloud_last: String,
    #[serde(default)]
    pub cloud_error: String,
}
fn yes() -> bool {
    true
}

pub struct GState {
    pub conf: Mutex<GConf>,
    pub busy: Mutex<()>,
    pub access: Mutex<HashMap<String, (String, Instant)>>,
    /// id file sinkron di Drive per akun
    pub drive_file: Mutex<HashMap<String, String>>,
    pub cloud_busy: Mutex<()>,
}

/// Kunci tulis file data, dipakai bersama save_data supaya tidak saling timpa.
pub static DATA_LOCK: Mutex<()> = Mutex::new(());

fn conf_path(app: &AppHandle) -> PathBuf {
    crate::data_dir(app).join("google.json")
}

pub fn load_conf(app: &AppHandle) -> GConf {
    let mut c: GConf = fs::read_to_string(conf_path(app))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    if !c.refresh_token.is_empty() && c.accounts.is_empty() {
        c.accounts.push(Acct { id: rand_str(6), email: std::mem::take(&mut c.email), refresh_token: std::mem::take(&mut c.refresh_token),
            calendar: true, classroom: true, ..Default::default() });
        save_conf(app, &c);
    }
    c
}

fn save_conf(app: &AppHandle, c: &GConf) {
    if let Ok(t) = serde_json::to_string_pretty(c) {
        let _ = crate::write_atomic(&conf_path(app), &t);
    }
}

fn http_err(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(code, r) => {
            let body = r.into_string().unwrap_or_default();
            let msg = serde_json::from_str::<Value>(&body)
                .ok()
                .and_then(|v| {
                    v.pointer("/error/message")
                        .or_else(|| v.get("error_description"))
                        .or_else(|| v.get("error"))
                        .and_then(|m| m.as_str().map(String::from))
                })
                .unwrap_or_else(|| body.clone());
            // endpoint OAuth memberi kode singkat di "error" (mis. invalid_grant): sertakan supaya bisa dikenali
            let kind = serde_json::from_str::<Value>(&body).ok().and_then(|v| v.get("error").and_then(|e| e.as_str()).map(String::from));
            match kind {
                Some(k) if !msg.contains(&k) => format!("HTTP {code}: {msg} ({k})"),
                _ => format!("HTTP {code}: {msg}"),
            }
        }
        other => format!("Jaringan: {other}"),
    }
}

/// Pesan saat refresh token sudah tidak berlaku. Dikenali UI lewat bidang needsLogin, bukan teks ini.
pub const RELOGIN_MSG: &str = "Sesi login Google sudah habis atau aksesnya dicabut. Klik Masuk ulang di Pengaturan.";

fn token_revoked(m: &str) -> bool {
    m.contains("invalid_grant") || m.contains("expired or revoked") || m.contains("Token has been expired")
}

fn mark_needs_login(app: &AppHandle, acct_id: &str, on: bool) {
    let gs = app.state::<GState>();
    gs.access.lock().unwrap().remove(acct_id);
    let mut c = gs.conf.lock().unwrap();
    if let Some(a) = c.accounts.iter_mut().find(|a| a.id == acct_id) {
        if a.needs_login != on {
            a.needs_login = on;
            save_conf(app, &c);
        }
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(Duration::from_secs(25)).build()
}

/* ---------------- OAuth (aplikasi desktop + PKCE + loopback) ---------------- */

fn rand_str(n: usize) -> String {
    let mut b = vec![0u8; n];
    let _ = getrandom::getrandom(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}

fn enc(s: &str) -> String {
    let mut o = String::new();
    for c in s.bytes() {
        if c.is_ascii_alphanumeric() || b"-_.~".contains(&c) {
            o.push(c as char);
        } else {
            o.push_str(&format!("%{c:02X}"));
        }
    }
    o
}

fn dec(s: &str) -> String {
    let b = s.as_bytes();
    let mut o = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                o.push(v);
                i += 3;
                continue;
            }
        }
        o.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&o).into_owned()
}

const PAGE_OK: &str = "<!doctype html><meta charset=utf-8><title>Klepi</title><body style=\"font-family:system-ui;background:#E7F2DF;color:#1E3D2B;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><div style=\"font-size:64px\">🟢</div><h1>Tersambung!</h1><p>Akun Google sudah terhubung ke Klepi. Tab ini boleh ditutup.</p></div>";
const PAGE_FAIL: &str = "<!doctype html><meta charset=utf-8><title>Klepi</title><body style=\"font-family:system-ui;background:#FCE1E8;color:#1E3D2B;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h1>Belum berhasil</h1><p>Izin tidak diberikan. Kembali ke Klepi dan coba lagi.</p></div>";

/// Membuka browser untuk login Google, menunggu kode, lalu menukarnya dengan token.
/// `relogin`: id akun yang sesinya habis; tokennya diganti tanpa mengubah pilihan kelas/kalendernya.
pub fn connect(app: &AppHandle, client_id: String, client_secret: String, relogin: Option<String>) -> Result<String, String> {
    let client_id = client_id.trim().to_string();
    let target = relogin.filter(|s| !s.is_empty()).and_then(|id| {
        app.state::<GState>().conf.lock().unwrap().accounts.iter().find(|a| a.id == id).map(|a| (a.id.clone(), a.email.clone()))
    });
    let mut client_secret = client_secret.trim().to_string();
    if client_secret.is_empty() {
        client_secret = app.state::<GState>().conf.lock().unwrap().client_secret.clone();
    }
    if !client_id.ends_with(".apps.googleusercontent.com") {
        return Err("Client ID tidak valid. Bentuknya seperti 12345-abc.apps.googleusercontent.com".into());
    }
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let verifier = rand_str(48);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = rand_str(12);
    let mut url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent%20select_account",
        enc(&client_id), enc(&redirect), enc(SCOPES), challenge, state
    );
    if let Some((_, em)) = target.as_ref().filter(|t| !t.1.is_empty()) {
        url.push_str(&format!("&login_hint={}", enc(em)));
    }
    open::that_detached(&url).map_err(|e| format!("Tidak bisa membuka browser: {e}"))?;

    // tunggu maksimal 5 menit
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(300);
    let code = loop {
        if Instant::now() > deadline {
            return Err("Waktu login habis. Coba hubungkan lagi.".into());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let mut line = String::new();
                let _ = BufReader::new(&stream).read_line(&mut line);
                let path = line.split_whitespace().nth(1).unwrap_or("");
                let q: HashMap<String, String> = path
                    .split_once('?')
                    .map(|(_, q)| q)
                    .unwrap_or("")
                    .split('&')
                    .filter_map(|kv| kv.split_once('=').map(|(k, v)| (k.to_string(), dec(v))))
                    .collect();
                if q.get("state") != Some(&state) {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    continue;
                }
                let ok = q.contains_key("code");
                let page = if ok { PAGE_OK } else { PAGE_FAIL };
                let _ = stream.write_all(
                    format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", page.len(), page).as_bytes(),
                );
                if let Some(c) = q.get("code") {
                    break c.clone();
                }
                return Err(format!("Login dibatalkan ({})", q.get("error").cloned().unwrap_or_default()));
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(200)),
            Err(e) => return Err(e.to_string()),
        }
    };

    let tok: Value = agent()
        .post("https://oauth2.googleapis.com/token")
        .send_form(&[
            ("client_id", client_id.as_str()),
            ("client_secret", client_secret.as_str()),
            ("code", code.as_str()),
            ("code_verifier", verifier.as_str()),
            ("grant_type", "authorization_code"),
            ("redirect_uri", redirect.as_str()),
        ])
        .map_err(http_err)?
        .into_json()
        .map_err(|e| e.to_string())?;
    let refresh = tok.get("refresh_token").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let access = tok.get("access_token").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let drive = tok.get("scope").and_then(|v| v.as_str()).unwrap_or("").contains("drive.appdata");
    if refresh.is_empty() {
        return Err("Google tidak memberi refresh token. Hapus akses Klepi di myaccount.google.com/permissions lalu coba lagi.".into());
    }
    // cari tahu email akun ini
    let email = agent()
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .set("Authorization", &format!("Bearer {access}"))
        .call()
        .ok()
        .and_then(|r| r.into_json::<Value>().ok())
        .and_then(|v| v.get("email").and_then(|e| e.as_str()).map(String::from))
        .unwrap_or_default();
    if let Some((_, want)) = target.as_ref() {
        if !want.is_empty() && !email.is_empty() && !want.eq_ignore_ascii_case(&email) {
            let _ = agent().post("https://oauth2.googleapis.com/revoke").send_form(&[("token", refresh.as_str())]);
            return Err(format!("Kamu masuk dengan {email}, bukan {want}. Klik Masuk ulang lagi dan pilih akun {want}."));
        }
    }
    let gs = app.state::<GState>();
    let acct_id = {
        let mut c = gs.conf.lock().unwrap();
        c.client_id = client_id;
        c.client_secret = client_secret;
        c.last_error.clear();
        let tid = target.as_ref().map(|t| t.0.clone()).unwrap_or_default();
        let id = match c.accounts.iter_mut().find(|a| (!email.is_empty() && a.email.eq_ignore_ascii_case(&email)) || (!tid.is_empty() && a.id == tid)) {
            Some(a) => {
                // kelas yang dipilih, saklar Calendar/Classroom, dll. tetap
                a.refresh_token = refresh;
                a.drive = drive;
                a.needs_login = false;
                if a.email.is_empty() {
                    a.email = email.clone();
                }
                a.id.clone()
            }
            None => {
                let id = rand_str(6);
                c.accounts.push(Acct { id: id.clone(), email: email.clone(), refresh_token: refresh, calendar: true, classroom: true, drive, ..Default::default() });
                id
            }
        };
        save_conf(app, &c);
        id
    };
    let exp = tok.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(3000);
    gs.access.lock().unwrap().insert(acct_id, (access, Instant::now() + Duration::from_secs(exp.saturating_sub(60))));
    sync(app).map(|s| if email.is_empty() { s } else { format!("{email}: {s}") })
}

pub fn disconnect(app: &AppHandle, acct_id: &str) {
    let gs = app.state::<GState>();
    let token = {
        let mut c = gs.conf.lock().unwrap();
        let t = c.accounts.iter().find(|a| a.id == acct_id).map(|a| a.refresh_token.clone()).unwrap_or_default();
        c.accounts.retain(|a| a.id != acct_id);
        c.last_error.clear();
        if c.sync_acct == acct_id {
            c.sync_acct.clear();
        }
        save_conf(app, &c);
        t
    };
    gs.access.lock().unwrap().remove(acct_id);
    if !token.is_empty() {
        let _ = agent().post("https://oauth2.googleapis.com/revoke").send_form(&[("token", token.as_str())]);
    }
    let _ = sync(app);
}

fn access_token(app: &AppHandle, acct: &Acct) -> Result<String, String> {
    let gs = app.state::<GState>();
    if let Some((t, exp)) = gs.access.lock().unwrap().get(&acct.id).cloned() {
        if Instant::now() < exp {
            return Ok(t);
        }
    }
    let c = gs.conf.lock().unwrap().clone();
    let tok: Value = agent()
        .post("https://oauth2.googleapis.com/token")
        .send_form(&[
            ("client_id", c.client_id.as_str()),
            ("client_secret", c.client_secret.as_str()),
            ("refresh_token", acct.refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .map_err(|e| {
            let m = http_err(e);
            if token_revoked(&m) {
                mark_needs_login(app, &acct.id, true);
                RELOGIN_MSG.to_string()
            } else {
                m
            }
        })?
        .into_json()
        .map_err(|e| e.to_string())?;
    let t = tok.get("access_token").and_then(|v| v.as_str()).ok_or("Token kosong")?.to_string();
    let exp = tok.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(3000);
    gs.access.lock().unwrap().insert(acct.id.clone(), (t.clone(), Instant::now() + Duration::from_secs(exp.saturating_sub(60))));
    Ok(t)
}

fn get(token: &str, url: &str, q: &[(&str, &str)]) -> Result<Value, String> {
    let mut r = agent().get(url).set("Authorization", &format!("Bearer {token}"));
    for (k, v) in q {
        r = r.query(k, v);
    }
    r.call().map_err(http_err)?.into_json().map_err(|e| e.to_string())
}

/// Ambil semua halaman (nextPageToken) dan gabungkan isi array `key`.
fn get_all(token: &str, url: &str, q: &[(&str, &str)], key: &str) -> Result<Vec<Value>, String> {
    let mut out = Vec::new();
    let mut page = String::new();
    for _ in 0..10 {
        let mut qq: Vec<(&str, &str)> = q.to_vec();
        if !page.is_empty() {
            qq.push(("pageToken", page.as_str()));
        }
        let v = get(token, url, &qq)?;
        if let Some(a) = v.get(key).and_then(|a| a.as_array()) {
            out.extend(a.iter().cloned());
        }
        match v.get("nextPageToken").and_then(|p| p.as_str()) {
            Some(p) => page = p.to_string(),
            None => break,
        }
    }
    Ok(out)
}

/* ---------------- konversi ---------------- */

const PALETTE: [&str; 6] = ["langit", "ungu", "lapis", "pisang", "pandan", "gula"];

fn hhmm(dt: &DateTime<Local>) -> String {
    dt.format("%H:%M").to_string()
}

fn parse_rfc3339(s: &str) -> Option<DateTime<Local>> {
    DateTime::parse_from_rfc3339(s).ok().map(|d| d.with_timezone(&Local))
}

/// Buang tag HTML sederhana dari deskripsi Calendar.
fn strip_html(s: &str) -> String {
    let s = s.replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n").replace("</p>", "\n").replace("</li>", "\n");
    let mut out = String::new();
    let mut tag = false;
    for c in s.chars() {
        match c {
            '<' => tag = true,
            '>' => tag = false,
            _ if !tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").trim().to_string()
}

fn gcal_event(e: &Value, color: &str, cal_name: &str, skip_classroom: bool) -> Option<Value> {
    if e.get("status").and_then(|s| s.as_str()) == Some("cancelled") {
        return None;
    }
    let raw_desc = e.get("description").and_then(|s| s.as_str()).unwrap_or("");
    // Classroom otomatis membuat agenda "Assignment: ..." di kalender kelas. Itu sudah ada di Tugas, jadi jangan dobel.
    if skip_classroom && raw_desc.contains("classroom.google.com") {
        return None;
    }
    let desc = strip_html(raw_desc);
    let meet = e.get("hangoutLink").and_then(|s| s.as_str()).map(String::from).or_else(|| {
        e.pointer("/conferenceData/entryPoints")?.as_array()?.iter()
            .find(|p| p.get("entryPointType").and_then(|t| t.as_str()) == Some("video"))?
            .get("uri")?.as_str().map(String::from)
    }).unwrap_or_default();
    let organizer = e.pointer("/organizer/displayName").or_else(|| e.pointer("/organizer/email")).and_then(|s| s.as_str()).unwrap_or("");
    let guests = e.get("attendees").and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0);
    let title = e.get("summary").and_then(|s| s.as_str()).unwrap_or("(Tanpa judul)");
    let id = e.get("id")?.as_str()?;
    let place = e.get("location").and_then(|s| s.as_str()).unwrap_or("");
    let link = e.get("htmlLink").and_then(|s| s.as_str()).unwrap_or("");
    let start = e.get("start")?;
    let end = e.get("end");
    if let Some(d) = start.get("date").and_then(|s| s.as_str()) {
        return Some(json!({ "id": format!("g_{id}_{d}"), "title": title, "date": d, "start": "00:00", "end": "", "allDay": true,
            "place": place, "color": color, "repeat": "once", "source": "google", "link": link, "cal": cal_name,
            "desc": desc, "meet": meet, "organizer": organizer, "guests": guests }));
    }
    let s = parse_rfc3339(start.get("dateTime")?.as_str()?)?;
    let en = end.and_then(|e| e.get("dateTime")).and_then(|v| v.as_str()).and_then(parse_rfc3339);
    let end_s = match en {
        Some(x) if x.date_naive() == s.date_naive() => hhmm(&x),
        Some(_) => "23:59".to_string(),
        None => String::new(),
    };
    Some(json!({ "id": format!("g_{id}"), "title": title, "date": s.format("%Y-%m-%d").to_string(), "start": hhmm(&s), "end": end_s,
        "place": place, "color": color, "repeat": "once", "source": "google", "link": link, "cal": cal_name,
        "desc": desc, "meet": meet, "organizer": organizer, "guests": guests }))
}

fn sync_calendar(token: &str, skip_classroom: bool) -> Result<(Vec<Value>, String), String> {
    let cals = get_all(token, "https://www.googleapis.com/calendar/v3/users/me/calendarList", &[("minAccessRole", "reader")], "items")?;
    let now = Utc::now();
    let tmin = (now - chrono::Duration::days(14)).to_rfc3339();
    let tmax = (now + chrono::Duration::days(90)).to_rfc3339();
    let mut out = Vec::new();
    let mut email = String::new();
    let mut i = 0;
    for c in &cals {
        let primary = c.get("primary").and_then(|v| v.as_bool()).unwrap_or(false);
        if primary {
            email = c.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        }
        // hanya kalender yang dicentang (tampil) di Google Calendar
        if !primary && !c.get("selected").and_then(|v| v.as_bool()).unwrap_or(false) {
            continue;
        }
        let Some(id) = c.get("id").and_then(|v| v.as_str()) else { continue };
        let name = c.get("summaryOverride").or_else(|| c.get("summary")).and_then(|v| v.as_str()).unwrap_or("");
        let color = PALETTE[i % PALETTE.len()];
        i += 1;
        let url = format!("https://www.googleapis.com/calendar/v3/calendars/{}/events", enc(id));
        let evs = match get_all(token, &url, &[("timeMin", &tmin), ("timeMax", &tmax), ("singleEvents", "true"), ("orderBy", "startTime"), ("maxResults", "250")], "items") {
            Ok(v) => v,
            Err(_) => continue, // satu kalender gagal tidak menggagalkan semuanya
        };
        out.extend(evs.iter().filter_map(|e| gcal_event(e, color, name, skip_classroom)));
    }
    Ok((out, email))
}

fn due_local(cw: &Value) -> (Option<String>, String) {
    let Some(d) = cw.get("dueDate") else { return (None, String::new()) };
    let y = d.get("year").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
    let m = d.get("month").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let dd = d.get("day").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let Some(date) = NaiveDate::from_ymd_opt(y, m, dd) else { return (None, String::new()) };
    match cw.get("dueTime") {
        Some(t) if t.as_object().map_or(false, |o| !o.is_empty()) => {
            let h = t.get("hours").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let mi = t.get("minutes").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let naive = NaiveDateTime::new(date, chrono::NaiveTime::from_hms_opt(h, mi, 0).unwrap_or_default());
            let local = Utc.from_utc_datetime(&naive).with_timezone(&Local);
            (Some(local.format("%Y-%m-%d").to_string()), hhmm(&local))
        }
        _ => (Some(date.format("%Y-%m-%d").to_string()), String::new()),
    }
}

/// Ringkas daftar materi/lampiran Classroom jadi {type, title, url, thumb}.
fn materials(v: &Value) -> Vec<Value> {
    let Some(arr) = v.as_array() else { return vec![] };
    arr.iter().filter_map(|m| {
        if let Some(d) = m.pointer("/driveFile/driveFile").or_else(|| m.get("driveFile")) {
            return Some(json!({ "type": "drive", "title": d.get("title")?.as_str()?, "url": d.get("alternateLink").and_then(|x| x.as_str()).unwrap_or(""),
                "thumb": d.get("thumbnailUrl").and_then(|x| x.as_str()).unwrap_or("") }));
        }
        if let Some(y) = m.get("youtubeVideo") {
            return Some(json!({ "type": "youtube", "title": y.get("title").and_then(|x| x.as_str()).unwrap_or("Video"), "url": y.get("alternateLink").and_then(|x| x.as_str()).unwrap_or(""),
                "thumb": y.get("thumbnailUrl").and_then(|x| x.as_str()).unwrap_or("") }));
        }
        if let Some(l) = m.get("link") {
            let url = l.get("url")?.as_str()?;
            return Some(json!({ "type": "link", "title": l.get("title").and_then(|x| x.as_str()).unwrap_or(url), "url": url, "thumb": "" }));
        }
        if let Some(f) = m.get("form") {
            return Some(json!({ "type": "form", "title": f.get("title").and_then(|x| x.as_str()).unwrap_or("Formulir"), "url": f.get("formUrl").and_then(|x| x.as_str()).unwrap_or(""), "thumb": "" }));
        }
        None
    }).collect()
}

fn sync_classroom(token: &str, excluded: &[String], email: &str) -> Result<(Vec<Value>, Vec<Course>), String> {
    let courses = get_all(token, "https://classroom.googleapis.com/v1/courses", &[("courseStates", "ACTIVE"), ("studentId", "me"), ("pageSize", "50")], "courses")?;
    let today = Local::now().date_naive();
    let mut out = Vec::new();
    let mut list = Vec::new();
    for c in &courses {
        let Some(cid) = c.get("id").and_then(|v| v.as_str()) else { continue };
        let cname = c.get("name").and_then(|v| v.as_str()).unwrap_or("Kelas");
        list.push(Course { id: cid.to_string(), name: cname.to_string(), section: c.get("section").and_then(|v| v.as_str()).unwrap_or("").to_string() });
        if excluded.iter().any(|x| x == cid) {
            continue;
        }
        let base = format!("https://classroom.googleapis.com/v1/courses/{cid}");
        let works = match get_all(token, &format!("{base}/courseWork"), &[("courseWorkStates", "PUBLISHED"), ("pageSize", "60"), ("orderBy", "updateTime desc")], "courseWork") {
            Ok(w) => w,
            Err(_) => continue,
        };
        if works.is_empty() {
            continue;
        }
        let subs = get_all(token, &format!("{base}/courseWork/-/studentSubmissions"), &[("userId", "me"), ("pageSize", "100")], "studentSubmissions").unwrap_or_default();
        let subm: HashMap<String, &Value> = subs
            .iter()
            .filter_map(|s| Some((s.get("courseWorkId")?.as_str()?.to_string(), s)))
            .collect();
        let section = c.get("section").and_then(|v| v.as_str()).unwrap_or("");
        let room = c.get("room").and_then(|v| v.as_str()).unwrap_or("");
        for w in &works {
            let Some(wid) = w.get("id").and_then(|v| v.as_str()) else { continue };
            let (due, time) = due_local(w);
            let sub = subm.get(wid);
            let st = sub.and_then(|s| s.get("state")).and_then(|v| v.as_str()).unwrap_or("");
            // RETURNED juga bisa berarti dosen mengembalikan tanpa pernah dikumpulkan (status Missing di Classroom),
            // jadi cek riwayatnya: hanya dianggap dikumpulkan kalau pernah TURNED_IN.
            let ever_turned_in = sub
                .and_then(|s| s.get("submissionHistory"))
                .and_then(|h| h.as_array())
                .map_or(false, |h| h.iter().any(|x| x.pointer("/stateHistory/state").and_then(|v| v.as_str()) == Some("TURNED_IN")));
            let turned_in = st == "TURNED_IN" || (st == "RETURNED" && ever_turned_in);
            let late = sub.and_then(|s| s.get("late")).and_then(|v| v.as_bool()).unwrap_or(false);
            let grade = sub.and_then(|s| s.get("assignedGrade").or_else(|| s.get("draftGrade"))).and_then(|v| v.as_f64());
            let mine = sub.and_then(|s| s.pointer("/assignmentSubmission/attachments")).map(materials).unwrap_or_default();
            // lewati tugas lama yang sudah dikumpulkan atau tanpa tenggat dan sudah lama
            if let Some(d) = &due {
                if let Ok(nd) = NaiveDate::parse_from_str(d, "%Y-%m-%d") {
                    if turned_in && (today - nd).num_days() > 14 {
                        continue;
                    }
                    if turned_in && (today - nd).num_days() > 60 || (today - nd).num_days() > 150 {
                        continue;
                    }
                }
            } else if turned_in {
                continue;
            }
            out.push(json!({
                "id": format!("c_{wid}"), "title": w.get("title").and_then(|v| v.as_str()).unwrap_or("Tugas"),
                "due": due, "time": time, "label": cname, "source": "classroom",
                "link": w.get("alternateLink").and_then(|v| v.as_str()).unwrap_or(""),
                "desc": w.get("description").and_then(|v| v.as_str()).unwrap_or(""),
                "remoteDone": turned_in,
                "kind": w.get("workType").and_then(|v| v.as_str()).unwrap_or(""),
                "state": st, "late": late, "grade": grade, "points": w.get("maxPoints").and_then(|v| v.as_f64()),
                "materials": w.get("materials").map(materials).unwrap_or_default(), "mine": mine,
                "course": cname, "account": email, "courseId": cid, "section": section, "room": room,
                "courseCreated": c.get("creationTime").and_then(|v| v.as_str()).map(|v| v.chars().take(10).collect::<String>()),
                "posted": w.get("creationTime").and_then(|v| v.as_str()).and_then(parse_rfc3339).map(|d| d.format("%Y-%m-%d").to_string()),
                "topicId": w.get("topicId").and_then(|v| v.as_str()).unwrap_or(""),
            }));
        }
    }
    Ok((out, list))
}

/* ---------------- iCal (tanpa login) ---------------- */

fn ics_dt(v: &str, params: &str) -> Option<(String, String, bool)> {
    let v = v.trim();
    if params.contains("VALUE=DATE") || v.len() == 8 {
        let d = NaiveDate::parse_from_str(v, "%Y%m%d").ok()?;
        return Some((d.format("%Y-%m-%d").to_string(), String::new(), true));
    }
    let naive = NaiveDateTime::parse_from_str(v.trim_end_matches('Z'), "%Y%m%dT%H%M%S").ok()?;
    let local = if v.ends_with('Z') {
        Utc.from_utc_datetime(&naive).with_timezone(&Local)
    } else {
        // TZID lokal: anggap zona waktu komputer
        Local.from_local_datetime(&naive).single()?
    };
    Some((local.format("%Y-%m-%d").to_string(), hhmm(&local), false))
}

fn parse_ics(body: &str, color: &str, idx: usize) -> Vec<Value> {
    // gabungkan baris lanjutan (diawali spasi)
    let mut lines: Vec<String> = Vec::new();
    for l in body.lines() {
        if (l.starts_with(' ') || l.starts_with('\t')) && !lines.is_empty() {
            lines.last_mut().unwrap().push_str(&l[1..]);
        } else {
            lines.push(l.to_string());
        }
    }
    let today = Local::now().date_naive();
    let mut out = Vec::new();
    let mut cur: Option<HashMap<String, (String, String)>> = None;
    for l in lines {
        if l == "BEGIN:VEVENT" {
            cur = Some(HashMap::new());
            continue;
        }
        if l == "END:VEVENT" {
            if let Some(m) = cur.take() {
                let g = |k: &str| m.get(k).cloned().unwrap_or_default();
                let (sv, sp) = g("DTSTART");
                let Some((date, start, all)) = ics_dt(&sv, &sp) else { continue };
                let (ev, ep) = g("DTEND");
                let end = ics_dt(&ev, &ep).filter(|e| e.0 == date && !all).map(|e| e.1).unwrap_or_default();
                let unesc = |s: String| s.replace("\\,", ",").replace("\\;", ";").replace("\\n", " ").replace("\\\\", "\\");
                let title = unesc(g("SUMMARY").0);
                let place = unesc(g("LOCATION").0);
                let uid = g("UID").0;
                let rrule = g("RRULE").0;
                let weekly = rrule.contains("FREQ=WEEKLY") && !rrule.contains("INTERVAL=2");
                let nd = NaiveDate::parse_from_str(&date, "%Y-%m-%d").unwrap_or(today);
                if !weekly && ((today - nd).num_days() > 14 || (nd - today).num_days() > 120) {
                    continue;
                }
                if weekly {
                    // berhenti kalau UNTIL sudah lewat
                    if let Some(u) = rrule.split(';').find_map(|p| p.strip_prefix("UNTIL=")) {
                        if let Ok(ud) = NaiveDate::parse_from_str(&u[..8.min(u.len())], "%Y%m%d") {
                            if ud < today {
                                continue;
                            }
                        }
                    }
                }
                use chrono::Datelike;
                let mut e = json!({ "id": format!("i{idx}_{uid}_{date}"), "title": if title.is_empty() { "(Tanpa judul)".into() } else { title },
                    "date": date, "start": if all { "00:00".into() } else { start }, "end": end, "allDay": all,
                    "place": place, "color": color, "repeat": if weekly && !all { "weekly" } else { "once" }, "source": "ical" });
                if weekly && !all {
                    e["dow"] = json!(nd.weekday().num_days_from_monday());
                }
                out.push(e);
            }
            continue;
        }
        if let Some(m) = cur.as_mut() {
            if let Some((k, v)) = l.split_once(':') {
                let (name, params) = k.split_once(';').unwrap_or((k, ""));
                m.entry(name.to_string()).or_insert((v.to_string(), params.to_string()));
            }
        }
    }
    out
}

fn sync_ics(urls: &[String]) -> (Vec<Value>, Vec<String>) {
    let mut out = Vec::new();
    let mut errs = Vec::new();
    for (i, u) in urls.iter().enumerate() {
        let url = u.trim().replacen("webcal://", "https://", 1);
        if url.is_empty() {
            continue;
        }
        match agent().get(&url).call() {
            Ok(r) => match r.into_string() {
                Ok(b) if b.contains("BEGIN:VCALENDAR") => out.extend(parse_ics(&b, PALETTE[(i + 2) % PALETTE.len()], i)),
                _ => errs.push(format!("Link iCal ke-{} bukan file kalender", i + 1)),
            },
            Err(e) => errs.push(format!("Link iCal ke-{}: {}", i + 1, http_err(e))),
        }
    }
    (out, errs)
}

/* ---------------- gabungkan ke data Klepi ---------------- */

/// None = bagian itu tidak diubah. Some(list) = ganti item dari sumber itu.
fn dedupe_by_id(v: Vec<Value>) -> Vec<Value> {
    let mut seen = std::collections::HashSet::new();
    v.into_iter().filter(|e| seen.insert(e.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string())).collect()
}

/// Tugas yang sama di beberapa akun (id sama): pakai status terbaik. Sudah dikumpulkan menang, lalu yang sudah dinilai.
fn dedupe_tasks(v: Vec<Value>) -> Vec<Value> {
    let rank = |t: &Value| -> i32 {
        let done = t.get("remoteDone").and_then(|x| x.as_bool()).unwrap_or(false) as i32;
        let graded = t.get("grade").map_or(false, |g| !g.is_null()) as i32;
        done * 2 + graded
    };
    let mut order: Vec<String> = Vec::new();
    let mut best: HashMap<String, Value> = HashMap::new();
    let mut accts: HashMap<String, Vec<String>> = HashMap::new();
    for t in v {
        let id = t.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let acc = t.get("account").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let list = accts.entry(id.clone()).or_default();
        if !acc.is_empty() && !list.contains(&acc) {
            list.push(acc);
        }
        match best.get(&id) {
            None => {
                order.push(id.clone());
                best.insert(id, t);
            }
            Some(prev) if rank(&t) > rank(prev) => {
                best.insert(id, t);
            }
            _ => {}
        }
    }
    order
        .into_iter()
        .filter_map(|id| {
            let mut t = best.remove(&id)?;
            if let Some(l) = accts.get(&id).filter(|l| l.len() > 1) {
                t["accounts"] = json!(l);
            }
            Some(t)
        })
        .collect()
}

fn merge(app: &AppHandle, gcal: Option<Vec<Value>>, classroom: Option<Vec<Value>>, ical: Option<Vec<Value>>) -> Result<(), String> {
    let _g = DATA_LOCK.lock().unwrap();
    let path = crate::data_file(app);
    let mut data: Value = fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({}));
    if !data.is_object() {
        data = json!({});
    }
    for k in ["events", "tasks"] {
        if !data.get(k).map_or(false, |v| v.is_array()) {
            data[k] = json!([]);
        }
    }
    let src = |v: &Value| v.get("source").and_then(|s| s.as_str()).unwrap_or("").to_string();

    if gcal.is_some() || ical.is_some() {
        let evs = data["events"].as_array_mut().unwrap();
        if let Some(g) = &gcal {
            evs.retain(|e| src(e) != "google");
            evs.extend(g.iter().cloned());
        }
        if let Some(i) = &ical {
            evs.retain(|e| src(e) != "ical");
            evs.extend(i.iter().cloned());
        }
    }
    if let Some(cl) = classroom {
        let tasks = data["tasks"].as_array_mut().unwrap();
        let old: HashMap<String, Value> = tasks
            .iter()
            .filter(|t| src(t) == "classroom")
            .filter_map(|t| Some((t.get("id")?.as_str()?.to_string(), t.clone())))
            .collect();
        tasks.retain(|t| src(t) != "classroom");
        let today = Local::now().format("%Y-%m-%d").to_string();
        for mut n in cl {
            let id = n["id"].as_str().unwrap_or("").to_string();
            let remote_done = n["remoteDone"].as_bool().unwrap_or(false);
            let prev = old.get(&id);
            // simpan yang diatur sendiri di Klepi
            for k in ["priority", "subtasks", "notes", "focus", "localDone"] {
                if let Some(v) = prev.and_then(|p| p.get(k)) {
                    n[k] = v.clone();
                }
            }
            if n.get("priority").is_none() {
                n["priority"] = json!(1);
            }
            // Status ikut Classroom. Centang di Klepi hanya dihitung kalau kamu sendiri yang mencentangnya (localDone).
            let local_done = n.get("localDone").and_then(|v| v.as_bool()).unwrap_or(false);
            let done = local_done || remote_done;
            n["done"] = json!(done);
            n["doneAt"] = if done { prev.and_then(|p| p.get("doneAt")).filter(|v| !v.is_null()).cloned().unwrap_or(json!(today)) } else { Value::Null };
            n["repeat"] = json!("none");
            tasks.push(n);
        }
    }
    let txt = serde_json::to_string(&data).map_err(|e| e.to_string())?;
    crate::write_atomic(&path, &txt).map_err(|e| e.to_string())?;
    crate::update_reminders(&app.state::<crate::AppState>(), &data);
    let _ = app.emit("data-changed", "google");
    Ok(())
}

/// Sinkron penuh. Aman dipanggil dari thread mana pun; panggilan ganda ditolak.
/// Sinkron penuh semua akun. Aman dipanggil dari thread mana pun; panggilan ganda ditolak.
pub fn sync(app: &AppHandle) -> Result<String, String> {
    let gs = app.state::<GState>();
    let Ok(_busy) = gs.busy.try_lock() else { return Err("Sedang sinkron, tunggu sebentar".into()) };
    let c = gs.conf.lock().unwrap().clone();
    let mut parts = Vec::new();
    let mut errs = Vec::new();
    let mut gcal: Vec<Value> = Vec::new();
    let mut classroom: Vec<Value> = Vec::new();
    let mut cal_failed = false;
    let mut cls_failed = false;
    let mut course_lists: HashMap<String, Vec<Course>> = HashMap::new();
    let mut emails: HashMap<String, String> = HashMap::new();
    let (mut n_cal, mut n_cls) = (0, 0);
    let mut relogin = 0;

    for a in &c.accounts {
        let who = if a.email.is_empty() { "Akun Google".to_string() } else { a.email.clone() };
        // akun yang perlu login ulang: data lamanya dipertahankan, pesannya tampil di kartu akun
        if a.needs_login {
            relogin += 1;
            cal_failed = true;
            cls_failed = true;
            continue;
        }
        let tok = match access_token(app, a) {
            Ok(t) => t,
            Err(e) if e == RELOGIN_MSG => {
                relogin += 1;
                cal_failed = true;
                cls_failed = true;
                continue;
            }
            Err(e) => {
                errs.push(format!("{who}: {e}"));
                cal_failed = true;
                cls_failed = true;
                continue;
            }
        };
        if a.calendar {
            match sync_calendar(&tok, a.classroom) {
                Ok((mut v, em)) => {
                    let em2 = if a.email.is_empty() { em } else { a.email.clone() };
                    for e in v.iter_mut() {
                        e["account"] = json!(em2);
                    }
                    n_cal += v.len();
                    if !em2.is_empty() && a.email.is_empty() {
                        emails.insert(a.id.clone(), em2);
                    }
                    gcal.extend(v);
                }
                Err(e) => {
                    errs.push(format!("{who} Calendar: {e}"));
                    cal_failed = true;
                }
            }
        }
        // daftar kelas selalu diambil supaya bisa dipilih di Pengaturan
        match sync_classroom(&tok, if a.classroom { &a.excluded } else { &[] }, &a.email) {
            Ok((v, list)) => {
                course_lists.insert(a.id.clone(), list);
                if a.classroom {
                    n_cls += v.len();
                    classroom.extend(v);
                }
            }
            Err(e) => {
                if a.classroom {
                    errs.push(format!("{who} Classroom: {e}"));
                    cls_failed = true;
                }
            }
        }
    }
    // Kelas/agenda yang sama bisa muncul di beberapa akun: gabungkan jadi satu.
    let classroom = dedupe_tasks(classroom);
    let gcal = dedupe_by_id(gcal);
    let (n_cal, n_cls) = if n_cal + n_cls > 0 { (gcal.len(), classroom.len()) } else { (n_cal, n_cls) };
    if !c.accounts.is_empty() {
        parts.push(format!("{n_cal} agenda Calendar"));
        parts.push(format!("{n_cls} tugas Classroom"));
    }
    let (ics, ics_err) = sync_ics(&c.ics);
    if !c.ics.is_empty() {
        parts.push(format!("{} agenda iCal", ics.len()));
    }
    errs.extend(ics_err);
    // kalau satu akun gagal, jangan hapus data lama dari sumber itu
    merge(app, if cal_failed { None } else { Some(gcal) }, if cls_failed { None } else { Some(classroom) }, Some(ics))?;

    if relogin > 0 {
        parts.push(format!("{relogin} akun perlu masuk ulang"));
    }
    let summary = if parts.is_empty() { "Belum ada yang disinkronkan".to_string() } else { parts.join(", ") };
    {
        let mut cc = gs.conf.lock().unwrap();
        for a in cc.accounts.iter_mut() {
            if let Some(l) = course_lists.remove(&a.id) {
                a.courses = l;
            }
            if let Some(e) = emails.remove(&a.id) {
                a.email = e;
            }
        }
        cc.last_sync = Local::now().format("%Y-%m-%d %H:%M").to_string();
        cc.last_error = errs.join(" | ");
        cc.last_summary = summary.clone();
        save_conf(app, &cc);
    }
    let _ = app.emit("google-changed", ());
    if errs.is_empty() {
        Ok(summary)
    } else {
        Err(errs.join(" | "))
    }
}

pub fn has_sources(app: &AppHandle) -> bool {
    let c = app.state::<GState>().conf.lock().unwrap().clone();
    !c.accounts.is_empty() || !c.ics.is_empty()
}

pub fn set_account(app: &AppHandle, acct_id: &str, calendar: bool, classroom: bool, excluded: Vec<String>) {
    let gs = app.state::<GState>();
    let mut c = gs.conf.lock().unwrap();
    if let Some(a) = c.accounts.iter_mut().find(|a| a.id == acct_id) {
        a.calendar = calendar;
        a.classroom = classroom;
        a.excluded = excluded;
    }
    save_conf(app, &c);
}

pub fn set_ics(app: &AppHandle, ics: Vec<String>) {
    let gs = app.state::<GState>();
    let mut c = gs.conf.lock().unwrap();
    c.ics = ics.into_iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    save_conf(app, &c);
}

pub fn status(app: &AppHandle) -> Value {
    let c = app.state::<GState>().conf.lock().unwrap().clone();
    let accounts: Vec<Value> = c.accounts.iter().map(|a| json!({
        "id": a.id, "email": a.email, "calendar": a.calendar, "classroom": a.classroom, "excluded": a.excluded, "needsLogin": a.needs_login,
        "courses": a.courses.iter().map(|x| json!({"id": x.id, "name": x.name, "section": x.section})).collect::<Vec<_>>(),
    })).collect();
    json!({
        "connected": !c.accounts.is_empty(), "accounts": accounts, "clientId": c.client_id, "hasSecret": !c.client_secret.is_empty(),
        "ics": c.ics, "lastSync": c.last_sync, "lastError": c.last_error, "lastSummary": c.last_summary,
        "cloud": cloud_status(&c),
    })
}

/* ---------------- sinkron data HP <-> laptop lewat Google Drive (appDataFolder) ----------------
   Rust hanya mengangkut file; penggabungan per item dilakukan di store.js supaya sama persis
   dengan versi HP (bridge.js). */

fn sync_account(c: &GConf) -> Option<Acct> {
    if !c.sync_acct.is_empty() {
        if let Some(a) = c.accounts.iter().find(|a| a.id == c.sync_acct && a.drive) {
            return Some(a.clone());
        }
    }
    c.accounts.iter().find(|a| a.drive).cloned()
}

fn cloud_status(c: &GConf) -> Value {
    let a = sync_account(c);
    json!({
        "enabled": a.is_some(),
        "acct": a.as_ref().map(|a| a.id.clone()).unwrap_or_default(),
        "email": a.as_ref().map(|a| a.email.clone()).unwrap_or_default(),
        "choices": c.accounts.iter().filter(|a| a.drive).map(|a| json!({"id": a.id, "email": a.email})).collect::<Vec<_>>(),
        "last": c.cloud_last, "error": c.cloud_error,
    })
}

fn drive_err(m: String) -> String {
    if m.contains("has not been used") || m.contains("is disabled") || m.contains("SERVICE_DISABLED") {
        "Google Drive API belum diaktifkan di proyek Google Cloud kamu. Aktifkan dulu (tombol di bawah), tunggu 1 menit, lalu coba lagi.".into()
    } else if m.contains("insufficient") || m.contains("PERMISSION_DENIED") {
        format!("Izin Google Drive belum diberikan. Login ulang akunnya dan centang semua izin. ({m})")
    } else {
        m
    }
}

fn cloud_note(app: &AppHandle, ok: bool, err: &str) {
    let gs = app.state::<GState>();
    let mut c = gs.conf.lock().unwrap();
    if ok {
        c.cloud_last = Local::now().format("%Y-%m-%d %H:%M").to_string();
        c.cloud_error.clear();
    } else {
        c.cloud_error = err.to_string();
    }
    save_conf(app, &c);
}

fn find_sync_file(token: &str) -> Result<Option<String>, String> {
    let q = format!("name = '{SYNC_FILE}' and trashed = false");
    let v = get(
        token,
        "https://www.googleapis.com/drive/v3/files",
        &[("spaces", "appDataFolder"), ("q", q.as_str()), ("fields", "files(id)"), ("orderBy", "modifiedTime desc"), ("pageSize", "10")],
    )?;
    Ok(v.pointer("/files/0/id").and_then(|x| x.as_str()).map(String::from))
}

fn with_cloud<T>(app: &AppHandle, f: impl FnOnce(&Acct, &str) -> Result<T, String>) -> Result<Option<T>, String> {
    let c = app.state::<GState>().conf.lock().unwrap().clone();
    let Some(a) = sync_account(&c) else { return Ok(None) };
    if a.needs_login {
        cloud_note(app, false, RELOGIN_MSG);
        return Err(RELOGIN_MSG.to_string());
    }
    let r = access_token(app, &a).and_then(|t| f(&a, &t)).map_err(drive_err);
    if let Err(e) = &r {
        cloud_note(app, false, e);
    }
    r.map(Some)
}

/// Ambil data sinkron dari Drive: {enabled, email, json (string atau null)}.
pub fn cloud_pull(app: &AppHandle) -> Result<Value, String> {
    let gs = app.state::<GState>();
    let _b = gs.cloud_busy.lock().unwrap();
    let r = with_cloud(app, |a, t| {
        let body = match find_sync_file(t)? {
            Some(id) => {
                gs.drive_file.lock().unwrap().insert(a.id.clone(), id.clone());
                let txt = agent()
                    .get(&format!("https://www.googleapis.com/drive/v3/files/{id}"))
                    .query("alt", "media")
                    .set("Authorization", &format!("Bearer {t}"))
                    .call()
                    .map_err(http_err)?
                    .into_string()
                    .map_err(|e| e.to_string())?;
                Value::String(txt)
            }
            None => {
                gs.drive_file.lock().unwrap().remove(&a.id);
                Value::Null
            }
        };
        Ok(json!({"enabled": true, "email": a.email, "json": body}))
    })?;
    if r.is_some() {
        cloud_note(app, true, "");
    }
    Ok(r.unwrap_or_else(|| json!({"enabled": false})))
}

/// Unggah data sinkron (menimpa file di appDataFolder, atau membuatnya kalau belum ada).
pub fn cloud_push(app: &AppHandle, body: String) -> Result<(), String> {
    let gs = app.state::<GState>();
    let _b = gs.cloud_busy.lock().unwrap();
    let r = with_cloud(app, |a, t| {
        let cached = gs.drive_file.lock().unwrap().get(&a.id).cloned();
        let id = match cached {
            Some(id) => Some(id),
            None => find_sync_file(t)?,
        };
        let auth = format!("Bearer {t}");
        let new_id = match id {
            Some(id) => {
                let res = agent()
                    .request("PATCH", &format!("https://www.googleapis.com/upload/drive/v3/files/{id}"))
                    .query("uploadType", "media")
                    .set("Authorization", &auth)
                    .set("Content-Type", "application/json; charset=UTF-8")
                    .send_string(&body);
                match res {
                    Ok(_) => id,
                    Err(ureq::Error::Status(404, _)) => create_sync_file(&auth, &body)?,
                    Err(e) => return Err(http_err(e)),
                }
            }
            None => create_sync_file(&auth, &body)?,
        };
        gs.drive_file.lock().unwrap().insert(a.id.clone(), new_id);
        Ok(())
    })?;
    if r.is_some() {
        cloud_note(app, true, "");
    }
    Ok(())
}

fn create_sync_file(auth: &str, body: &str) -> Result<String, String> {
    let b = "klepi_batas_7f3a91";
    let meta = json!({"name": SYNC_FILE, "parents": ["appDataFolder"], "mimeType": "application/json"});
    let payload = format!(
        "--{b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{body}\r\n--{b}--"
    );
    let v: Value = agent()
        .post("https://www.googleapis.com/upload/drive/v3/files")
        .query("uploadType", "multipart")
        .query("fields", "id")
        .set("Authorization", auth)
        .set("Content-Type", &format!("multipart/related; boundary={b}"))
        .send_string(&payload)
        .map_err(http_err)?
        .into_json()
        .map_err(|e| e.to_string())?;
    v.get("id").and_then(|x| x.as_str()).map(String::from).ok_or_else(|| "Drive tidak memberi id file".into())
}

pub fn cloud_set_account(app: &AppHandle, acct_id: String) {
    let gs = app.state::<GState>();
    let mut c = gs.conf.lock().unwrap();
    c.sync_acct = acct_id;
    c.cloud_error.clear();
    save_conf(app, &c);
}

