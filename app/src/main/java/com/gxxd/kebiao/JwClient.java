package com.gxxd.kebiao;

import android.content.Context;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.spec.RSAPublicKeySpec;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * 正方新版教务（jwglxt）通用客户端：不内置任何学校，教务地址来自用户填写的学校档案。
 * 适配器：
 *  1) 正方新版 · 直登：login_slogin.html + csrftoken + RSA 密码；
 *  2) 正方新版 · 统一身份认证（金智 CAS）：学校 SSO 入口（如 /sso/jziotlogin）→ authserver 登录页
 *     表单（明文密码，needCaptcha 判断验证码）→ 跟 ticket 链回教务拿会话 → 再走同一套正方数据接口。
 * 数据：课表 N2151 / 成绩 N305005 / 考试 N358105。
 */
public final class JwClient {

    private static final String UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
    public static String lastLog = "";  // 同步步骤日志（中文）
    public static String reqLog = "";   // 实际请求过的 URL（连接白名单页展示）

    private static Context appCtx = null;
    private static final long DNS_TTL_MS = 30L * 60L * 1000L; // 兜底 IP / DNS 状态缓存 30 分钟

    /** 由 Bridge 在启动时调用：读取上次保存的兜底 IP 与 DNS 状态，重启 App 后也能直接走直连。 */
    public static void init(Context c) {
        if (c == null) return;
        appCtx = c.getApplicationContext();
        loadDnsCache();
    }

    /**
     * 柳职大（zfjw.lzzy.net / authserver.lzzy.net）统一身份认证已升级为新版 IAM 并带动态 JS 风控，
     * 普通 HTTP 会直接 412；改用 App 内 WebView 登录后复用正方数据接口。
     */
    public static boolean needsWebLogin(String apiRoot, String ssoUrl) {
        String t = ((apiRoot == null ? "" : apiRoot) + " " + (ssoUrl == null ? "" : ssoUrl))
                .toLowerCase(java.util.Locale.ROOT);
        return t.contains("lzzy.net") || t.contains("lzzy.edu.cn");
    }

    private static synchronized void log(String s) { lastLog = lastLog + s + "\n"; }
    private static synchronized void req(String m, String url) { reqLog = reqLog + m + " " + url + "\n"; }

    private JwClient() {}

    // ==================== 探测：正方新版 / 通用网页登录导入 ====================

    /**
     * 返回 JSON：
     * 正方成功 {ok:true, vendor:"zf", base:"http://host", apiRoot:"http://host/jwglxt", captcha:false, title}
     * 网页登录导入 {ok:true, vendor:"web", webLogin:true, base:"入口地址", preset?:"scuec", schoolName?, title}
     *     ——任意学校的教务 / 统一认证入口都能用：App 内 WebView 登录后读取课表页；
     *       中南民族大学额外带三条固定入口（preset:"scuec"）和校名。
     * 失败 {ok:false, type:"net", err, suggest:[...]}（只有确实打不开时才失败）
     */
    public static String probe(String rawUrl) {
        lastLog = "";
        reqLog = "";
        try {
            String in = rawUrl == null ? "" : rawUrl.trim();
            if (in.isEmpty()) return probeFail("net", "请先填写教务系统网址", null);
            if (!in.matches("(?i)^https?://.*")) in = "http://" + in;
            URL u;
            try { u = new URL(in); } catch (Exception e) {
                return probeFail("net", "网址格式不对，示例：http://xjw.xxx.edu.cn", null);
            }
            String origin = u.getProtocol() + "://" + u.getAuthority();
            // 中南民族大学（含选课系统 scmu.edu.cn）：数字校园/金智统一身份认证 + SSFW，
            // 仍走网页登录导入，保留三条官方线路预设与校名。
            if (isScuecHost(u.getHost())) return probeScuecOk();
            String path = u.getPath() == null ? "" : u.getPath();
            int xt = path.indexOf("/xtgl");
            if (xt >= 0) path = path.substring(0, xt);
            while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
            if (path.endsWith(".html") || path.endsWith(".htm")) path = "";

            // 1) 先记录会跳统一身份认证的入口，但不直接判成正方：
            //    很多非正方学校也接同一个 authserver，早退会把它们误判成正方。
            String entryCas = "";
            if (!path.isEmpty()) {
                try {
                    Resp dr = getFollow(in, new LinkedHashMap<>(), null);
                    if (dr.location != null && isCasUrl(dr.location)) entryCas = in;
                } catch (Exception ignored) {}
            }
            String guessCas = "";
            if (entryCas.isEmpty()) {
                // 根路径部署的正方常把 CAS 入口挂在 /sso/jziotlogin；其他学校也可能有这个入口
                try {
                    String ssoGuess = origin + "/sso/jziotlogin";
                    Resp dr = getFollow(ssoGuess, new LinkedHashMap<>(), null);
                    if (dr.location != null && isCasUrl(dr.location)) guessCas = ssoGuess;
                } catch (Exception ignored) {}
            }

            List<String> roots = new ArrayList<>();
            if (!path.isEmpty()) {
                roots.add(origin + path);
                if (!path.endsWith("/jwglxt")) roots.add(origin + path + "/jwglxt");
            }
            if (!path.endsWith("/jwglxt")) roots.add(origin + "/jwglxt");
            roots.add(origin);

            boolean anyOk = false;
            boolean reachable = false; // 服务器给过任何 HTTP 响应（含 404/403/5xx）就算“能打开”
            String lastErr = "";
            String anyTitle = "";

            for (String root : roots) {
                try {
                    Resp r = getFollow(root + "/xtgl/login_slogin.html", new LinkedHashMap<>(), null);
                    reachable = true;
                    if (r.location != null && isCasUrl(r.location)) {
                        // 登录页被统一认证拦截：只有确认正方公钥接口存在才判成正方 CAS，否则按通用网页登录处理
                        if (looksLikeZf(root)) {
                            String ssoUrl = !entryCas.isEmpty() ? entryCas
                                    : (!guessCas.isEmpty() ? guessCas : root + "/sso/jziotlogin");
                            return probeCasOk(ssoUrl, origin);
                        }
                        break;
                    }
                    if (r.code == 200 && isZfLogin(r.body)) {
                        // apiRoot 以“重定向后的最终地址”为准（如根路径部署的学校：/jwglxt/* 会 302 到 /xtgl/*）
                        String finalUrl = r.url != null && !r.url.isEmpty() ? r.url : (root + "/xtgl/login_slogin.html");
                        String apiRoot = root;
                        int idx = finalUrl.indexOf("/xtgl/login_slogin.html");
                        if (idx > 0) apiRoot = finalUrl.substring(0, idx);
                        String baseOrigin = origin;
                        try {
                            URL fu = new URL(finalUrl);
                            baseOrigin = fu.getProtocol() + "://" + fu.getAuthority();
                        } catch (Exception ignored) {}
                        // 同一个学校既暴露正方登录页又能走统一认证（如广西现代职院）：沿用 CAS 自动登录
                        if (!entryCas.isEmpty() || !guessCas.isEmpty()) {
                            String ssoUrl = !entryCas.isEmpty() ? entryCas : guessCas;
                            return probeCasOk(ssoUrl, origin);
                        }
                        JSONObject ok = new JSONObject();
                        ok.put("ok", true);
                        ok.put("vendor", "zf");
                        ok.put("base", baseOrigin);
                        ok.put("apiRoot", apiRoot);
                        ok.put("captcha", zfCaptcha(r.body));
                        ok.put("title", titleOf(r.body));
                        ok.put("suggest", new JSONArray());
                        return ok.toString();
                    }
                    if (r.code == 200) {
                        anyOk = true;
                        anyTitle = titleOf(r.body);
                        if (isCasPage(r.body)) break;
                    }
                } catch (Exception e) {
                    lastErr = shortErr(e);
                }
            }

            // 2) 没确认是正方新版：按通用「网页登录导入」成功返回，App 内打开入口让用户自己登录
            if (reachable || anyOk || !entryCas.isEmpty() || !guessCas.isEmpty()) {
                String webEntry = !entryCas.isEmpty() ? entryCas : (!guessCas.isEmpty() ? guessCas : in);
                String title = anyTitle.isEmpty() ? "网页登录导入" : anyTitle;
                return probeWebOk(webEntry, title);
            }
            return probeFail("net", "打不开该网址" + (lastErr.isEmpty() ? "" : "：" + lastErr), null);
        } catch (Exception e) {
            return probeFail("net", "探测异常：" + shortErr(e), null);
        }
    }

