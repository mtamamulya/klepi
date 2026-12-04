package id.klepi.planner;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/** Klepi untuk Android: satu WebView yang memuat UI Klepi yang sama dengan versi desktop. */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String BASE = "https://" + HOST + "/";

    WebView web;
    ValueCallback<Uri[]> fileCb;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Notif.ensureChannel(this);
        web = new WebView(this);
        web.setBackgroundColor(isNight() ? 0xFF131A2C : 0xFFE7F2DF);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "KlepiNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String p = u.getPath();
                if (p == null || p.equals("/")) p = "/index.html";
                try {
                    InputStream in = getAssets().open("www" + p);
                    WebResourceResponse res = new WebResourceResponse(mime(p), "utf-8", in);
                    Map<String, String> h = new HashMap<>();
                    h.put("Cache-Control", "no-cache");
                    res.setResponseHeaders(h);
                    return res;
                } catch (Exception e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
                }
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                Uri u = Uri.parse(url);
                if (HOST.equals(u.getHost())) return false;
                openExternal(u.toString());
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                try {
                    Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    startActivityForResult(Intent.createChooser(i, "Pilih file cadangan Klepi"), 7);
                } catch (Exception e) {
                    fileCb = null;
                    return false;
                }
                return true;
            }
        });
        setContentView(web);
        web.loadUrl(BASE + "index.html");

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 3);
        }
    }

    static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == 7 && fileCb != null) {
            Uri[] r = null;
            if (res == RESULT_OK && data != null && data.getData() != null) r = new Uri[]{data.getData()};
            fileCb.onReceiveValue(r);
            fileCb = null;
            return;
        }
        super.onActivityResult(req, res, data);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.__klepiBack ? window.__klepiBack() : false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String v) {
                if (!"true".equals(v)) moveTaskToBack(true);
            }
        });
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        web.evaluateJavascript("window.__klepiNight && window.__klepiNight()", null);
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
    }

    boolean isNight() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception ignored) {
        }
    }

    void js(final String code) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript(code, null);
            }
        });
    }

    static String q(String s) {
        return s == null ? "null" : JSONObject.quote(s);
    }

    File dataFile(String name) {
        return new File(getFilesDir(), name.replaceAll("[^A-Za-z0-9._-]", "_"));
    }

    static String readAll(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        in.close();
        return new String(bo.toByteArray(), StandardCharsets.UTF_8);
    }

    /* ------------------------------------------------------------------ */
    class Bridge {
        @JavascriptInterface
        public String read(String name) {
            try {
                File f = dataFile(name);
                if (!f.exists()) return null;
                return readAll(new java.io.FileInputStream(f));
            } catch (Exception e) {
                return null;
            }
        }

        @JavascriptInterface
        public boolean write(String name, String content) {
            synchronized (MainActivity.class) {
                try {
                    File f = dataFile(name);
                    File tmp = new File(f.getPath() + ".tmp");
                    FileOutputStream o = new FileOutputStream(tmp);
                    o.write(content.getBytes(StandardCharsets.UTF_8));
                    o.getFD().sync();
                    o.close();
                    return tmp.renameTo(f);
                } catch (Exception e) {
                    return false;
                }
            }
        }

        @JavascriptInterface
        public boolean isNight() {
            return MainActivity.this.isNight();
        }

        @JavascriptInterface
        public void notify(String title, String body) {
            Notif.show(MainActivity.this, (int) (System.currentTimeMillis() % 100000), title, body);
        }

        @JavascriptInterface
        public void openUrl(String url) {
            if (url != null && (url.startsWith("https://") || url.startsWith("http://"))) openExternal(url);
        }

        @JavascriptInterface
        public void setReminders(String json) {
            Reminders.save(MainActivity.this, json);
            Reminders.schedule(MainActivity.this);
        }

        @JavascriptInterface
        public void setBars(final String bg, final String nav, final boolean light) {
            runOnUiThread(new Runnable() { @Override public void run() {
                try {
                    Window w = getWindow();
                    w.setStatusBarColor(Color.parseColor(bg));
                    w.setNavigationBarColor(Color.parseColor(nav));
                    web.setBackgroundColor(Color.parseColor(bg));
                    int f = w.getDecorView().getSystemUiVisibility();
                    f = light ? (f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) : (f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
                    if (Build.VERSION.SDK_INT >= 26) f = light ? (f | 0x10) : (f & ~0x10);
                    w.getDecorView().setSystemUiVisibility(f);
                } catch (Exception ignored) {
                }
            } });
        }

        @JavascriptInterface
        public String exportData(String name, String content) {
            byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
            if (Build.VERSION.SDK_INT >= 29) {
                try {
                    ContentValues cv = new ContentValues();
                    cv.put("_display_name", name);
                    cv.put("mime_type", "application/json");
                    cv.put("relative_path", Environment.DIRECTORY_DOWNLOADS + "/Klepi");
                    Uri u = getContentResolver().insert(Uri.parse("content://media/external/downloads"), cv);
                    if (u != null) {
                        OutputStream o = getContentResolver().openOutputStream(u);
                        o.write(bytes);
                        o.close();
                        return "Download/Klepi/" + name;
                    }
                } catch (Exception ignored) {
                }
            }
            try {
                File dir = getExternalFilesDir(null);
                File f = new File(dir, name);
                FileOutputStream o = new FileOutputStream(f);
                o.write(bytes);
                o.close();
                return f.getPath();
            } catch (Exception e) {
                return "gagal: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public void http(final int id, final String method, final String url, final String headersJson, final String body) {
            new Thread(new Runnable() { @Override public void run() {
                int status = 0;
                String out;
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    c.setRequestMethod(method);
                    c.setInstanceFollowRedirects(true);
                    JSONObject h = new JSONObject(headersJson == null || headersJson.isEmpty() ? "{}" : headersJson);
                    Iterator<String> it = h.keys();
                    while (it.hasNext()) {
                        String k = it.next();
                        c.setRequestProperty(k, h.getString(k));
                    }
                    if (body != null && !body.isEmpty()) {
                        c.setDoOutput(true);
                        OutputStream o = c.getOutputStream();
                        o.write(body.getBytes(StandardCharsets.UTF_8));
                        o.close();
                    }
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    out = in == null ? "" : readAll(in);
                } catch (Exception e) {
                    status = 0;
                    out = String.valueOf(e.getMessage());
                } finally {
                    if (c != null) c.disconnect();
                }
                js("window.__klepiHttpDone(" + id + "," + status + "," + q(out) + ")");
            } }).start();
        }

        /** Login Google: tunggu redirect ke http://127.0.0.1:port dari Chrome. */
        @JavascriptInterface
        public int oauthStart(final String state) {
            final ServerSocket ss;
            try {
                ss = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"));
                ss.setSoTimeout(1000);
            } catch (Exception e) {
                return -1;
            }
            new Thread(new Runnable() { @Override public void run() {
                long deadline = System.currentTimeMillis() + 300000;
                String code = null, err = "Waktu login habis. Coba hubungkan lagi.";
                try {
                    while (System.currentTimeMillis() < deadline) {
                        Socket s;
                        try {
                            s = ss.accept();
                        } catch (SocketTimeoutException t) {
                            continue;
                        } catch (Exception t) {
                            err = "Login gagal: " + t.getMessage();
                            break;
                        }
                        try {
                            BufferedReader r = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
                            String line = r.readLine();
                            String path = line == null ? "" : line.split(" ").length > 1 ? line.split(" ")[1] : "";
                            Map<String, String> qm = new HashMap<>();
                            int qi = path.indexOf('?');
                            if (qi >= 0) {
                                for (String kv : path.substring(qi + 1).split("&")) {
                                    int e = kv.indexOf('=');
                                    if (e > 0) qm.put(kv.substring(0, e), URLDecoder.decode(kv.substring(e + 1), "UTF-8"));
                                }
                            }
                            OutputStream o = s.getOutputStream();
                            if (!state.equals(qm.get("state"))) {
                                o.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.UTF_8));
                                o.close();
                                s.close();
                                continue;
                            }
                            boolean ok = qm.containsKey("code");
                            byte[] page = page(ok).getBytes(StandardCharsets.UTF_8);
                            o.write(("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + page.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                            o.write(page);
                            o.flush();
                            o.close();
                            s.close();
                            if (ok) {
                                code = qm.get("code");
                                err = null;
                            } else {
                                err = "Login dibatalkan (" + qm.get("error") + ")";
                            }
                            break;
                        } catch (Exception e) {
                            try { s.close(); } catch (Exception ignored) { }
                        }
                    }
                } finally {
                    try { ss.close(); } catch (Exception ignored) { }
                }
                js("window.__klepiOauth(" + q(code) + "," + q(err) + ")");
            } }).start();
            return ss.getLocalPort();
        }
    }

    static String page(boolean ok) {
        String back = "intent://login#Intent;scheme=klepi;package=id.klepi.planner;end";
        return "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Klepi</title>"
                + "<body style=\"font-family:system-ui;background:" + (ok ? "#E7F2DF" : "#FCE1E8") + ";color:#1E3D2B;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box\">"
                + "<div style=\"text-align:center\">" + (ok ? "<div style=\"font-size:64px\">🟢</div><h1>Tersambung!</h1><p>Akun Google sudah terhubung ke Klepi.</p>"
                : "<h1>Belum berhasil</h1><p>Izin tidak diberikan. Kembali ke Klepi dan coba lagi.</p>")
                + "<p><a href=\"" + back + "\" style=\"display:inline-block;margin-top:12px;background:#3F9A5A;color:#fff;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:999px\">Kembali ke Klepi</a></p></div>"
                + "<script>setTimeout(function(){location.href='" + back + "'},600)</script>";
    }
}
