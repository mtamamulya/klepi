//! Aktivitas GitHub: grafik kontribusi, push, commit, PR.
//! Cukup username (data publik). Token pribadi opsional untuk ikut menghitung repo privat.
use std::{fs, path::PathBuf, sync::Mutex, time::Duration};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Default)]
struct Conf {
    #[serde(default)]
    user: String,
    #[serde(default)]
    token: String,
    #[serde(default)]
    cache: Value,
    #[serde(default)]
    fetched_at: i64,
    #[serde(default)]
    error: String,
}

fn path(app: &AppHandle) -> PathBuf {
    let d = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    let _ = fs::create_dir_all(&d);
    d.join("github.json")
}
fn load(app: &AppHandle) -> Conf {
    fs::read_to_string(path(app)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}
fn save(app: &AppHandle, c: &Conf) {
    if let Ok(t) = serde_json::to_string(c) {
        let _ = crate::write_atomic(&path(app), &t);
    }
}

pub fn status(app: &AppHandle) -> Value {
    let c = load(app);
    json!({ "user": c.user, "hasToken": !c.token.is_empty(), "data": c.cache, "fetchedAt": c.fetched_at, "error": c.error })
}

/// token: None = biarkan, Some("") = hapus.
pub fn set(app: &AppHandle, user: String, token: Option<String>) -> Value {
    let _g = LOCK.lock().unwrap();
    let mut c = load(app);
    let user = user.trim().trim_start_matches('@').trim_start_matches("https://github.com/").trim_matches('/').to_string();
    if user != c.user {
        c.cache = Value::Null;
        c.fetched_at = 0;
    }
    c.user = user;
    if let Some(t) = token {
        c.token = t.trim().to_string();
    }
    c.error.clear();
    save(app, &c);
    drop(_g);
    status(app)
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(Duration::from_secs(20)).user_agent("Klepi-planner").build()
}

fn get(url: &str, token: &str, accept: &str) -> Result<String, String> {
    let mut r = agent().get(url).set("Accept", accept);
    if !token.is_empty() {
        r = r.set("Authorization", &format!("Bearer {token}"));
    }
    match r.call() {
        Ok(res) => res.into_string().map_err(|e| e.to_string()),
        Err(ureq::Error::Status(404, _)) => Err("Username GitHub tidak ditemukan".into()),
        Err(ureq::Error::Status(401, _)) => Err("Token GitHub tidak valid atau kedaluwarsa".into()),
        Err(ureq::Error::Status(403, _)) | Err(ureq::Error::Status(429, _)) => Err("GitHub sedang membatasi permintaan, coba lagi nanti".into()),
        Err(ureq::Error::Status(c, _)) => Err(format!("GitHub HTTP {c}")),
        Err(e) => Err(format!("Jaringan: {e}")),
    }
}

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let key = format!(" {name}=\"");
    let i = tag.find(&key)? + key.len();
    let j = tag[i..].find('"')?;
    Some(&tag[i..i + j])
}

/// Grafik kontribusi publik dari halaman profil (tanpa token).
fn calendar_public(user: &str) -> Result<(Vec<Value>, i64), String> {
    let html = get(&format!("https://github.com/users/{user}/contributions"), "", "text/html")?;
    // tooltip: for="contribution-day-component-x-y" ...>3 contributions on ...</tool-tip>
    let mut tips = std::collections::HashMap::new();
    let mut rest = html.as_str();
    while let Some(i) = rest.find("<tool-tip") {
        rest = &rest[i..];
        let Some(close) = rest.find('>') else { break };
        let tag = &rest[..close];
        let body_end = rest.find("</tool-tip>").unwrap_or(close + 1);
        let text = rest[close + 1..body_end.max(close + 1)].trim();
        if let Some(f) = attr(tag, "for") {
            let n: i64 = text.split_whitespace().next().and_then(|w| w.replace(',', "").parse().ok()).unwrap_or(0);
            tips.insert(f.to_string(), n);
        }
        rest = &rest[close..];
    }
    let mut days = Vec::new();
    let mut rest = html.as_str();
    while let Some(i) = rest.find("<td") {
        rest = &rest[i..];
        let Some(close) = rest.find('>') else { break };
        let tag = &rest[..close];
        if let Some(d) = attr(tag, "data-date") {
            let level: i64 = attr(tag, "data-level").and_then(|v| v.parse().ok()).unwrap_or(0);
            let count = attr(tag, "data-count")
                .and_then(|v| v.parse().ok())
                .or_else(|| attr(tag, "id").and_then(|id| tips.get(id).copied()))
                .unwrap_or(if level > 0 { level } else { 0 });
            days.push(json!({ "d": d, "c": count, "l": level }));
        }
        rest = &rest[close..];
    }
    if days.is_empty() {
        return Err("Grafik kontribusi tidak terbaca".into());
    }
    days.sort_by(|a, b| a["d"].as_str().cmp(&b["d"].as_str()));
    let total = days.iter().map(|d| d["c"].as_i64().unwrap_or(0)).sum();
    Ok((days, total))
}