    /** 正方新版公钥接口：返回 JSON（含 modulus/exponent）才确认是正方。 */
    private static boolean looksLikeZf(String root) {
        try {
            Resp pk = get(root + "/xtgl/login_getPublicKey.html", new LinkedHashMap<>(), null);
            return pk.code == 200 && pk.body != null
                    && pk.body.contains("modulus") && pk.body.contains("exponent");
        } catch (Exception ignored) {
            return false;
        }
    }

    private static String probeWebOk(String entry, String title) {
        try {
            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            ok.put("vendor", "web");
            ok.put("webLogin", true);
            ok.put("base", entry);
            ok.put("apiRoot", "");
            ok.put("ssoUrl", "");
            ok.put("captcha", false);
            ok.put("title", title == null ? "" : title);
            ok.put("suggest", new JSONArray());
            return ok.toString();
        } catch (Exception e) {
            return probeFail("net", "探测异常：" + shortErr(e), null);
        }
    }

    /** 识别为「中南民族大学」：金智新版统一认证 + 教务师生端，App 内网页登录后读取课表。 */
    private static boolean isScuecHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(java.util.Locale.ROOT);
        return h.equals("scuec.edu.cn") || h.endsWith(".scuec.edu.cn")
                || h.equals("scmu.edu.cn") || h.endsWith(".scmu.edu.cn");
    }

    private static String probeScuecOk() {
        try {
            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            ok.put("vendor", "web");
            ok.put("preset", "scuec");
            ok.put("schoolName", "中南民族大学");
            ok.put("base", "https://ssfw.scuec.edu.cn/ssfw/index.do");
            ok.put("apiRoot", "https://ssfw.scuec.edu.cn/ssfw");
            ok.put("ssoUrl", "https://id.scuec.edu.cn/authserver/index.do");
            ok.put("webLogin", true);
            ok.put("captcha", false);
            ok.put("title", "中南民族大学 · 统一身份认证");
            ok.put("suggest", new JSONArray());
            return ok.toString();
        } catch (Exception e) {
            return probeFail("net", "探测异常：" + shortErr(e), null);
        }
    }

    /** 识别为「正方新版 · 统一身份认证（CAS）」：ssoUrl 是跳去 authserver 的那个入口地址。 */
    private static String probeCasOk(String ssoUrl, String origin) {
        try {
            String apiRoot = origin;
            try {
                String p = new URL(ssoUrl).getPath();
                if (p != null) {
                    int i = p.toLowerCase().indexOf("/sso");
                    if (i > 0) apiRoot = origin + p.substring(0, i);
                }
            } catch (Exception ignored) {}
            JSONObject ok = new JSONObject();
            ok.put("ok", true);
            ok.put("vendor", "zf");
            ok.put("sso", true);
            ok.put("ssoUrl", ssoUrl);
            ok.put("base", origin);
            ok.put("apiRoot", apiRoot);
            ok.put("captcha", false);
            ok.put("title", "统一身份认证");
            ok.put("suggest", new JSONArray());
            return ok.toString();
        } catch (Exception e) {
            return probeFail("net", "探测异常：" + shortErr(e), null);
        }
    }

    private static String probeFail(String type, String err, JSONArray suggest) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("type", type);
            o.put("err", err == null ? "" : err);
            o.put("suggest", suggest == null ? new JSONArray() : suggest);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"type\":\"net\",\"err\":\"探测失败\"}";
        }
    }

    private static boolean isZfLogin(String body) {
        if (body == null) return false;
        boolean csrf = body.contains("csrftoken");
        boolean mark = body.contains("jwglxt") || body.contains("zftal")
                || body.contains("login_getPublicKey") || body.contains("dlsfbxyzm");
        return csrf && mark;
    }

    private static boolean zfCaptcha(String body) {
        String v = group(body, "dlsfbxyzm[^>]*value\\s*=\\s*\"?\\s*([01])");
        if ("1".equals(v)) return true;
        return Pattern.compile("<input[^>]*(id|name)\\s*=\\s*\"yzm\"").matcher(body).find();
    }

    private static boolean isCasUrl(String s) {
        if (s == null) return false;
        String l = s.toLowerCase();
        return l.contains("authserver") || l.contains("cas/login") || l.contains("/cas/")
                || l.contains("sso") || l.contains("统一身份认证");
    }

    private static boolean isCasPage(String body) {
        if (body == null) return false;
        return body.contains("统一身份认证") || body.contains("authserver") || body.contains("casLogin")
                || body.contains("CAS登录") || body.contains("cas/login");
    }

    private static String titleOf(String body) {
        String t = group(body, "(?s)<title>(.*?)</title>");
        if (t == null) return "";
        return t.replaceAll("<[^>]+>", "").replaceAll("\\s+", " ").trim();
    }

    private static String hostOf(String url) {
        try { return new URL(url).getHost(); } catch (Exception e) { return ""; }
    }

    private static String shortErr(Exception e) {
        String m = e.getMessage();
        return m == null ? e.getClass().getSimpleName() : m;
    }

    /**
     * 找不到入口时，扫首页（和用户填的页面）里疑似教务的链接给用户做提示；
     * 对疑似入口页再抓一层，把“即将离开本站 → 继续访问 http://zfjw.xxx/sso/...”这类跳转目标也挖出来。
     */
    private static JSONArray scanSuggest(String origin, String pageUrl) {
        JSONArray out = new JSONArray();
        try {
            List<String> pages = new ArrayList<>();
            pages.add(origin + "/");
            if (pageUrl != null && pageUrl.toLowerCase().startsWith("http") && !pageUrl.equals(origin + "/")) {
                pages.add(pageUrl);
            }
            List<String> suspects = new ArrayList<>();
            for (String pg : pages) {
                try {
                    Resp r = getFollow(pg, new LinkedHashMap<>(), null);
                    if (r.code != 200 || r.body == null) continue;
                    Matcher m = Pattern.compile("href\\s*=\\s*[\"']([^\"'#]+)[\"']").matcher(r.body);
                    while (m.find() && suspects.size() < 4) {
                        String href = m.group(1).trim();
                        String abs;
                        try { abs = new URL(new URL(pg), href).toString(); } catch (Exception e) { continue; }
                        String low = abs.toLowerCase();
                        if (!(low.contains("jwglxt") || low.contains("jwxt") || low.contains("/jw/")
                                || low.contains("jw.") || low.contains("xjw."))) continue;
                        if (low.endsWith(".js") || low.endsWith(".css") || low.endsWith(".png")
                                || low.endsWith(".jpg") || low.endsWith(".ico")) continue;
                        if (!suspects.contains(abs)) suspects.add(abs);
                    }
                } catch (Exception ignored) {}
            }
            int n = Math.min(suspects.size(), 3);
            for (int i = 0; i < n && out.length() < 5; i++) {
                String s = suspects.get(i);
                addNew(out, s, 5);
                try {
                    Resp r2 = getFollow(s, new LinkedHashMap<>(), null);
                    if (r2.code != 200 || r2.body == null) continue;
                    Matcher m2 = Pattern.compile("https?://[A-Za-z0-9._\\-:/?=&%]+").matcher(r2.body);
                    while (m2.find() && out.length() < 5) {
                        String u2 = m2.group();
                        String l2 = u2.toLowerCase();
                        if (!(l2.contains("jw") || l2.contains("sso") || l2.contains("authserver") || l2.contains("zftal"))) continue;
                        if (l2.contains(".js") || l2.contains(".css") || l2.contains(".png")
                                || l2.contains(".jpg") || l2.contains(".ico")) continue;
                        addNew(out, u2, 5);
                    }
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static void addNew(JSONArray arr, String s, int max) {
        if (s == null || arr.length() >= max) return;
        for (int i = 0; i < arr.length(); i++) if (s.equals(arr.optString(i))) return;
        arr.put(s);
    }

    // ==================== 同步 ====================

    /** 返回 JSON 字符串：{ok:true, xnm, xqm, kb:{...}, cj:{...}, ks:{...}} 或 {ok:false, err} */
    public static String sync(String apiRoot, String user, String pass) {
        return sync(apiRoot, "", user, pass);
    }

    /** ssoUrl 非空 → 走统一身份认证（金智 CAS）登录；为空 → 走正方直登。 */
    public static String sync(String apiRoot, String ssoUrl, String user, String pass) {
        Map<String, String> cookies = new LinkedHashMap<>();
        lastLog = "";
        reqLog = "";
        String root = apiRoot == null ? "" : apiRoot.trim();
        while (root.endsWith("/")) root = root.substring(0, root.length() - 1);
        try {
            if (root.isEmpty()) return fail("未配置教务地址");
            String ss = ssoUrl == null ? "" : ssoUrl.trim();
            String err;
            if (!ss.isEmpty()) {
                log("登录方式: 统一身份认证（CAS 单点登录）");
                String[] res = casLogin(ss, root, user, pass, cookies);
                err = res[0];
                if (err == null && res[1] != null && !res[1].isEmpty() && !res[1].equals(root)) {
                    log("教务接口地址以登录落点为准: " + res[1]);
                    root = res[1];
                }
            } else {
                err = login(root, user, pass, cookies);
                if (err != null && (err.contains("用户名或密码") || err.contains("密码错误"))) {
                    // 直登被拒：若教务站存在统一身份认证入口（如 /sso/jziotlogin），学生账号多半只走 CAS，自动改走单点登录
                    try {
                        String ssoGuess = root + "/sso/jziotlogin";
                        Resp dr = getFollow(ssoGuess, new LinkedHashMap<>(), null);
                        if (dr.location != null && isCasUrl(dr.location)) {
                            log("直登被拒，发现统一身份认证入口，改走 CAS 单点登录");
                            cookies.clear();
                            String[] res = casLogin(ssoGuess, root, user, pass, cookies);
                            err = res[0];
                            if (err == null && res[1] != null && !res[1].isEmpty() && !res[1].equals(root)) {
                                log("教务接口地址以登录落点为准: " + res[1]);
                                root = res[1];
                            }
                        }
                    } catch (Exception ignored) {}
                }
            }
            if (err != null) { log("登录失败: " + err); return fail(err); }
            log("登录成功");
            return fetchAll(root, cookies, false);
        } catch (java.net.UnknownHostException e) {
            log("DNS异常: " + e);
            String host = lastHost();
            return fail("域名解析失败：当前网络没解析出" + (host.isEmpty() ? "学校域名" : " " + host)
                    + "。请切换 Wi-Fi / 4G / 5G，或开关一次飞行模式后，点「立即同步教务」重试");
        } catch (java.net.SocketTimeoutException e) {
            log("超时: " + e);
            return fail("连接学校服务器超时：请切换网络（校园网 ↔ 流量）后，点「立即同步教务」重试");
        } catch (java.net.ConnectException e) {
            log("连接异常: " + e);
            return fail("连不上学校服务器：请切换网络（校园网 ↔ 流量）后，点「立即同步教务」重试");
        } catch (Exception e) {
            log("异常: " + e);
            String lastReq = lastRequestUrl();
            int qm = lastReq.indexOf('?');
            if (qm > 0) lastReq = lastReq.substring(0, qm);
            return fail("同步异常：" + e + (lastReq.isEmpty() ? "" : "（卡在 " + lastReq + "）"));
        }
    }

    /** WebView 网页登录成功后的同步：不保存密码，用 WebView 里拿到的教务 Cookie 复用正方数据接口。 */
    public static String syncWithCookies(String apiRoot, String cookieHeader) {
        Map<String, String> cookies = parseCookieHeader(cookieHeader);
        lastLog = "";
        reqLog = "";
        String root = apiRoot == null ? "" : apiRoot.trim();
        while (root.endsWith("/")) root = root.substring(0, root.length() - 1);
        try {
            if (root.isEmpty()) return fail("未配置教务地址");
            if (cookies.isEmpty()) return failNeedWebLogin("还没拿到教务登录状态，请在网页里登录一次");
            log("登录方式: 网页登录（新版统一身份认证）");
            return fetchAll(root, cookies, true);
        } catch (java.net.UnknownHostException e) {
            log("DNS异常: " + e);
            String host = lastHost();
            return fail("域名解析失败：当前网络没解析出" + (host.isEmpty() ? "学校域名" : " " + host)
                    + "。请切换 Wi-Fi / 4G / 5G，或开关一次飞行模式后，点「立即同步教务」重试");
        } catch (java.net.SocketTimeoutException e) {
            log("超时: " + e);
            return fail("连接学校服务器超时：请切换网络（校园网 ↔ 流量）后，点「立即同步教务」重试");
        } catch (java.net.ConnectException e) {
            log("连接异常: " + e);
            return fail("连不上学校服务器：请切换网络（校园网 ↔ 流量）后，点「立即同步教务」重试");
        } catch (Exception e) {
            log("异常: " + e);
            String lastReq = lastRequestUrl();
            int qm = lastReq.indexOf('?');
            if (qm > 0) lastReq = lastReq.substring(0, qm);
            return fail("同步异常：" + e + (lastReq.isEmpty() ? "" : "（卡在 " + lastReq + "）"));
        }
    }

    /** 已登录后并行拉取课表 / 成绩 / 考试。webSession=true 时校验会话是否仍有效。 */
    private static String fetchAll(String root, Map<String, String> cookies, boolean webSession) throws Exception {
        int[] term = currentTerm();
        String xnm = String.valueOf(term[0]);
        String xqm = String.valueOf(term[1]);

        // 登录完成后：课表 / 成绩 / 考试 三个接口并行拉取；成绩、考试失败不拖垮课表。
        final String fRoot = root;
        final String fXnm = xnm;
        final String fXqm = xqm;
        final Map<String, String> baseCookies = new LinkedHashMap<>(cookies);
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(3);
        java.util.concurrent.Future<String> kbF = pool.submit(new java.util.concurrent.Callable<String>() {
            @Override public String call() throws Exception {
                return fetchKb(fRoot, fXnm, fXqm, new LinkedHashMap<>(baseCookies));
            }
        });
        java.util.concurrent.Future<String> cjF = pool.submit(new java.util.concurrent.Callable<String>() {
            @Override public String call() {
                try {
                    return fetchCj(fRoot, fXnm, fXqm, new LinkedHashMap<>(baseCookies));
                } catch (Throwable e) {
                    log("成绩获取失败（不影响课表）: " + e);
                    return "{}";
                }
            }
        });
        java.util.concurrent.Future<String> ksF = pool.submit(new java.util.concurrent.Callable<String>() {
            @Override public String call() {
                try {
                    return fetchKs(fRoot, fXnm, fXqm, new LinkedHashMap<>(baseCookies));
                } catch (Throwable e) {
                    log("考试获取失败（不影响课表）: " + e);
                    return "{}";
                }
            }
        });
        String kb, cj, ks;
        try {
            kb = kbF.get();
            try { cj = cjF.get(); } catch (Throwable t) { cj = "{}"; }
            try { ks = ksF.get(); } catch (Throwable t) { ks = "{}"; }
        } catch (java.util.concurrent.ExecutionException ee) {
            Throwable cause = ee.getCause();
            if (cause instanceof Exception) throw (Exception) cause;
            throw ee;
        } finally {
            pool.shutdownNow();
        }

        if (webSession && !looksLikeKbJson(kb)) {
            String head = kb == null ? "" : kb.replaceAll("\\s+", " ").trim();
            if (head.length() > 120) head = head.substring(0, 120);
            log("网页会话已失效或课表接口返回异常: " + head);
            return failNeedWebLogin("教务登录已过期或未成功进入教务系统，请在网页里重新登录一次");
        }

        JSONObject out = new JSONObject();
        out.put("ok", true);
        out.put("xnm", xnm);
        out.put("xqm", xqm);
        out.put("kb", safeObj(kb));
        out.put("cj", safeObj(cj));
        out.put("ks", safeObj(ks));
        return out.toString();
    }

    private static Map<String, String> parseCookieHeader(String header) {
        Map<String, String> jar = new LinkedHashMap<>();
        if (header == null || header.trim().isEmpty()) return jar;
        for (String part : header.split(";")) {
            String kv = part == null ? "" : part.trim();
            int eq = kv.indexOf('=');
            if (eq <= 0) continue;
            String k = kv.substring(0, eq).trim();
            String v = kv.substring(eq + 1).trim();
            if (!k.isEmpty()) jar.put(k, v);
        }
        return jar;
    }

    /** 正方课表接口正常时返回 JSON，且带 kbList（空周也会有空数组）；登录页 HTML / 重定向页不算。 */
    private static boolean looksLikeKbJson(String s) {
        if (s == null || s.trim().isEmpty()) return false;
        try {
            JSONObject o = new JSONObject(s);
            return o.has("kbList") || o.has("items");
        } catch (Exception e) {
            return false;
        }
    }

    private static String fetchKb(String root, String xnm, String xqm, Map<String, String> cookies) throws Exception {
        Resp kbr = postData(root + "/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151",
                "xnm=" + xnm + "&xqm=" + xqm, cookies,
                root + "/kbcx/xskbcx_cxXsKbIndex.html?gnmkdm=N2151");
        String kb = kbr.body;
        // 部分学校（如广西现代职院）的学期代码仍用 1/2，先按 3/12 查不到课表时再按 1/2 补查一次
        String altXqm = "3".equals(xqm) ? "1" : ("12".equals(xqm) ? "2" : "");
        if (!hasKbList(kb) && !altXqm.isEmpty()) {
            Resp kbAlt = postData(root + "/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151",
                    "xnm=" + xnm + "&xqm=" + altXqm, cookies,
                    root + "/kbcx/xskbcx_cxXsKbIndex.html?gnmkdm=N2151");
            if (hasKbList(kbAlt.body)) {
                kb = kbAlt.body;
                log("课表改用备用学期代码 xqm=" + altXqm);
            }
        }
        log("课表 len=" + kb.length());
        return kb;
    }

    private static String fetchCj(String root, String xnm, String xqm, Map<String, String> cookies) throws Exception {
        Resp cjr = postData(root + "/cjcx/cjcx_cxDgXscj.html?doType=query&gnmkdm=N305005",
                "xnm=&xqm=&queryModel.currentPage=1&queryModel.showCount=300&queryModel.sortName=&queryModel.sortOrder=asc",
                cookies, root + "/cjcx/cjcx_cxDgXscjIndex.html?gnmkdm=N305005");
        log("成绩 len=" + (cjr.body == null ? 0 : cjr.body.length()));
        return cjr.body;
    }

    private static String fetchKs(String root, String xnm, String xqm, Map<String, String> cookies) throws Exception {
        Resp ksr = postData(root + "/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105",
                "xnm=" + xnm + "&xqm=" + xqm + "&queryModel.currentPage=1&queryModel.showCount=100",
                cookies, root + "/kwgl/kscx_cxXsksxxIndex.html?gnmkdm=N358105");
        log("考试 len=" + (ksr.body == null ? 0 : ksr.body.length()));
        return ksr.body;
    }

    private static String lastRequestUrl() {
        if (reqLog == null || reqLog.trim().isEmpty()) return "";
        String[] lines = reqLog.trim().split("\\r?\\n");
        if (lines.length == 0) return "";
        String line = lines[lines.length - 1].trim();
        int sp = line.indexOf(' ');
        return sp > 0 ? line.substring(sp + 1) : line;
    }

    private static String lastHost() {
        String u = lastRequestUrl();
        try { return new URL(u).getHost(); } catch (Exception e) { return ""; }
    }

    
    /** 登录成功返回 null，失败返回原因。 */
    private static String login(String root, String user, String pass, Map<String, String> cookies) throws Exception {
        String loginUrl = root + "/xtgl/login_slogin.html";
        Resp page = get(loginUrl, cookies, null);
        if (page.code != 200) return "登录页打不开（HTTP " + page.code + "），检查网址或教务是否外网开放";
        String csrf = group(page.body, "name=\"csrftoken\"[^>]*value=\"([^\"]+)\"");
        if (csrf == null) csrf = group(page.body, "id=\"csrftoken\"[^>]*value=\"([^\"]+)\"");
        if (csrf == null) return "登录页结构变化，未找到 csrftoken（可能不是正方新版教务）";

        Resp pk = get(root + "/xtgl/login_getPublicKey.html", cookies, loginUrl);
        JSONObject key = new JSONObject(pk.body);
        String mm = rsa(pass, key.getString("modulus"), key.getString("exponent"));

        String form = "yhm=" + enc(user) + "&mm=" + enc(mm) + "&csrftoken=" + enc(csrf);
        Resp r = post(loginUrl, form, cookies, loginUrl);
        if (r.code == 302 || r.code == 301) {
            String loc = r.location == null ? "" : r.location;
            if (loc.contains("index_initMenu") || loc.contains("xtgl/index")) {
                String abs;
                try { abs = new URL(new URL(loginUrl), loc).toString(); } catch (Exception e) { abs = loc.startsWith("http") ? loc : root + loc; }
                get(abs, cookies, loginUrl);
                return null;
            }
            return "登录后被退回：" + loc;
        }
        String msg = group(r.body, "(?s)<p id=\"tips\"[^>]*>(.*?)</p>");
        if (msg != null) msg = msg.replaceAll("<[^>]+>", "").trim();
        if (msg == null || msg.isEmpty()) msg = group(r.body, "<font[^>]*color=\"red\"[^>]*>([^<]+)</font>");
        if (msg == null || msg.isEmpty()) msg = group(r.body, "id=\"tips\"[^>]*>([^<]+)<");
        if (msg != null) msg = msg.trim();
        if (msg == null || msg.isEmpty()) {
            if (r.body.contains("验证码")) msg = "需要验证码，请稍后再试或先用浏览器登录一次";
            else if (r.body.contains("密码错误") || r.body.contains("用户名或密码")) msg = "用户名或密码错误";
            else if (r.body.contains("logout")) return null;
            else msg = "登录失败（HTTP " + r.code + "），教务退回登录页：账号或密码错误";
        }
        return msg;
    }

    /**
     * 金智统一身份认证（CAS）登录：从 ssoUrl（如 http://zfjw.lzzy.net/sso/jziotlogin）跳到 authserver 登录页
     * → （needCaptcha 判断，需要验证码则中止）→ POST 学号密码 → 跟 ticket 链回到教务，拿到教务会话 cookie。
     * 返回 {errOrNull, apiRootOrNull}；apiRoot 取登录落点（.../xtgl/index_initMenu 之前的部分）。
     */
    private static String[] casLogin(String ssoUrl, String root, String user, String pass,
                                     Map<String, String> jwCookies) throws Exception {
        Map<String, String> casCookies = new LinkedHashMap<>();
        String jwHost = hostOf(root);

        // 1) 顺着重定向走到 CAS 登录页（authserver 与教务不同域，cookie 分开存，避免相互覆盖）
        String cur = ssoUrl;
        String page = null;
        String pageUrl = "";
        for (int i = 0; i < 6; i++) {
            Map<String, String> jar = sameHost(cur, jwHost) ? jwCookies : casCookies;
            Resp r = get(cur, jar, null);
            if (isRedir(r.code) && r.location != null) {
                String nx = absUrl(cur, r.location);
                if (nx == null) return new String[]{"统一身份认证跳转地址异常", null};
                cur = nx;
                continue;
            }
            if (r.code == 200 && r.body != null && r.body.contains("casLoginForm")) {
                page = r.body;
                pageUrl = cur;
                break;
            }
            return new String[]{"打不开统一身份认证登录页（HTTP " + r.code + "），确认网址是学校 SSO 入口", null};
        }
        if (page == null) return new String[]{"统一身份认证跳转次数过多，未到登录页", null};

        // 2) 解析表单隐藏字段与提交地址
        String lt = group(page, "name=\"lt\"[^>]*value=\"([^\"]*)\"");
        String exec = group(page, "name=\"execution\"[^>]*value=\"([^\"]*)\"");
        String evt = group(page, "name=\"_eventId\"[^>]*value=\"([^\"]*)\"");
        String dllt = group(page, "name=\"dllt\"[^>]*value=\"([^\"]*)\"");
        String rmShown = group(page, "name=\"rmShown\"[^>]*value=\"([^\"]*)\"");
        String action = group(page, "(?s)<form[^>]*id=\"casLoginForm\"[^>]*action=\"([^\"]+)\"");
        if (lt == null || exec == null || action == null) {
            return new String[]{"统一身份认证登录页结构变化（未找到 lt/execution），暂不支持该校", null};
        }

        // 3) 是否需要验证码（金智 CAS：needCaptcha.html?username=xxx 返回 true/false）
        String ncUrl = pageUrl;
        int q = ncUrl.indexOf('?');
        if (q > 0) ncUrl = ncUrl.substring(0, q);
        int sl = ncUrl.lastIndexOf('/');
        ncUrl = ncUrl.substring(0, sl + 1) + "needCaptcha.html?username=" + enc(user);
        try {
            Resp nc = get(ncUrl, casCookies, pageUrl);
            if (nc.body != null && nc.body.contains("true")) {
                return new String[]{"该校统一身份认证登录需要验证码，当前版本无法自动过验证码", null};
            }
        } catch (Exception ignored) {}

        // 4) POST 学号密码（这台 authserver 是明文表单提交，无前端加密）
        String postUrl = absUrl(pageUrl, unescapeHtml(action));
        if (postUrl == null) return new String[]{"统一身份认证表单地址异常", null};
        String form = "username=" + enc(user) + "&password=" + enc(pass) + "&captchaResponse="
                + "&lt=" + enc(lt)
                + "&dllt=" + enc(dllt == null ? "userNamePasswordLogin" : dllt)
                + "&execution=" + enc(exec)
                + "&_eventId=" + enc(evt == null ? "submit" : evt)
                + "&rmShown=" + enc(rmShown == null ? "1" : rmShown);
        Resp pr = post(postUrl, form, casCookies, pageUrl);

        if (isRedir(pr.code) && pr.location != null) {
            // 5) 跟 ticket 链回教务：jziotlogin?ticket → ;jsessionid → ticketlogin → login_slogin → index_initMenu
            String c2 = absUrl(postUrl, pr.location);
            Resp last = null;
            String lastUrl = "";
            String prev = postUrl;
            for (int i = 0; i < 10 && c2 != null; i++) {
                Map<String, String> jar = sameHost(c2, jwHost) ? jwCookies : casCookies;
                Resp rr;
                try {
                    rr = get(c2, jar, prev);
                } catch (java.io.IOException e) {
                    // 学校网关在统一认证跳回教务这一步偶尔会掐断 HTTP 连接，改走同地址 HTTPS 再试
                    if (c2.startsWith("http://")) {
                        String httpsUrl = "https://" + c2.substring(7);
                        log("连接被重置，改走 HTTPS 重试: " + httpsUrl);
                        rr = get(httpsUrl, jar, prev);
                        c2 = httpsUrl;
                    } else {
                        throw e;
                    }
                }
                if (isRedir(rr.code) && rr.location != null) {
                    String nx = absUrl(c2, rr.location);
                    if (nx == null) break;
                    prev = c2;
                    c2 = nx;
                    continue;
                }
                last = rr;
                lastUrl = c2;
                break;
            }
            if (last == null) return new String[]{"统一身份认证后跳转次数过多，未回到教务系统", null};
            if (last.code == 200 && (lastUrl.contains("index_initMenu") || lastUrl.contains("/xtgl/index")
                    || (last.body != null && (last.body.contains("index_initMenu") || last.body.contains("/xtgl/index"))))) {
                String api = root;
                int k = lastUrl.indexOf("/xtgl/");
                if (k > 0) api = lastUrl.substring(0, k);
                return new String[]{null, api};
            }
            if (lastUrl.contains("login_slogin")) return new String[]{"统一身份认证已通过，但教务系统未放行（未建立教务会话）", null};
            return new String[]{"统一身份认证后未进入教务系统（落点 HTTP " + last.code + "）", null};
        }

        // 6) 没跳转：大多是账号或密码不对，把 authserver 的提示抠出来
        String msg = group(pr.body, "(?s)id=\"msg\"[^>]*>(.*?)</");
        if (msg == null || msg.trim().isEmpty()) msg = group(pr.body, "(?s)id=\"showErrorTip\"[^>]*>(.*?)</");
        if (msg == null || msg.trim().isEmpty()) msg = group(pr.body, "(?s)class=\"auth_error\"[^>]*>([^<]{2,60})<");
        if (msg != null) msg = msg.replaceAll("<[^>]+>", "").replaceAll("\\s+", " ").trim();
        if (msg == null || msg.isEmpty()) msg = "账号或密码可能不对（HTTP " + pr.code + "）";
        return new String[]{"统一身份认证：" + msg, null};
    }

    private static boolean isRedir(int code) {
        return code == 301 || code == 302 || code == 303 || code == 307 || code == 308;
    }

    private static boolean sameHost(String url, String host) {
        String h = hostOf(url);
        return !h.isEmpty() && h.equalsIgnoreCase(host == null ? "" : host);
    }

    private static String absUrl(String base, String loc) {
        if (loc == null) return null;
        try { return new URL(new URL(base), loc).toString(); } catch (Exception e) { return null; }
    }

    private static String unescapeHtml(String s) {
        if (s == null) return null;
        return s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
                .replace("&quot;", "\"").replace("&#39;", "'").replace("&#x2F;", "/");
    }

    /** 当前学年学期：9-1月为第一学期(xqm=3)，2-7月为第二学期(xqm=12)。 */
    public static int[] currentTerm() {
        Calendar c = Calendar.getInstance();
        int y = c.get(Calendar.YEAR);
        int m = c.get(Calendar.MONTH) + 1;
        if (m >= 9) return new int[]{y, 3};
        if (m == 1) return new int[]{y - 1, 3};
        return new int[]{y - 1, 12};
    }

    private static String rsa(String plain, String modulusB64, String exponentB64) throws Exception {
        BigInteger m = new BigInteger(1, Base64.decode(modulusB64, Base64.DEFAULT));
        BigInteger e = new BigInteger(1, Base64.decode(exponentB64, Base64.DEFAULT));
        PublicKey pub = KeyFactory.getInstance("RSA").generatePublic(new RSAPublicKeySpec(m, e));
        Cipher c = Cipher.getInstance("RSA/ECB/PKCS1Padding");
        c.init(Cipher.ENCRYPT_MODE, pub);
        return Base64.encodeToString(c.doFinal(plain.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
    }

    // ---------- HTTP ----------

    private static class Resp {
        int code;
        String body;
        String location;
        String url; // 这一跳实际请求的地址
    }

    private static Resp get(String url, Map<String, String> cookies, String referer) throws Exception {
        Exception last = null;
        for (int i = 0; i < 3; i++) {
            try {
                return request(url, "GET", null, cookies, referer);
            } catch (java.net.SocketException e) {
                last = e;
                if (i < 2) Thread.sleep(700);
            } catch (java.io.IOException e) {
                String m = e.getMessage();
                if (m != null && (m.contains("reset") || m.contains("Broken pipe") || m.contains("unexpected end of stream"))) {
                    last = e;
                    if (i < 2) Thread.sleep(700);
                } else {
                    throw e;
                }
            }
        }
        throw last;
    }

    private static Resp post(String url, String form, Map<String, String> cookies, String referer) throws Exception {
        return request(url, "POST", form, cookies, referer);
    }

    /** 教务数据 POST 用：连接被重置时重试，避免同步中途因一次抖动失败。 */
    private static Resp postData(String url, String form, Map<String, String> cookies, String referer) throws Exception {
        Exception last = null;
        for (int i = 0; i < 3; i++) {
            try {
                return request(url, "POST", form, cookies, referer);
            } catch (java.net.SocketException e) {
                last = e;
                if (i < 2) Thread.sleep(700);
            }
        }
        throw last;
    }

    /** GET 并跟随最多 3 次重定向；发现跳去 CAS 时原样返回（带 location）供调用方判断。 */
    private static Resp getFollow(String url, Map<String, String> cookies, String referer) throws Exception {
        Resp r = get(url, cookies, referer);
        int hops = 0;
        while ((r.code == 301 || r.code == 302 || r.code == 303 || r.code == 307) && hops < 3) {
            String loc = r.location == null ? "" : r.location;
            if (isCasUrl(loc)) return r;
            String next;
            try { next = new URL(new URL(url), loc).toString(); } catch (Exception e) { return r; }
            r = get(next, cookies, url);
            hops++;
        }
        return r;
    }

    private static Resp request(String url, String method, String form,
                                Map<String, String> cookies, String referer) throws Exception {
        String urlHost = hostOfUrl(url);
        boolean hadBroken = !urlHost.isEmpty() && isDnsBrokenFresh(urlHost);
        if (!urlHost.isEmpty() && !systemDnsLikelyOk(urlHost)) {
            Resp fb0 = requestViaIpFallback(url, method, form, cookies, referer);
            if (fb0 != null) return fb0;
            if (hadBroken) {
                // 系统 DNS 本来就解析不了，别再每次去等系统 DNS 超时；直接抛错让上层（CAS 会改走 HTTPS）处理
                throw new java.io.IOException("直连学校服务器失败");
            }
            // 第一次探测失败可能是误判，清掉标记让系统 DNS 再试一次
            clearFallbackState(urlHost);
        }
        java.net.UnknownHostException lastUhe = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                Resp r = requestOnce(url, method, form, cookies, referer);
                if (!urlHost.isEmpty()) markSystemDnsOk(urlHost);
                return r;
            } catch (java.net.UnknownHostException e) {
                lastUhe = e;
                if (!urlHost.isEmpty()) markDnsBroken(urlHost);
                // 手机/运营商 DNS 抽风时：改用公共 HTTP DNS 解析出 IP，再直连 IP（带 Host 头），
                // 只用于 http/https 的学校地址；解析不出来再走下一次重试。
                Resp fb = requestViaIpFallback(url, method, form, cookies, referer);
                if (fb != null) return fb;
                if (attempt == 0) {
                    try { Thread.sleep(600L); } catch (InterruptedException ignored) {}
                }
            }
        }
        throw lastUhe == null ? new java.net.UnknownHostException(url) : lastUhe;
    }

    // 系统 DNS 状态缓存：避免同一轮同步里每次请求都卡在坏掉的系统 DNS 超时上
    private static final Map<String, Long> DNS_OK_AT = new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.Set<String> DNS_BROKEN = java.util.Collections.newSetFromMap(
            new java.util.concurrent.ConcurrentHashMap<String, Boolean>());
    private static final Map<String, String> DNS_FALLBACK_CACHE = new java.util.concurrent.ConcurrentHashMap<>();
    private static final Map<String, Long> DNS_TS = new java.util.concurrent.ConcurrentHashMap<>();
    private static final Map<String, Long> DNS_PERSIST_AT = new java.util.concurrent.ConcurrentHashMap<>();

    private static String hostOfUrl(String url) {
        try {
            String h = new URL(url).getHost();
            return h == null ? "" : h.toLowerCase(java.util.Locale.ROOT);
        } catch (Throwable e) {
            return "";
        }
    }

    private static synchronized void loadDnsCache() {
        if (appCtx == null) return;
        long now = System.currentTimeMillis();
        try {
            String raw = Store.getDnsCache(appCtx);
            if (raw == null || raw.trim().isEmpty()) return;
            JSONObject o = new JSONObject(raw);
            java.util.Iterator<String> it = o.keys();
            while (it.hasNext()) {
                String host = it.next();
                JSONObject e = o.optJSONObject(host);
                if (e == null) continue;
                long ts = e.optLong("ts", 0);
                if (ts <= 0 || now - ts > DNS_TTL_MS) continue;
                String ip = e.optString("ip", "");
                if (validIp(ip)) {
                    DNS_FALLBACK_CACHE.put(host, ip);
                    DNS_TS.put(host, ts);
                }
                DNS_PERSIST_AT.put(host, now);
                if (e.optBoolean("broken", false)) DNS_BROKEN.add(host);
            }
        } catch (Throwable ignored) {}
    }

    private static synchronized void persistDnsCache() {
        if (appCtx == null) return;
        try {
            JSONObject o = new JSONObject();
            long now = System.currentTimeMillis();
            for (Map.Entry<String, String> en : DNS_FALLBACK_CACHE.entrySet()) {
                String host = en.getKey();
                String ip = en.getValue();
                if (!validIp(ip)) continue;
                Long ts = DNS_TS.get(host);
                if (ts == null) ts = now;
                if (now - ts > DNS_TTL_MS) continue;
                JSONObject e = new JSONObject();
                e.put("ip", ip);
                e.put("ts", ts);
                e.put("broken", DNS_BROKEN.contains(host));
                o.put(host, e);
            }
            Store.saveDnsCache(appCtx, o.toString());
        } catch (Throwable ignored) {}
    }

    private static void markDnsBroken(String host) {
        String h = host == null ? "" : host.toLowerCase(java.util.Locale.ROOT);
        if (h.isEmpty()) return;
        DNS_BROKEN.add(h);
        DNS_OK_AT.remove(h);
        DNS_TS.put(h, System.currentTimeMillis());
    }

    private static synchronized void markSystemDnsOk(String host) {
        String h = host == null ? "" : host.toLowerCase(java.util.Locale.ROOT);
        if (h.isEmpty()) return;
        DNS_OK_AT.put(h, System.currentTimeMillis());
        clearFallbackState(h);
    }

    private static void clearFallbackState(String host) {
        String h = host == null ? "" : host.toLowerCase(java.util.Locale.ROOT);
        if (h.isEmpty()) return;
        boolean changed = DNS_BROKEN.remove(h);
        if (DNS_FALLBACK_CACHE.remove(h) != null) changed = true;
        Long oldTs = DNS_TS.remove(h);
        if (oldTs != null) changed = true;
        DNS_PERSIST_AT.remove(h);
        if (changed) persistDnsCache();
    }

    private static boolean isDnsBrokenFresh(String host) {
        if (!DNS_BROKEN.contains(host)) return false;
        Long ts = DNS_TS.get(host);
        if (ts != null && System.currentTimeMillis() - ts > DNS_TTL_MS) {
            clearFallbackState(host);
            return false;
        }
        return true;
    }

    private static void rememberFallback(String host, String ip) {
        String h = host == null ? "" : host.toLowerCase(java.util.Locale.ROOT);
        if (h.isEmpty() || !validIp(ip)) return;
        boolean changed = !ip.equals(DNS_FALLBACK_CACHE.get(h)) || !DNS_BROKEN.contains(h);
        long now = System.currentTimeMillis();
        DNS_FALLBACK_CACHE.put(h, ip);
        DNS_BROKEN.add(h);
        DNS_OK_AT.remove(h);
        DNS_TS.put(h, now);
        Long persistedAt = DNS_PERSIST_AT.get(h);
        if (changed || persistedAt == null || now - persistedAt > 60000L) {
            persistDnsCache();
            DNS_PERSIST_AT.put(h, now);
        }
    }

    /** 最多等 1.2 秒探测系统 DNS；探测失败/超时就标记该域名走公共 DNS 兜底。 */
    private static boolean systemDnsLikelyOk(String host) {
        if (host == null || host.isEmpty() || validIp(host)) return true;
        if (isDnsBrokenFresh(host)) return false;
        Long at = DNS_OK_AT.get(host);
        long now = System.currentTimeMillis();
        if (at != null && now - at < 30000L) return true;
        final java.util.concurrent.atomic.AtomicBoolean ok = new java.util.concurrent.atomic.AtomicBoolean(false);
        Thread t = new Thread(new Runnable() {
            @Override public void run() {
                try {
                    InetAddress a = InetAddress.getByName(host);
                    if (a != null) ok.set(true);
                } catch (Throwable ignored) {}
            }
        }, "dns-probe");
        t.setDaemon(true);
        t.start();
        try { t.join(1200L); } catch (InterruptedException ignored) {}
        if (ok.get()) {
            DNS_OK_AT.put(host, now);
            return true;
        }
        markDnsBroken(host);
        return false;
    }

    /** 系统 DNS 解析失败时的兜底：用公共 HTTP DNS 解析 IP，再用原始 Socket 带 Host 头请求。 */
    private static Resp requestViaIpFallback(String url, String method, String form,
                                             Map<String, String> cookies, String referer) {
        try {
            URL u = new URL(url);
            String scheme = u.getProtocol() == null ? "" : u.getProtocol().toLowerCase(java.util.Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) return null;
            String host = u.getHost();
            if (host == null || host.isEmpty() || validIp(host)) return null;
            String ip = httpDnsLookup(host);
            if (ip == null || ip.isEmpty()) return null;
            log("系统 DNS 解析失败，改用公共 DNS：" + host + " → " + ip);
            int port = u.getPort() == -1 ? (scheme.equals("https") ? 443 : 80) : u.getPort();
            String hostHeader = host + ((u.getPort() != -1 && u.getPort() != 80 && u.getPort() != 443) ? ":" + u.getPort() : "");
            String path = u.getFile();
            if (path == null || path.isEmpty()) path = "/";
            Resp r = socketRequest(url, scheme, host, ip, port, hostHeader, path, method, form, cookies, referer);
            if (r != null) rememberFallback(host, ip);
            return r;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static boolean validIp(String s) {
        if (s == null) return false;
        String h = s.trim();
        if (!h.matches("^\\d{1,3}(\\.\\d{1,3}){3}$")) return false;
        for (String p : h.split("\\.")) {
            try {
                int n = Integer.parseInt(p);
                if (n < 0 || n > 255) return false;
            } catch (Exception e) { return false; }
        }
        return true;
    }

    private static String httpDnsLookup(String host) {
        String h = host.toLowerCase(java.util.Locale.ROOT).trim();
        if (h.isEmpty()) return "";
        long now = System.currentTimeMillis();
        String cached = DNS_FALLBACK_CACHE.get(h);
        Long cachedTs = DNS_TS.get(h);
        if (cached != null && !cached.isEmpty() && (cachedTs == null || now - cachedTs <= DNS_TTL_MS)) {
            return cached;
        }
        if (cached != null) {
            DNS_FALLBACK_CACHE.remove(h);
            DNS_TS.remove(h);
        }
        String ip = "";
        // 1) DNSPod 公共 HTTP DNS：http://119.29.29.29/d?dn=域名 → 纯文本 IP
        try {
            String encHost = java.net.URLEncoder.encode(h, "UTF-8");
            String body = rawDnsGet("119.29.29.29", "/d?dn=" + encHost);
            if (body != null) {
                String[] lines = body.split("\\r?\\n");
                for (String line : lines) {
                    String t = line.trim();
                    if (validIp(t)) { ip = t; break; }
                }
            }
        } catch (Throwable ignored) {}
        // 2) AliDNS 公共 HTTP DNS：http://223.5.5.5/resolve?name=域名&type=1 → JSON
        if (ip.isEmpty()) {
            try {
                String encHost = java.net.URLEncoder.encode(h, "UTF-8");
                String body = rawDnsGet("223.5.5.5", "/resolve?name=" + encHost + "&type=1");
                if (body != null) {
                    Matcher m = Pattern.compile("\"data\"\\s*:\\s*\"((?:\\d{1,3}\\.){3}\\d{1,3})\"").matcher(body);
                    if (m.find() && validIp(m.group(1))) ip = m.group(1);
                }
            } catch (Throwable ignored) {}
        }
        if (!ip.isEmpty()) {
            DNS_FALLBACK_CACHE.put(h, ip);
            DNS_TS.put(h, System.currentTimeMillis());
        }
        return ip;
    }

    /** 直接连公共 DNS 的 HTTP 接口（不依赖系统 DNS）。 */
    private static String rawDnsGet(String ip, String path) {
        Socket sock = null;
        try {
            sock = new Socket();
            sock.connect(new InetSocketAddress(InetAddress.getByName(ip), 80), 4000);
            sock.setSoTimeout(4000);
            OutputStream os = sock.getOutputStream();
            String reqStr = "GET " + path + " HTTP/1.0\r\nHost: " + ip + "\r\nConnection: close\r\n\r\n";
            os.write(reqStr.getBytes(StandardCharsets.UTF_8));
            os.flush();
            InputStream is = sock.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[2048];
            int n;
            while ((n = is.read(buf)) > 0) {
                bo.write(buf, 0, n);
                if (bo.size() > 16384) break;
            }
            String raw = new String(bo.toByteArray(), StandardCharsets.UTF_8);
            int idx = raw.indexOf("\r\n\r\n");
            int sep = 4;
            if (idx < 0) { idx = raw.indexOf("\n\n"); sep = 2; }
            if (idx < 0) return raw.trim();
            return raw.substring(idx + sep).trim();
        } catch (Throwable ignored) {
            return "";
        } finally {
            if (sock != null) try { sock.close(); } catch (Throwable ignored) {}
        }
    }

    // ---------- 直连 IP 连接池（复用 TCP / TLS 连接，不再每个请求重新握手） ----------

    private static class PoolConn {
        Socket socket;
        InputStream in;
        OutputStream out;
        long lastUsed;
        boolean reused;
        boolean keepAlive;
        boolean closed;

        synchronized void close() {
            if (closed) return;
            closed = true;
            try { if (socket != null) socket.close(); } catch (Throwable ignored) {}
        }
    }

    private static final Map<String, java.util.concurrent.ConcurrentLinkedDeque<PoolConn>> CONN_POOL =
            new java.util.concurrent.ConcurrentHashMap<>();
    private static final long CONN_IDLE_MS = 3000L;
    private static final int CONN_POOL_MAX = 4;

    private static String connKey(String scheme, String host, String ip, int port) {
        return (scheme == null ? "" : scheme.toLowerCase(java.util.Locale.ROOT)) + "://"
                + (host == null ? "" : host.toLowerCase(java.util.Locale.ROOT)) + "@" + ip + ":" + port;
    }

    private static PoolConn borrowConn(String key, String scheme, String host, String ip, int port) throws Exception {
        java.util.concurrent.ConcurrentLinkedDeque<PoolConn> dq = CONN_POOL.get(key);
        if (dq != null) {
            while (true) {
                PoolConn c = dq.pollFirst();
                if (c == null) break;
                if (c.closed || c.socket == null || c.socket.isClosed()
                        || System.currentTimeMillis() - c.lastUsed > CONN_IDLE_MS) {
                    c.close();
                    continue;
                }
                c.reused = true;
                c.keepAlive = false;
                return c;
            }
        }
        return createConn(scheme, host, ip, port);
    }

    private static PoolConn createConn(String scheme, String host, String ip, int port) throws Exception {
        Socket raw = new Socket();
        raw.connect(new InetSocketAddress(InetAddress.getByName(ip), port), 15000);
        raw.setSoTimeout(25000);
        Socket sock;
        try {
            if ("https".equalsIgnoreCase(scheme)) {
                SSLSocket ssl = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault())
                        .createSocket(raw, host, port, true);
                SSLParameters sp = ssl.getSSLParameters();
                sp.setEndpointIdentificationAlgorithm("HTTPS");
                try {
                    sp.setServerNames(Collections.singletonList(new SNIHostName(host)));
                } catch (Throwable ignored) {}
                ssl.setSSLParameters(sp);
                ssl.setSoTimeout(25000);
                ssl.startHandshake();
                sock = ssl;
            } else {
                sock = raw;
            }
        } catch (Exception e) {
            try { raw.close(); } catch (Throwable ignored) {}
            throw e;
        }
        PoolConn c = new PoolConn();
        c.socket = sock;
        c.in = new java.io.BufferedInputStream(sock.getInputStream());
        c.out = sock.getOutputStream();
        c.lastUsed = System.currentTimeMillis();
        c.reused = false;
        return c;
    }

    private static void releaseConn(String key, PoolConn c) {
        if (c == null) return;
        if (!c.keepAlive || c.closed || c.socket == null || c.socket.isClosed()) {
            c.close();
            return;
        }
        c.lastUsed = System.currentTimeMillis();
        c.keepAlive = false;
        java.util.concurrent.ConcurrentLinkedDeque<PoolConn> dq = CONN_POOL.get(key);
        if (dq == null) {
            java.util.concurrent.ConcurrentLinkedDeque<PoolConn> fresh = new java.util.concurrent.ConcurrentLinkedDeque<>();
            java.util.concurrent.ConcurrentLinkedDeque<PoolConn> prev = CONN_POOL.putIfAbsent(key, fresh);
            dq = prev == null ? fresh : prev;
        }
        if (dq.size() >= CONN_POOL_MAX) c.close();
        else dq.addFirst(c);
    }

    /** 用 Socket 直连 IP，Host 头保留原域名；同一学校地址复用 TCP/TLS 连接（keep-alive）。 */
    private static Resp socketRequest(String originalUrl, String scheme, String host, String ip,
                                      int port, String hostHeader, String path,
                                      String method, String form,
                                      Map<String, String> cookies, String referer) throws Exception {
        req(form != null ? "POST" : method, originalUrl);
        String key = connKey(scheme, host, ip, port);
        Exception last = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            PoolConn pc = borrowConn(key, scheme, host, ip, port);
            boolean wasReused = pc.reused;
            try {
                Resp r = exchangeOnConn(pc, originalUrl, hostHeader, path, method, form, cookies, referer);
                releaseConn(key, pc);
                return r;
            } catch (Exception e) {
                last = e;
                pc.close();
                // 复用的旧连接可能已被服务器关掉：换一条新连接重试一次
                if (wasReused && attempt == 0) continue;
                throw e;
            }
        }
        throw last == null ? new java.io.IOException("请求失败") : last;
    }

    private static Resp exchangeOnConn(PoolConn pc, String originalUrl, String hostHeader, String path,
                                       String method, String form,
                                       Map<String, String> cookies, String referer) throws Exception {
        OutputStream os = pc.out;
        StringBuilder head = new StringBuilder();
        head.append(method).append(' ').append(path).append(" HTTP/1.1\r\n");
        head.append("Host: ").append(hostHeader).append("\r\n");
        head.append("User-Agent: ").append(UA).append("\r\n");
        head.append("Accept: */*\r\n");
        head.append("Accept-Encoding: identity\r\n");
        head.append("Connection: keep-alive\r\n");
        if (referer != null && !referer.isEmpty()) head.append("Referer: ").append(referer).append("\r\n");
        if (cookies != null && !cookies.isEmpty()) {
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, String> en : cookies.entrySet()) {
                if (sb.length() > 0) sb.append("; ");
                sb.append(en.getKey()).append('=').append(en.getValue());
            }
            head.append("Cookie: ").append(sb.toString()).append("\r\n");
        }
        if (form != null) {
            byte[] fb = form.getBytes(StandardCharsets.UTF_8);
            head.append("Content-Type: application/x-www-form-urlencoded\r\n");
            head.append("X-Requested-With: XMLHttpRequest\r\n");
            head.append("Content-Length: ").append(fb.length).append("\r\n\r\n");
            os.write(head.toString().getBytes(StandardCharsets.UTF_8));
            os.write(fb);
        } else {
            head.append("\r\n");
            os.write(head.toString().getBytes(StandardCharsets.UTF_8));
        }
        os.flush();

        InputStream in = pc.in;
        String status = readLine(in);
        if (status == null || !status.startsWith("HTTP/")) throw new java.io.IOException("HTTP 响应为空");
        Resp r = new Resp();
        r.url = originalUrl;
        String[] parts = status.split(" ");
        try { r.code = parts.length > 1 ? Integer.parseInt(parts[1].trim()) : 0; } catch (Exception e) { r.code = 0; }
        int contentLength = -1;
        boolean chunked = false;
        String connHdr = "";
        String line;
        while ((line = readLine(in)) != null && !line.isEmpty()) {
            int c = line.indexOf(':');
            if (c <= 0) continue;
            String k = line.substring(0, c).trim().toLowerCase(java.util.Locale.ROOT);
            String v = line.substring(c + 1).trim();
            if (k.equals("location")) r.location = v;
            else if (k.equals("set-cookie")) {
                if (cookies != null) {
                    String kv = v.split(";", 2)[0];
                    int eq = kv.indexOf('=');
                    if (eq > 0) cookies.put(kv.substring(0, eq).trim(), kv.substring(eq + 1).trim());
                }
            } else if (k.equals("content-length")) {
                try { contentLength = Integer.parseInt(v); } catch (Exception ignored) {}
            } else if (k.equals("transfer-encoding") && v.toLowerCase(java.util.Locale.ROOT).contains("chunked")) {
                chunked = true;
            } else if (k.equals("connection")) {
                connHdr = v.toLowerCase(java.util.Locale.ROOT);
            }
        }
        byte[] bodyBytes;
        boolean hasFraming = true;
        if (r.code == 204 || r.code == 304 || "HEAD".equalsIgnoreCase(method)) {
            bodyBytes = new byte[0];
        } else if (chunked) {
            bodyBytes = readChunked(in);
        } else if (contentLength >= 0) {
            bodyBytes = readExactly(in, contentLength);
        } else {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            bodyBytes = bo.toByteArray();
            hasFraming = false;
        }
        r.body = new String(bodyBytes, StandardCharsets.UTF_8);
        boolean http11 = status.startsWith("HTTP/1.1");
        boolean keep = hasFraming && !connHdr.contains("close")
                && (http11 || (status.startsWith("HTTP/1.0") && connHdr.contains("keep-alive")));
        pc.keepAlive = keep;
        pc.lastUsed = System.currentTimeMillis();
        return r;
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') bo.write(b);
        }
        if (b == -1 && bo.size() == 0) return null;
        return new String(bo.toByteArray(), StandardCharsets.UTF_8);
    }

    private static byte[] readExactly(InputStream in, int len) throws Exception {
        byte[] out = new byte[Math.max(0, len)];
        int off = 0;
        while (off < out.length) {
            int n = in.read(out, off, out.length - off);
            if (n < 0) break;
            off += n;
        }
        if (off < out.length) throw new java.io.IOException("响应内容不完整");
        return out;
    }

    private static byte[] readChunked(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        while (true) {
            String line = readLine(in);
            if (line == null) break;
            String hex = line.trim();
            int semi = hex.indexOf(';');
            if (semi >= 0) hex = hex.substring(0, semi).trim();
            if (hex.isEmpty()) continue;
            int size;
            try { size = Integer.parseInt(hex, 16); } catch (Exception e) { break; }
            if (size <= 0) {
                // 读完 trailer
                String t;
                do { t = readLine(in); } while (t != null && !t.isEmpty());
                break;
            }
            bo.write(readExactly(in, size));
            readLine(in); // 每块结尾的 CRLF
        }
        return bo.toByteArray();
    }

    private static Resp requestOnce(String url, String method, String form,
                                Map<String, String> cookies, String referer) throws Exception {
        req(form != null ? "POST" : method, url);
        HttpURLConnection cn = (HttpURLConnection) new URL(url).openConnection();
        cn.setInstanceFollowRedirects(false);
        cn.setConnectTimeout(15000);
        cn.setReadTimeout(25000);
        cn.setRequestProperty("User-Agent", UA);
        cn.setRequestProperty("Accept", "*/*");
        if (referer != null) cn.setRequestProperty("Referer", referer);
        if (!cookies.isEmpty()) {
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, String> en : cookies.entrySet()) {
                if (sb.length() > 0) sb.append("; ");
                sb.append(en.getKey()).append('=').append(en.getValue());
            }
            cn.setRequestProperty("Cookie", sb.toString());
        }
        if (form != null) {
            cn.setDoOutput(true);
            cn.setRequestMethod("POST");
            cn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            cn.setRequestProperty("X-Requested-With", "XMLHttpRequest");
            try (OutputStream os = cn.getOutputStream()) {
                os.write(form.getBytes(StandardCharsets.UTF_8));
            }
        } else {
            cn.setRequestMethod(method);
        }

        Resp r = new Resp();
        r.url = url;
        r.code = cn.getResponseCode();
        r.location = cn.getHeaderField("Location");
        for (Map.Entry<String, java.util.List<String>> h : cn.getHeaderFields().entrySet()) {
            if (h.getKey() != null && h.getKey().equalsIgnoreCase("Set-Cookie")) {
                for (String v : h.getValue()) {
                    String kv = v.split(";", 2)[0];
                    int eq = kv.indexOf('=');
                    if (eq > 0) cookies.put(kv.substring(0, eq).trim(), kv.substring(eq + 1).trim());
                }
            }
        }
        InputStream is = r.code >= 400 ? cn.getErrorStream() : cn.getInputStream();
        r.body = is == null ? "" : read(is);
        cn.disconnect();
        return r;
    }

    private static String read(InputStream is) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
        is.close();
        return new String(bo.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String group(String s, String regex) {
        if (s == null) return null;
        Matcher m = Pattern.compile(regex).matcher(s);
        return m.find() ? m.group(1) : null;
    }

    private static String enc(String s) throws Exception {
        return java.net.URLEncoder.encode(s, "UTF-8");
    }

    private static JSONObject safeObj(String s) {
        try {
            return new JSONObject(s);
        } catch (Exception e) {
            JSONObject o = new JSONObject();
            try {
                o.put("raw", s == null ? "" : s);
            } catch (Exception ignored) {}
            return o;
        }
    }

    private static boolean hasKbList(String s) {
        if (s == null || s.isEmpty()) return false;
        try {
            JSONObject o = new JSONObject(s);
            JSONArray arr = o.optJSONArray("kbList");
            return arr != null && arr.length() > 0;
        } catch (Exception e) {
            return false;
        }
    }

    private static String failNeedWebLogin(String err) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("needWebLogin", true);
            o.put("err", err == null || err.isEmpty() ? "请在新版统一身份认证网页里登录一次" : err);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"needWebLogin\":true,\"err\":\"请在新版统一身份认证网页里登录一次\"}";
        }
    }

    private static String fail(String err) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("err", err == null || err.isEmpty() ? "未知错误（无异常信息）" : err);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"err\":\"内部错误\"}";
        }
    }
}