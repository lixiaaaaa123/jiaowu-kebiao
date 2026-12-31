package com.gxxd.kebiao;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 应用内下载更新 APK 并调起系统安装器。
 * 进度通过 window.KB_onUpdateDownload(json) 回调前端：
 * phase: start / progress / verify / done / installing / permission / permission_denied / cancelled / error
 */
public final class UpdateDownloader {

    public static final String APK_NAME = "update.apk";
    private static final String PART_NAME = "update.apk.part";
    private static final String ALLOWED_PREFIX = "https://github.com/lixiaaaaa123/jiaowu-kebiao/";

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final AtomicLong GEN = new AtomicLong(0);
    private static volatile boolean running = false;
    private static volatile boolean cancelled = false;
    private static volatile long activeGen = 0;
    private static volatile HttpURLConnection activeConn;
    private static volatile boolean awaitingPermission = false;

    public interface Listener {
        void onEvent(String json);
    }

    private UpdateDownloader() {
    }

    public static File dir(Context ctx) {
        File d = new File(ctx.getFilesDir(), "update");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    public static File apkFile(Context ctx) {
        return new File(dir(ctx), APK_NAME);
    }

    private static File partFile(Context ctx) {
        return new File(dir(ctx), PART_NAME);
    }

    public static boolean isAllowedUrl(String url) {
        if (url == null) return false;
        String u = url.trim();
        String low = u.toLowerCase();
        return u.startsWith(ALLOWED_PREFIX) && low.endsWith(".apk") && u.indexOf("..") < 0;
    }

    public static synchronized void start(Context ctx, String url, Listener l) {
        final Context app = ctx.getApplicationContext();
        final String u = url == null ? "" : url.trim();
        if (!isAllowedUrl(u)) {
            emit(l, event("error", -1, 0, 0, "", "下载链接无效"));
            return;
        }
        if (running) {
            emit(l, event("error", -1, 0, 0, "", "正在下载更新，请稍候"));
            return;
        }
        running = true;
        cancelled = false;
        final long gen = GEN.incrementAndGet();
        activeGen = gen;
        safeDelete(partFile(app));
        safeDelete(apkFile(app));
        emit(l, event("start", 0, 0, 0, "开始下载更新包", ""));

        Thread t = new Thread(() -> {
            HttpURLConnection cn = null;
            InputStream in = null;
            FileOutputStream out = null;
            long done = 0, total = -1;
            try {
                String[] candidates = new String[]{
                        u,
                        "https://gh-proxy.com/" + u,
                        "https://ghproxy.net/" + u
                };
                Exception lastErr = null;
                boolean ok = false;
                for (int ci = 0; ci < candidates.length; ci++) {
                    if (cancelled || activeGen != gen) throw new CancelException();
                    if (ci > 0) {
                        safeDelete(partFile(app));
                        done = 0;
                        total = -1;
                        emit(l, event("start", 0, 0, 0, "直连失败，正在切换备用线路 " + ci + "/" + (candidates.length - 1) + "…", ""));
                    }
                    try {
                        URL cur = new URL(candidates[ci]);
                        int code = 0;
                        for (int hop = 0; hop < 6; hop++) {
                            cn = (HttpURLConnection) cur.openConnection();
                            activeConn = cn;
                            cn.setConnectTimeout(ci == 0 ? 10000 : 15000);
                            cn.setReadTimeout(ci == 0 ? 20000 : 30000);
                            cn.setInstanceFollowRedirects(false);
                            cn.setRequestMethod("GET");
                            cn.setRequestProperty("User-Agent", "GxxdKebiao-Android");
                            cn.setRequestProperty("Accept", "application/octet-stream");
                            code = cn.getResponseCode();
                            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                                String loc = cn.getHeaderField("Location");
                                cn.disconnect();
                                activeConn = null;
                                if (loc == null || loc.trim().isEmpty()) throw new Exception("下载重定向失败");
                                cur = new URL(cur, loc.trim());
                                continue;
                            }
                            break;
                        }
                        if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
                        total = cn.getContentLengthLong();
                        in = new BufferedInputStream(cn.getInputStream(), 16384);
                        out = new FileOutputStream(partFile(app));
                        byte[] buf = new byte[16384];
                        long lastPost = 0;
                        done = 0;
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            if (cancelled || activeGen != gen) throw new CancelException();
                            out.write(buf, 0, n);
                            done += n;
                            long now = SystemClock.elapsedRealtime();
                            if (now - lastPost >= 80 || (total > 0 && done >= total)) {
                                lastPost = now;
                                int pct = total > 0 ? (int) Math.min(100, done * 100 / total) : -1;
                                emit(l, event("progress", pct, done, total, "", ""));
                            }
                        }
                        out.flush();
                        out.close();
                        out = null;
                        in.close();
                        in = null;
                        if (cn != null) {
                            cn.disconnect();
                            cn = null;
                        }
                        activeConn = null;
                        if (cancelled || activeGen != gen) throw new CancelException();
                        if (total > 0 && done != total) throw new Exception("下载不完整");
                        if (done < 1024) throw new Exception("更新包为空");
                        emit(l, event("verify", 100, done, total, "正在校验安装包…", ""));
                        String bad = verify(app, partFile(app));
                        if (bad != null) throw new Exception(bad);
                        ok = true;
                        break;
                    } catch (CancelException ce) {
                        throw ce;
                    } catch (Exception ex) {
                        lastErr = ex;
                        try { if (out != null) out.close(); } catch (Exception ignored) {}
                        try { if (in != null) in.close(); } catch (Exception ignored) {}
                        out = null;
                        in = null;
                        if (cn != null) {
                            try { cn.disconnect(); } catch (Exception ignored) {}
                            cn = null;
                        }
                        activeConn = null;
                        safeDelete(partFile(app));
                        if (ci == candidates.length - 1) break;
                    }
                }
                if (!ok) {
                    if (lastErr != null) throw lastErr;
                    throw new Exception("下载失败");
                }
                if (cancelled || activeGen != gen) throw new CancelException();
                if (!partFile(app).renameTo(apkFile(app))) throw new Exception("保存安装包失败");

                running = false;
                activeConn = null;
                emit(l, event("done", 100, done, total, "下载完成，正在调起安装…", ""));
                install(app, l);
            } catch (CancelException ce) {
                safeDelete(partFile(app));
                running = false;
                activeConn = null;
                emit(l, event("cancelled", 0, done, total, "已取消下载", ""));
            } catch (Exception e) {
                safeDelete(partFile(app));
                running = false;
                activeConn = null;
                if (cancelled || activeGen != gen) {
                    emit(l, event("cancelled", 0, done, total, "已取消下载", ""));
                } else {
                    String m = e.getMessage();
                    if (m == null || m.trim().isEmpty()) m = e.getClass().getSimpleName();
                    String low = m.toLowerCase();
                    if (e instanceof java.net.SocketTimeoutException || low.contains("timeout") || low.contains("timed out")) {
                        m = "下载超时，请切换网络后重试，或点“浏览器打开”";
                    }
                    emit(l, event("error", -1, done, total, "", "下载失败：" + m));
                }
            } finally {
                try { if (out != null) out.close(); } catch (Exception ignored) {}
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                if (cn != null) {
                    try { cn.disconnect(); } catch (Exception ignored) {}
                }
                activeConn = null;
                if (running && activeGen == gen) running = false;
            }
        }, "kb-update-download");
        t.start();
    }

    public static void cancel() {
        cancelled = true;
        HttpURLConnection c = activeConn;
        if (c != null) {
            try { c.disconnect(); } catch (Exception ignored) {}
        }
    }

    /** 已下载完成时调起安装；无权限则先跳到系统授权页，返回后由 onResume 继续。 */
    public static void install(Context ctx, Listener l) {
        final Context app = ctx.getApplicationContext();
        if (!apkFile(app).exists()) {
            emit(l, event("error", 100, 0, 0, "", "还没有下载更新包"));
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !app.getPackageManager().canRequestPackageInstalls()) {
            awaitingPermission = true;
            emit(l, event("permission", 100, 0, 0, "请在系统设置中允许“安装未知应用”，返回后自动安装", ""));
            try {
                Intent it = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + app.getPackageName()));
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                app.startActivity(it);
            } catch (Throwable e) {
                awaitingPermission = false;
                try {
                    Intent it = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + app.getPackageName()));
                    it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    app.startActivity(it);
                } catch (Throwable e2) {
                    emit(l, event("error", 100, 0, 0, "", "打不开安装权限设置：" + e2.getMessage()));
                }
            }
            return;
        }
        launchInstaller(app, l);
    }

    /** MainActivity.onResume 调用：从“安装未知应用”设置页返回后继续安装。 */
    public static boolean onResume(Context ctx, Listener l) {
        if (!awaitingPermission) return false;
        awaitingPermission = false;
        final Context app = ctx.getApplicationContext();
        if (Build.VERSION.SDK_INT >= 26 && !app.getPackageManager().canRequestPackageInstalls()) {
            emit(l, event("permission_denied", 100, 0, 0, "未开启安装权限，可点击“安装”重新授权", ""));
            return true;
        }
        if (!apkFile(app).exists()) {
            emit(l, event("error", 100, 0, 0, "", "更新包已不存在，请重新下载"));
            return true;
        }
        launchInstaller(app, l);
        return true;
    }

    private static void launchInstaller(Context app, Listener l) {
        try {
            File apk = apkFile(app);
            Uri uri = Uri.parse("content://" + ApkProvider.AUTHORITY + "/" + APK_NAME);
            Intent it = new Intent(Intent.ACTION_VIEW);
            it.setDataAndType(uri, "application/vnd.android.package-archive");
            it.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            it.setClipData(ClipData.newRawUri("apk", uri));
            app.startActivity(it);
            emit(l, event("installing", 100, apk.length(), apk.length(), "已调起系统安装界面，请点击“安装”", ""));
        } catch (Throwable e) {
            String m = e.getMessage();
            if (m == null || m.trim().isEmpty()) m = e.getClass().getSimpleName();
            emit(l, event("error", 100, 0, 0, "", "调起安装失败：" + m));
        }
    }

    /** 校验下载的 APK：包名、签名证书必须与当前安装的应用一致。返回 null 表示通过。 */
    private static String verify(Context ctx, File apk) {
        try {
            PackageManager pm = ctx.getPackageManager();
            int flags = PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES;
            PackageInfo info = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
            if (info == null) return "安装包解析失败";
            if (!ctx.getPackageName().equals(info.packageName)) return "安装包包名不匹配";
            PackageInfo self = pm.getPackageInfo(ctx.getPackageName(), flags);
            String apkSigner = signerSha(info);
            String selfSigner = signerSha(self);
            if (apkSigner == null || selfSigner == null) return "安装包签名信息缺失";
            if (!apkSigner.equals(selfSigner)) return "安装包签名校验失败";
            return null;
        } catch (Throwable e) {
            return "安装包校验失败";
        }
    }

    private static String signerSha(PackageInfo info) throws Exception {
        Signature[] sigs = null;
        if (Build.VERSION.SDK_INT >= 28 && info.signingInfo != null) {
            SigningInfo si = info.signingInfo;
            if (si.hasMultipleSigners()) {
                sigs = si.getApkContentsSigners();
            } else {
                sigs = si.getSigningCertificateHistory();
                if (sigs == null || sigs.length == 0) sigs = si.getApkContentsSigners();
            }
        }
        if ((sigs == null || sigs.length == 0) && info.signatures != null) {
            sigs = info.signatures;
        }
        if (sigs == null || sigs.length == 0) return null;
        Signature s = sigs[sigs.length - 1];
        byte[] d = MessageDigest.getInstance("SHA-256").digest(s.toByteArray());
        StringBuilder sb = new StringBuilder();
        for (byte b : d) {
            String h = Integer.toHexString(b & 0xff);
            if (h.length() == 1) sb.append('0');
            sb.append(h);
        }
        return sb.toString();
    }

    private static void emit(Listener l, String json) {
        if (l == null) return;
        MAIN.post(() -> l.onEvent(json));
    }

    private static String event(String phase, int percent, long downloaded, long total, String msg, String err) {
        try {
            JSONObject o = new JSONObject();
            o.put("phase", phase);
            o.put("percent", percent);
            o.put("downloaded", downloaded);
            o.put("total", total);
            if (msg != null && !msg.isEmpty()) o.put("msg", msg);
            if (err != null && !err.isEmpty()) o.put("err", err);
            return o.toString();
        } catch (Exception e) {
            return "{\"phase\":\"error\",\"err\":\"内部错误\"}";
        }
    }

    private static void safeDelete(File f) {
        try { if (f != null && f.exists()) f.delete(); } catch (Exception ignored) {}
    }

    private static final class CancelException extends Exception {
    }
}