/// Grafik kontribusi lewat GraphQL (pakai token, ikut repo privat kalau diizinkan di profil).
fn calendar_token(user: &str, token: &str) -> Result<(Vec<Value>, i64), String> {
    let q = json!({ "query": "query($u:String!){user(login:$u){contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount contributionLevel}}}}}}", "variables": { "u": user } });
    let res = agent()
        .post("https://api.github.com/graphql")
        .set("Authorization", &format!("Bearer {token}"))
        .send_json(q)
        .map_err(|e| match e {
            ureq::Error::Status(401, _) => "Token GitHub tidak valid atau kedaluwarsa".to_string(),
            other => format!("GitHub: {other}"),
        })?;
    let v: Value = res.into_json().map_err(|e| e.to_string())?;
    let cal = v.pointer("/data/user/contributionsCollection/contributionCalendar").ok_or("Username GitHub tidak ditemukan")?;
    let lvl = |s: &str| match s {
        "FIRST_QUARTILE" => 1,
        "SECOND_QUARTILE" => 2,
        "THIRD_QUARTILE" => 3,
        "FOURTH_QUARTILE" => 4,
        _ => 0,
    };
    let mut days = Vec::new();
    for w in cal["weeks"].as_array().into_iter().flatten() {
        for d in w["contributionDays"].as_array().into_iter().flatten() {
            days.push(json!({ "d": d["date"], "c": d["contributionCount"], "l": lvl(d["contributionLevel"].as_str().unwrap_or("")) }));
        }
    }
    Ok((days, cal["totalContributions"].as_i64().unwrap_or(0)))
}

fn first_line(s: &str) -> String {
    let l = s.lines().next().unwrap_or("").trim();
    if l.chars().count() > 90 { format!("{}…", l.chars().take(88).collect::<String>()) } else { l.to_string() }
}

fn events(user: &str, token: &str) -> Result<Vec<Value>, String> {
    let body = get(&format!("https://api.github.com/users/{user}/events?per_page=60"), token, "application/vnd.github+json")?;
    let arr: Vec<Value> = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for e in arr {
        let repo = e.pointer("/repo/name").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let date = e.get("created_at").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let p = &e["payload"];
        let repo_url = format!("https://github.com/{repo}");
        let (kind, text, url, count) = match e.get("type").and_then(|v| v.as_str()).unwrap_or("") {
            "PushEvent" => {
                let br = p["ref"].as_str().unwrap_or("").trim_start_matches("refs/heads/").to_string();
                let commits = p["commits"].as_array().cloned().unwrap_or_default();
                let n = p["size"].as_i64().unwrap_or(commits.len() as i64);
                let msg = commits.last().and_then(|c| c["message"].as_str()).map(first_line).unwrap_or_default();
                let head = p["head"].as_str().unwrap_or("");
                let url = if head.is_empty() { repo_url.clone() } else { format!("{repo_url}/commit/{head}") };
                ("push", if msg.is_empty() { format!("Push ke {br}") } else { msg }, url, if n > 0 { n } else { 1 })
            }
            "PullRequestEvent" => {
                let act = match p["action"].as_str().unwrap_or("") {
                    "opened" => "Membuka PR",
                    "closed" if p.pointer("/pull_request/merged").and_then(|v| v.as_bool()).unwrap_or(false) => "Merge PR",
                    "closed" => "Menutup PR",
                    "reopened" => "Membuka lagi PR",
                    _ => continue,
                };
                let t = p.pointer("/pull_request/title").and_then(|v| v.as_str()).unwrap_or("");
                let num = p.get("number").or_else(|| p.pointer("/pull_request/number")).and_then(|v| v.as_i64()).unwrap_or(0);
                let label = if !t.is_empty() { first_line(t) } else if num > 0 { format!("#{num}") } else { String::new() };
                let head_ref = p.pointer("/pull_request/head/ref").and_then(|v| v.as_str()).unwrap_or("");
                let label = if head_ref.is_empty() || !t.is_empty() { label } else { format!("{label} dari {head_ref}") };
                ("pr", if label.is_empty() { act.to_string() } else { format!("{act} {label}") }, p.pointer("/pull_request/html_url").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| if num > 0 { format!("{repo_url}/pull/{num}") } else { repo_url.clone() }), 1)
            }
            "CreateEvent" => {
                let rt = p["ref_type"].as_str().unwrap_or("");
                let r = p["ref"].as_str().unwrap_or("");
                let t = match rt {
                    "repository" => "Membuat repo baru".to_string(),
                    "branch" => format!("Membuat branch {r}"),
                    "tag" => format!("Membuat tag {r}"),
                    _ => continue,
                };
                ("create", t, repo_url.clone(), 1)
            }
            "IssuesEvent" if p["action"] == "opened" => {
                ("issue", format!("Membuka issue: {}", first_line(p.pointer("/issue/title").and_then(|v| v.as_str()).unwrap_or(""))), p.pointer("/issue/html_url").and_then(|v| v.as_str()).unwrap_or(&repo_url).to_string(), 1)
            }
            "ReleaseEvent" => ("create", format!("Rilis {}", p.pointer("/release/tag_name").and_then(|v| v.as_str()).unwrap_or("")), repo_url.clone(), 1),
            "WatchEvent" => ("star", "Memberi bintang".to_string(), repo_url.clone(), 1),
            "ForkEvent" => ("create", "Fork repo".to_string(), repo_url.clone(), 1),
            _ => continue,
        };
        out.push(json!({ "kind": kind, "repo": repo, "text": text, "date": date, "url": url, "count": count }));
    }
    Ok(out)
}

