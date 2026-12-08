// Klepi: backend Rust yang kecil. Tugasnya: simpan data, kelola jendela & widget,
// ikon tray, pengingat agenda, dan autostart. Semua UI ada di folder ../src.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod github;
mod google;

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};

use chrono::{Datelike, Local, Timelike};
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, RunEvent, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

const KINDS: [&str; 3] = ["tasks", "schedule", "goals"];

#[derive(Serialize, Deserialize, Clone, Default)]
struct WState {
    open: bool,
    pinned: bool,
    x: Option<i32>,
    y: Option<i32>,
}

#[derive(Deserialize, Clone)]
struct Ev {
    id: String,
    title: String,
    start: String,
    #[serde(default)]
    place: String,
    #[serde(default)]
    repeat: String,
    #[serde(default)]
    dow: Option<i64>,
    #[serde(default)]
    date: Option<String>,
    #[serde(default, rename = "allDay")]
    all_day: bool,
}

#[derive(Deserialize, Clone)]
struct Task {
    id: String,
    title: String,
    #[serde(default)]
    due: Option<String>,
    #[serde(default)]
    time: Option<String>,
    #[serde(default)]
    done: bool,
}

#[derive(Default)]
struct Reminders {
    events: Vec<Ev>,
    tasks: Vec<Task>,
    before: i64,
    morning: bool,
    morning_sent: String,
    fired: HashSet<String>,
}

fn hm(s: &str) -> Option<i64> {
    let mut it = s.split(':');
    let h = it.next()?.trim().parse::<i64>().ok()?;
    let m = it.next().unwrap_or("0").trim().parse::<i64>().ok()?;
    Some(h * 60 + m)
}

#[derive(Default)]
struct AppState {
    widgets: Mutex<HashMap<String, WState>>,
    widgets_dirty: AtomicBool,
    reminders: Mutex<Reminders>,
    told_tray: AtomicBool,
}

/* ---------- path ---------- */
fn data_dir(app: &AppHandle) -> PathBuf {
    let d = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    let _ = fs::create_dir_all(&d);
    d
}
fn data_file(app: &AppHandle) -> PathBuf {
    data_dir(app).join("klepi-data.json")
}
fn widgets_file(app: &AppHandle) -> PathBuf {
    data_dir(app).join("widgets.json")
}

fn write_atomic(path: &PathBuf, content: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path)
}

fn save_widgets(app: &AppHandle) {
    let st = app.state::<AppState>();
    let json = serde_json::to_string(&*st.widgets.lock().unwrap()).unwrap_or_default();
    let _ = write_atomic(&widgets_file(app), &json);
    st.widgets_dirty.store(false, Ordering::Relaxed);
}

fn update_reminders(st: &AppState, v: &serde_json::Value) {
    let events: Vec<Ev> = v
        .get("events")
        .and_then(|e| serde_json::from_value(e.clone()).ok())
        .unwrap_or_default();
    let before = v
        .pointer("/settings/notifyBefore")
        .and_then(|b| b.as_i64())
        .unwrap_or(10);
    let tasks: Vec<Task> = v
        .get("tasks")
        .and_then(|e| serde_json::from_value(e.clone()).ok())
        .unwrap_or_default();
    let morning = v
        .pointer("/settings/morning")
        .and_then(|b| b.as_bool())
        .unwrap_or(true);
    let mut r = st.reminders.lock().unwrap();
    r.events = events;
    r.tasks = tasks;
    r.before = before;
    r.morning = morning;
}

/* ---------- WebView2 dibuat seirit mungkin ---------- */
fn lean<'a, R: tauri::Runtime, M: Manager<R>>(
    b: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(windows)]
    {
        return b.additional_browser_args(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,AutofillServerCommunication,Translate \
             --disable-background-networking --disable-component-update --disable-domain-reliability \
             --disable-sync --no-pings --renderer-process-limit=1",
        );
    }
    #[allow(unreachable_code)]
    b
}

/* ---------- jendela utama ---------- */
fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Klepi")
        .inner_size(1120.0, 740.0)
        .min_inner_size(720.0, 540.0)
        .center()
        .visible(true);
    match lean(b).build() {
        Ok(w) => {
            let handle = app.clone();
            w.on_window_event(move |ev| {
                // Jendela ditutup = webview dibuang dari RAM. Aplikasi tetap hidup di tray.
                if let WindowEvent::Destroyed = ev {
                    let st = handle.state::<AppState>();
                    if !st.told_tray.swap(true, Ordering::Relaxed) {
                        let _ = handle
                            .notification()
                            .builder()
                            .title("Klepi masih di sini")
                            .body("Aku sembunyi di ikon tray. Klik ikonku untuk membuka lagi.")
                            .show();
                    }
                }
            });
        }
        Err(e) => eprintln!("gagal membuka jendela: {e}"),
    }
}

