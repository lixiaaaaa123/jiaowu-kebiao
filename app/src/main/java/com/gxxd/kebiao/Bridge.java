package com.gxxd.kebiao;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * JS 桥 window.KB：多学校档案、教务探测/同步、上课提醒。
 * 原生 -> JS 回调：window.KB_onSync(json)、window.KB_onProbe(json)
 */
public class Bridge {

    private final Context ctx;
    private final WebView web;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    public Bridge(Context ctx, WebView web) {
        this.ctx = ctx;
        this.web = web;
        JwClient.init(ctx);
    }

    // ---------- 学校档案 ----------

    @JavascriptInterface
    public String getProfiles() {
        return Store.profilesJson(ctx);
    }

    @JavascriptInterface
    public String getActiveProfile() {
        return Store.activeProfileJson(ctx);
    }

    @JavascriptInterface
    public String saveProfile(String json) {
        return Store.saveProfile(ctx, json);
    }

    @JavascriptInterface
    public String switchProfile(String id) {
        return Store.switchProfile(ctx, id);
    }

    @JavascriptInterface
    public String removeProfile(String id) {
        return Store.removeProfile(ctx, id);
    }

    @JavascriptInterface
    public void clearAll() {
        Store.clearAll(ctx);
    }

    // ---------- 探测与同步 ----------

    @JavascriptInterface
    public void probeSchool(String url) {
        io.execute(() -> call("KB_onProbe", JwClient.probe(url)));
    }

    @JavascriptInterface
    public void syncNow() {
        io.execute(() -> {
            String json;
            try {
                String ap = Store.activeProfileJson(ctx);
                if (ap.isEmpty()) {
                    json = err("还没添加学校");
                } else {
                    JSONObject p = new JSONObject(ap);
                    String vendor = p.optString("vendor");
                    if ("web".equals(vendor) || "scuec".equals(vendor)) {
                        json = err("该学校是网页登录导入，请点「网页登录并读取课表」");
                    } else if (!"zf".equals(vendor)) {
                        json = err("该学校是手动档案，未绑定教务账号");
                    } else {
                        String[] cred = Store.loadActiveCred(ctx);
                        if (cred == null) {
                            json = err("未绑定教务账号，请点「编辑」填写学号和密码");
                        } else {
                            json = JwClient.sync(p.optString("apiRoot"), p.optString("ssoUrl"), cred[0], cred[1]);
                        }
                    }
                }
            } catch (Exception e) {
                json = err(e.toString());
            }
            call("KB_onSync", json);
        });
    }

    // ---------- 通用网页登录导入课表（不保存账号密码） ----------

    /** 打开学校教务 / 统一认证网页登录导入页。 */
    @JavascriptInterface
    public void loginWeb() {
        main.post(() -> {
            if (!(ctx instanceof MainActivity)) {
                call("KB_onWebImport", "{\"ok\":false,\"code\":\"cancel\",\"err\":\"当前环境不支持网页登录导入\"}");
                return;
            }
            try {
                String ap = Store.activeProfileJson(ctx);
                if (ap.isEmpty()) {
                    call("KB_onWebImport", "{\"ok\":false,\"err\":\"还没添加学校\"}");
                    return;
                }
                JSONObject p = new JSONObject(ap);
                String vendor = p.optString("vendor");
                if (!"web".equals(vendor) && !"scuec".equals(vendor)) {
                    call("KB_onWebImport", "{\"ok\":false,\"err\":\"当前学校不是网页登录导入档案\"}");
                    return;
                }
                String entry = p.optString("base", "").trim();
                if (entry.isEmpty()) {
                    call("KB_onWebImport", "{\"ok\":false,\"err\":\"该学校还没填教务入口网址，请点「编辑」补上\"}");
                    return;
                }
                ((MainActivity) ctx).openWebLogin(p.optString("school", ""), entry);
            } catch (Exception e) {
                call("KB_onWebImport", "{\"ok\":false,\"err\":\"" + esc(e.toString()) + "\"}");
            }
        });
    }

    /** 兼容旧版前端的入口名。 */
    @JavascriptInterface
    public void loginScuec() {
        loginWeb();
    }

    /** 网页里读取课表成功：把解析出的课表 JSON 交回前端。在主线程调用。 */
    void finishWebImport(String json) {
        String out = json == null ? "" : json.trim();
        if (out.isEmpty() || !out.startsWith("{")) {
            out = "{\"ok\":false,\"err\":\"页面解析结果为空\"}";
        }
        call("KB_onWebImport", out);
    }

    /** 用户取消网页登录导入。在主线程调用。 */
    void cancelWebImport(String msg) {
        String m = (msg == null || msg.trim().isEmpty()) ? "已取消网页登录导入" : msg.trim();
        call("KB_onWebImport", "{\"ok\":false,\"code\":\"cancel\",\"err\":\"" + esc(m) + "\"}");
    }

    // ---------- 学习通课表导入（分享链接 / 登录后读取我的课表） ----------

    @JavascriptInterface
    public void importChaoxing(String link, String token) {
        io.execute(() -> call2("KB_onChaoxing", ChaoxingClient.fetchLessons(link), token));
    }

    /** 打开学习通官方登录页；登录返回后由 MainActivity 回调 finishChaoxingLogin。 */
    @JavascriptInterface
    public void loginChaoxing(String token) {
        final String t = token == null ? "" : token;
        main.post(() -> {
            if (ctx instanceof MainActivity) {
                ((MainActivity) ctx).openChaoxingLogin(t);
            } else {
                call2("KB_onChaoxing", err("当前环境不支持登录学习通，请粘贴课表分享链接"), t);
            }
        });
    }