/// Pesan commit terbaru (pencarian commit publik).
fn commits(user: &str, token: &str) -> Vec<Value> {
    let Ok(body) = get(
        &format!("https://api.github.com/search/commits?q=author:{user}&sort=author-date&order=desc&per_page=15"),
        token,
        "application/vnd.github+json",
    ) else {
        return vec![];
    };
    let v: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    v["items"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| {
            json!({
                "repo": c.pointer("/repository/full_name").and_then(|v| v.as_str()).unwrap_or(""),
                "msg": first_line(c.pointer("/commit/message").and_then(|v| v.as_str()).unwrap_or("")),
                "date": c.pointer("/commit/author/date").and_then(|v| v.as_str()).unwrap_or(""),
                "url": c.get("html_url").and_then(|v| v.as_str()).unwrap_or(""),
            })
        })
        .collect()
}

pub fn fetch(app: &AppHandle) -> Result<Value, String> {
    let c = { let _g = LOCK.lock().unwrap(); load(app) };
    if c.user.is_empty() {
        return Err("Isi username GitHub dulu".into());
    }
    let cal = if c.token.is_empty() { calendar_public(&c.user) } else { calendar_token(&c.user, &c.token).or_else(|_| calendar_public(&c.user)) };
    let ev = events(&c.user, &c.token);
    let res = match (cal, ev) {
        (Err(e), Err(_)) => Err(e),
        (cal, ev) => {
            let (days, total) = cal.clone().unwrap_or_default();
            let mut errs = vec![];
            if let Err(e) = &cal { errs.push(e.clone()); }
            if let Err(e) = &ev { errs.push(e.clone()); }
            Ok((json!({ "user": c.user, "days": days, "total": total, "events": ev.unwrap_or_default(), "commits": commits(&c.user, &c.token) }), errs.join(". ")))
        }
    };
    let _g = LOCK.lock().unwrap();
    let mut c2 = load(app);
    if c2.user != c.user {
        return Ok(status(app));
    }
    match res {
        Ok((data, err)) => {
            c2.cache = data;
            c2.fetched_at = Utc::now().timestamp();
            c2.error = err;
        }
        Err(e) => c2.error = e,
    }
    save(app, &c2);
    drop(_g);
    Ok(status(app))
}

#[cfg(test)]
mod tests {
    #[test]
    fn parse_attrs() {
        let tag = r#"<td tabindex="0" data-ix="0" aria-selected="false" style="width: 10px" data-date="2025-11-23" id="contribution-day-component-0-0" data-level="2" role="gridcell" class="ContributionCalendar-day""#;
        assert_eq!(super::attr(tag, "data-date"), Some("2025-11-23"));
        assert_eq!(super::attr(tag, "data-level"), Some("2"));
        assert_eq!(super::attr(tag, "id"), Some("contribution-day-component-0-0"));
    }
}