/* ---------- widget ---------- */
fn default_pos(app: &AppHandle, idx: usize, w: f64) -> Option<PhysicalPosition<i32>> {
    let m = app.primary_monitor().ok().flatten()?;
    let s = m.scale_factor();
    let size = m.size();
    let x = size.width as f64 - (w + 20.0) * s * (idx as f64 + 1.0);
    Some(PhysicalPosition::new(x.max(0.0) as i32, (40.0 * s) as i32))
}

fn open_widget_inner(app: &AppHandle, kind: &str) -> Result<(), String> {
    if !KINDS.contains(&kind) {
        return Err("jenis widget tidak dikenal".into());
    }
    let label = format!("widget-{kind}");
    let st = app.state::<AppState>();
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.show();
    } else {
        let saved = st.widgets.lock().unwrap().get(kind).cloned().unwrap_or_default();
        let (w, h) = match kind {
            "schedule" => (290.0, 300.0),
            "goals" => (300.0, 360.0),
            _ => (300.0, 380.0),
        };
        let b = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("widget.html".into()))
            .initialization_script(&format!("window.__KLEPI_WIDGET = '{kind}';"))
            .title("Klepi widget")
            .inner_size(w, h)
            .min_inner_size(220.0, 200.0)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(true)
            .skip_taskbar(true)
            .always_on_top(saved.pinned)
            .always_on_bottom(!saved.pinned)
            .visible(false);
        let win: WebviewWindow = lean(b).build().map_err(|e| e.to_string())?;
        let pos = match (saved.x, saved.y) {
            (Some(x), Some(y)) => Some(PhysicalPosition::new(x, y)),
            _ => default_pos(app, KINDS.iter().position(|k| *k == kind).unwrap_or(0), w),
        };
        if let Some(p) = pos {
            let _ = win.set_position(p);
        }
        let _ = win.show();

        let handle = app.clone();
        let k = kind.to_string();
        win.on_window_event(move |ev| {
            if let WindowEvent::Moved(p) = ev {
                let st = handle.state::<AppState>();
                let mut map = st.widgets.lock().unwrap();
                let e = map.entry(k.clone()).or_default();
                e.x = Some(p.x);
                e.y = Some(p.y);
                st.widgets_dirty.store(true, Ordering::Relaxed);
            }
        });
    }
    st.widgets.lock().unwrap().entry(kind.to_string()).or_default().open = true;
    save_widgets(app);
    let _ = app.emit("widgets-changed", ());
    Ok(())
}

fn close_widget_inner(app: &AppHandle, kind: &str) {
    if let Some(w) = app.get_webview_window(&format!("widget-{kind}")) {
        let _ = w.destroy();
    }
    let st = app.state::<AppState>();
    st.widgets.lock().unwrap().entry(kind.to_string()).or_default().open = false;
    save_widgets(app);
    let _ = app.emit("widgets-changed", ());
}

fn toggle_widget(app: &AppHandle, kind: &str) {
    if app.get_webview_window(&format!("widget-{kind}")).is_some() {
        close_widget_inner(app, kind);
    } else {
        let _ = open_widget_inner(app, kind);
    }
}

/* ---------- command untuk frontend ---------- */
#[tauri::command]
fn load_data(app: AppHandle) -> Option<String> {
    fs::read_to_string(data_file(&app)).ok()
}

#[tauri::command]
fn save_data(app: AppHandle, state: State<'_, AppState>, json: String, source: String) -> Result<(), String> {
    let v: serde_json::Value = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    let _g = google::DATA_LOCK.lock().unwrap();
    write_atomic(&data_file(&app), &json).map_err(|e| e.to_string())?;
    update_reminders(&state, &v);
    let _ = app.emit("data-changed", source);
    Ok(())
}

// Catatan: command yang membuat/menutup jendela HARUS async. Di Windows, command sinkron
// yang membuat webview baru akan deadlock (itu penyebab tombol widget tidak bereaksi di v1.1).
#[tauri::command]
async fn open_widget(app: AppHandle, kind: String) -> Result<(), String> {
    open_widget_inner(&app, &kind)
}

#[tauri::command]
async fn close_widget(app: AppHandle, kind: String) -> Result<(), String> {
    close_widget_inner(&app, &kind);
    Ok(())
}

#[tauri::command]
async fn set_widget_pin(app: AppHandle, kind: String, pinned: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    if let Some(w) = app.get_webview_window(&format!("widget-{kind}")) {
        let _ = w.set_always_on_bottom(!pinned);
        let _ = w.set_always_on_top(pinned);
    }
    state.widgets.lock().unwrap().entry(kind).or_default().pinned = pinned;
    save_widgets(&app);
    Ok(())
}