    /** 学习通登录页返回 OK 后：用 WebView 的会话 Cookie 读取「我的课表」。在主线程调用。 */
    void finishChaoxingLogin(String token) {
        final String t = token == null ? "" : token;
        CookieManager cm = CookieManager.getInstance();
        String ck = cm.getCookie("https://kb.chaoxing.com");
        if (ck == null || ck.trim().isEmpty()) ck = cm.getCookie("https://i.chaoxing.com");
        if (ck == null || ck.trim().isEmpty()) ck = cm.getCookie("https://chaoxing.com");
        final String cookie = ck == null ? "" : ck;
        if (web != null) {
            web.evaluateJavascript("window.KB_onChaoxingStage && window.KB_onChaoxingStage("
                    + JSONObject.quote(t) + ",'fetch')", null);
        }
        io.execute(() -> call2("KB_onChaoxing", ChaoxingClient.fetchMyLessons(cookie), t));
    }

    /** 用户取消学习通登录。在主线程调用。 */
    void cancelChaoxingLogin(String token) {
        call2("KB_onChaoxing", "{\"ok\":false,\"code\":\"cancel\",\"err\":\"已取消学习通登录\"}",
                token == null ? "" : token);
    }

    /** 最近一次同步的中文步骤日志。 */
    @JavascriptInterface
    public String syncLog() {
        return JwClient.lastLog;
    }

    /** 最近一次操作实际请求过的 URL（连接白名单页展示）。 */
    @JavascriptInterface
    public String requestLog() {
        return JwClient.reqLog;
    }

    // ---------- 提醒 ----------

    @JavascriptInterface
    public void setReminders(String json) {
        Notifier.schedule(ctx, json);
    }

    @JavascriptInterface
    public void setRemindEnabled(boolean on) {
        Notifier.setEnabled(ctx, on);
        if (!on) Notifier.cancelAll(ctx);
    }

    @JavascriptInterface
    public boolean getRemindEnabled() {
        return Notifier.isEnabled(ctx);
    }

    @JavascriptInterface
    public void testNotify() {
        Notifier.show(ctx, "上课提醒测试", "通知通道正常，上课前会这样提醒你");
    }

    @JavascriptInterface
    public String appVersion() {
        return BuildConfig.VERSION_NAME;
    }

    /** 检查 GitHub Releases 最新版本；结果回调 window.KB_onUpdate(json)。 */
    @JavascriptInterface
    public void checkUpdate(String repo) {
        io.execute(() -> call("KB_onUpdate", UpdateClient.check(repo)));
    }

    /** 应用内下载更新 APK；进度回调 window.KB_onUpdateDownload(json)。 */
    @JavascriptInterface
    public void downloadUpdate(String url) {
        UpdateDownloader.start(ctx, url, json -> call("KB_onUpdateDownload", json));
    }

    /** 取消正在进行的更新下载。 */
    @JavascriptInterface
    public void cancelUpdateDownload() {
        UpdateDownloader.cancel();
    }

    /** 安装已下载好的更新 APK（无权限时先跳到系统“安装未知应用”设置页）。 */
    @JavascriptInterface
    public void installUpdate() {
        main.post(() -> UpdateDownloader.install(ctx, json -> call("KB_onUpdateDownload", json)));
    }

    /** 从“安装未知应用”设置页返回后继续安装。在主线程调用。 */
    void onResumeInstall() {
        UpdateDownloader.onResume(ctx, json -> call("KB_onUpdateDownload", json));
    }

    /** 用系统浏览器打开 GitHub 下载页。仅允许 https://github.com/ 链接。 */
    @JavascriptInterface
    public void openExternal(String url) {
        final String u = url == null ? "" : url.trim();
        main.post(() -> {
            if (!u.startsWith("https://github.com/")) {
                if (web != null) web.evaluateJavascript("window.KB_onToastMsg && window.KB_onToastMsg('下载链接无效')", null);
                return;
            }
            try {
                Intent it = new Intent(Intent.ACTION_VIEW, Uri.parse(u));
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(it);
            } catch (Throwable e) {
                if (web != null) web.evaluateJavascript("window.KB_onToastMsg && window.KB_onToastMsg('未找到可用浏览器')", null);
            }
        });
    }

    /** 按键轻震动（毫秒），由 JS 在「按键震动」开启时调用。 */
    @JavascriptInterface
    public void vibrate(int ms) {
        try {
            if (ms < 5) ms = 5;
            if (ms > 60) ms = 60;
            Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
        } catch (Throwable ignored) {
        }
    }

    private void call(String fn, String jsonArg) {
        main.post(() -> {
            if (web != null) web.evaluateJavascript("window." + fn + "(" + jsonArg + ")", null);
        });
    }

    private void call2(String fn, String jsonArg, String arg2) {
        main.post(() -> {
            if (web != null) web.evaluateJavascript(
                    "window." + fn + "(" + jsonArg + "," + JSONObject.quote(arg2 == null ? "" : arg2) + ")", null);
        });
    }

    private static String err(String msg) {
        return "{\"ok\":false,\"err\":\"" + esc(msg) + "\"}";
    }

    private static String esc(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("\"", "\\\"")
                .replace("\n", " ").replace("\r", " ");
    }
}