#[tauri::command]
fn widget_states(state: State<'_, AppState>) -> HashMap<String, WState> {
    state.widgets.lock().unwrap().clone()
}

#[tauri::command]
async fn open_main(app: AppHandle) -> Result<(), String> {
    show_main(&app);
    Ok(())
}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) {
    let _ = app.notification().builder().title(title).body(body).show();
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    let a = app.autolaunch();
    if enabled { a.enable() } else { a.disable() }.map_err(|e| e.to_string())
}

#[tauri::command]
fn export_data(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .document_dir()
        .unwrap_or_else(|_| data_dir(&app));
    let dest = dir.join(format!("Klepi-cadangan-{}.json", Local::now().format("%Y-%m-%d")));
    fs::copy(data_file(&app), &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().into_owned())
}

fn on_day(e: &Ev, today: &str, wd: i64) -> bool {
    if e.all_day { return e.date.as_deref() == Some(today); }
    if e.repeat == "weekly" { e.dow == Some(wd) } else { e.date.as_deref() == Some(today) }
}

/* ---------- Google ---------- */
#[tauri::command]
fn google_status(app: AppHandle) -> serde_json::Value {
    google::status(&app)
}

#[tauri::command]
async fn google_connect(app: AppHandle, client_id: String, client_secret: String, relogin_acct: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || google::connect(&app, client_id, client_secret, relogin_acct))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn google_sync(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || google::sync(&app)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn google_disconnect(app: AppHandle, acct_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || google::disconnect(&app, &acct_id)).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn google_set_account(app: AppHandle, acct_id: String, calendar: bool, classroom: bool, excluded: Vec<String>) {
    google::set_account(&app, &acct_id, calendar, classroom, excluded);
}

#[tauri::command]
async fn cloud_pull(app: AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || google::cloud_pull(&app)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cloud_push(app: AppHandle, json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || google::cloud_push(&app, json)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn cloud_set_account(app: AppHandle, acct_id: String) {
    google::cloud_set_account(&app, acct_id);
}

#[tauri::command]
fn google_set_ics(app: AppHandle, ics: Vec<String>) {
    google::set_ics(&app, ics);
}

#[tauri::command]
fn github_status(app: AppHandle) -> serde_json::Value {
    github::status(&app)
}

#[tauri::command]
fn github_set(app: AppHandle, user: String, token: Option<String>) -> serde_json::Value {
    github::set(&app, user, token)
}

#[tauri::command]
async fn github_fetch(app: AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || github::fetch(&app)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Link tidak valid".into());
    }
    open::that_detached(url).map_err(|e| e.to_string())
}

/* ---------- pengingat agenda (thread ringan, cek tiap 20 detik) ---------- */
fn reminder_loop(app: AppHandle) {
    std::thread::spawn(move || {
    let mut ticks: u32 = 87; // sinkron Google pertama ~1 menit setelah start, lalu tiap 30 menit
    loop {
        std::thread::sleep(Duration::from_secs(20));
        ticks += 1;
        if ticks >= 90 {
            ticks = 0;
            if google::has_sources(&app) {
                let a = app.clone();
                std::thread::spawn(move || { let _ = google::sync(&a); });
            }
        }
        let st = app.state::<AppState>();
        if st.widgets_dirty.load(Ordering::Relaxed) {
            save_widgets(&app);
        }
        let now = Local::now();
        let today = now.format("%Y-%m-%d").to_string();
        let wd = now.weekday().num_days_from_monday() as i64;
        let nm = (now.hour() * 60 + now.minute()) as i64;
        // (judul, isi) notifikasi yang harus muncul sekarang
        let mut out: Vec<(String, String)> = Vec::new();
        {
            let mut r = st.reminders.lock().unwrap();

            // Ringkasan pagi: sekali sehari, mulai jam 07.00
            if r.morning && nm >= 7 * 60 && nm < 12 * 60 && r.morning_sent != today {
                r.morning_sent = today.clone();
                let _ = fs::write(data_dir(&app).join("pagi.txt"), &today);
                let n_tasks = r.tasks.iter().filter(|t| !t.done && t.due.as_deref().map_or(false, |d| d <= today.as_str())).count();
                let mut evs: Vec<&Ev> = r.events.iter().filter(|e| on_day(e, &today, wd)).collect();
                evs.sort_by_key(|e| hm(&e.start).unwrap_or(0));
                let first = evs.first().map(|e| format!(" Pertama: {} jam {}.", e.title, e.start)).unwrap_or_default();
                out.push((
                    "Selamat pagi dari Klepi 🌱".into(),
                    format!("Hari ini ada {} tugas dan {} agenda.{}", n_tasks, evs.len(), first),
                ));
            }

            let before = r.before;
            if before > 0 {
                let mut fire: Vec<(String, String, String)> = Vec::new();
                for e in &r.events {
                    if e.all_day || !on_day(e, &today, wd) { continue; }
                    let Some(st_min) = hm(&e.start) else { continue };
                    if nm >= st_min - before && nm < st_min {
                        let left = st_min - nm;
                        let body = if e.place.is_empty() {
                            format!("Mulai {} ({} menit lagi)", e.start, left)
                        } else {
                            format!("Mulai {} di {} ({} menit lagi)", e.start, e.place, left)
                        };
                        fire.push((format!("e{}@{}", e.id, today), e.title.clone(), body));
                    }
                }
                for t in &r.tasks {
                    if t.done || t.due.as_deref() != Some(today.as_str()) { continue; }
                    let Some(tm) = t.time.as_deref().and_then(hm) else { continue };
                    if nm >= tm - before && nm <= tm {
                        let body = if tm == nm { "Waktunya sekarang!".to_string() } else { format!("Tenggat jam {} ({} menit lagi)", t.time.as_deref().unwrap_or(""), tm - nm) };
                        fire.push((format!("t{}@{}", t.id, today), format!("Tugas: {}", t.title), body));
                    }
                }
                for (key, title, body) in fire {
                    if r.fired.insert(key) { out.push((title, body)); }
                }
            }
        }
        for (title, body) in out {
            let _ = app.notification().builder().title(title).body(body).show();
        }
    }
    });
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            load_data,
            save_data,
            open_widget,
            close_widget,
            set_widget_pin,
            widget_states,
            open_main,
            notify,
            get_autostart,
            set_autostart,
            export_data,
            google_status,
            github_status,
            github_set,
            github_fetch,
            google_connect,
            google_sync,
            google_disconnect,
            google_set_account,
            google_set_ics,
            cloud_pull,
            cloud_push,
            cloud_set_account,
            open_url
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            app.manage(google::GState {
                conf: std::sync::Mutex::new(google::load_conf(&handle)),
                busy: std::sync::Mutex::new(()),
                access: std::sync::Mutex::new(HashMap::new()),
                drive_file: std::sync::Mutex::new(HashMap::new()),
                cloud_busy: std::sync::Mutex::new(()),
            });
            let st = app.state::<AppState>();

            // pulihkan status widget & pengingat
            if let Ok(txt) = fs::read_to_string(widgets_file(&handle)) {
                if let Ok(map) = serde_json::from_str::<HashMap<String, WState>>(&txt) {
                    *st.widgets.lock().unwrap() = map;
                }
            }
            if let Ok(txt) = fs::read_to_string(data_file(&handle)) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) {
                    update_reminders(&st, &v);
                }
            }

            if let Ok(d) = fs::read_to_string(data_dir(&handle).join("pagi.txt")) {
                st.reminders.lock().unwrap().morning_sent = d.trim().to_string();
            }

            // ikon tray
            let open_i = MenuItem::with_id(app, "open", "Buka Klepi", true, None::<&str>)?;
            let w1 = MenuItem::with_id(app, "w-tasks", "Widget: Tugas hari ini", true, None::<&str>)?;
            let w2 = MenuItem::with_id(app, "w-schedule", "Widget: Jadwal", true, None::<&str>)?;
            let w3 = MenuItem::with_id(app, "w-goals", "Widget: Target & kebiasaan", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Keluar", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&open_i, &sep1, &w1, &w2, &w3, &sep2, &quit])?;
            let mut tray = TrayIconBuilder::with_id("klepi")
                .tooltip("Klepi")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, ev| match ev.id.as_ref() {
                    "open" => show_main(app),
                    "quit" => {
                        save_widgets(app);
                        app.exit(0);
                    }
                    id if id.starts_with("w-") => toggle_widget(app, &id[2..]),
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            // buka widget yang terakhir aktif
            let open_kinds: Vec<String> = st
                .widgets
                .lock()
                .unwrap()
                .iter()
                .filter(|(_, w)| w.open)
                .map(|(k, _)| k.clone())
                .collect();
            for k in &open_kinds {
                let _ = open_widget_inner(&handle, k);
            }
            // Saat autostart dan ada widget: cukup widget saja, jendela utama tidak dibuka (hemat RAM).
            let autostarted = std::env::args().any(|a| a == "--autostart");
            if !(autostarted && !open_kinds.is_empty()) {
                show_main(&handle);
            }

            reminder_loop(handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("gagal menjalankan Klepi");

    app.run(|app, ev| {
        if let RunEvent::ExitRequested { api, code, .. } = ev {
            if code.is_none() {
                // semua jendela tertutup: tetap hidup di tray
                api.prevent_exit();
            } else {
                save_widgets(app);
            }
        }
    });
}
