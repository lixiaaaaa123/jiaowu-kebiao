package com.gxxd.kebiao;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 学习通（超星）课表导入。
 *
 * 两种入口：
 * 1) 分享链接：用户粘贴 curriculumUuid 分享链接，读取公开课表数据，不需要登录；
 * 2) 登录后的「我的课表」：登录页由超星官方域名在 WebView 中提供，本类只读取 WebView 登录后的
 *    会话 Cookie，带着 Cookie 请求固定接口 https://kb.chaoxing.com/curriculum/getMyLessons，
 *    再按周补齐整学期课表。账号密码不经过本类，也不会被保存或上传。
 */
public final class ChaoxingClient {

    private static final String API = "https://kb.chaoxing.com/curriculum/getOtherLessons?curriculumUuid=";
    private static final String MY_API = "https://kb.chaoxing.com/curriculum/getMyLessons";
    private static final String PAGE = "https://kb.chaoxing.com/res/app/curriculum/schedule.html?curriculumUuid=";
    private static final String HOME = "https://kb.chaoxing.com/res/app/curriculum/schedule.html";
    private static final String UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
    private static final Pattern UUID = Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final int MAX_WEEKS = 30;
    private static final int DEFAULT_WEEKS = 20;
    private static final int PARALLEL_WEEKS = 4;

    private ChaoxingClient() {}

    private static class ApiError extends Exception {
        final String code;
        ApiError(String msg, String code) {
            super(msg);
            this.code = code == null ? "" : code;
        }
    }

    /** 从分享链接/分享文本中找 curriculumUuid。 */
    static String extractUuid(String raw) {
        if (raw == null) return "";
        Matcher m = Pattern.compile("[?&]curriculumUuid=([0-9a-fA-F-]{36})").matcher(raw);
        if (m.find()) {
            String v = m.group(1);
            if (UUID.matcher(v).matches()) return v;
        }
        Matcher all = UUID.matcher(raw);
        return all.find() ? all.group() : "";
    }

    /** 粘贴分享链接导入。返回给前端的 JSON：{ok:true, curriculum:{...}, lessons:[...]} 或 {ok:false, err:"..."}。 */
    public static String fetchLessons(String raw) {
        String uuid = extractUuid(raw);
        if (uuid.isEmpty()) return fail("没识别到学习通课表链接，请重新从学习通「转发 → 复制链接」复制");
        try {
            JSONObject data = getData(API + URLEncoder.encode(uuid, "UTF-8"), "", PAGE + uuid);
            return buildResult(data, uuid, "", PAGE + uuid);
        } catch (ApiError e) {
            return fail(e.getMessage(), e.code);
        } catch (Exception e) {
            return fail("连接学习通失败：" + shortErr(e));
        }
    }

    /** 登录学习通后，用 WebView 的会话 Cookie 读取「我的课表」。 */
    public static String fetchMyLessons(String cookie) {
        if (cookie == null || cookie.trim().isEmpty()) {
            return fail("还没登录学习通，或者登录状态已失效，请重新登录", "auth");
        }
        try {
            JSONObject data = getData(MY_API, cookie, HOME);
            JSONObject cur = data.optJSONObject("curriculum");
            String uuid = cur == null ? "" : cur.optString("uuid", "");
            return buildResult(data, uuid, cookie, HOME);
        } catch (ApiError e) {
            return fail(e.getMessage(), e.code);
        } catch (Exception e) {
            return fail("连接学习通失败：" + shortErr(e));
        }
    }

    /**
     * 首周数据已经拿到后，按 curriculumUuid 拉取 1..maxWeek 每一周，按课程签名去重合并。
     * 学习通同一门课在不同周返回的 lessonId 可能不同，所以按 名称|星期|起始节|长度|周次|单双周 去重。
     */
    private static String buildResult(JSONObject firstData, String uuid, String cookie, String referer) throws Exception {
        Map<String, JSONObject> collected = new LinkedHashMap<>();
        addLessons(firstData.optJSONArray("lessonArray"), collected);

        JSONObject cur = firstData.optJSONObject("curriculum");
        int rawMaxWeek = cur == null ? 0 : cur.optInt("maxWeek", 0);
        int loopMax = rawMaxWeek > 0 ? Math.min(rawMaxWeek, MAX_WEEKS) : DEFAULT_WEEKS;

        if (!uuid.isEmpty() || !cookie.isEmpty()) {
            final String uuidEnc = uuid.isEmpty() ? "" : URLEncoder.encode(uuid, "UTF-8");
            ExecutorService pool = Executors.newFixedThreadPool(Math.min(PARALLEL_WEEKS, loopMax));
            List<Future<JSONArray>> jobs = new ArrayList<>();
            for (int w = 1; w <= loopMax; w++) {
                final int week = w;
                jobs.add(pool.submit(() -> {
                    JSONObject d;
                    if (!uuidEnc.isEmpty()) {
                        d = getData(API + uuidEnc + "&week=" + week, "", referer);
                    } else {
                        d = getData(MY_API + "?week=" + week, cookie, referer);
                    }
                    return d.optJSONArray("lessonArray");
                }));
            }
            ApiError authErr = null;
            for (Future<JSONArray> f : jobs) {
                try {
                    addLessons(f.get(25, TimeUnit.SECONDS), collected);
                } catch (ExecutionException ee) {
                    Throwable cause = ee.getCause();
                    if (cause instanceof ApiError && "auth".equals(((ApiError) cause).code)) {
                        authErr = (ApiError) cause;
                        break;
                    }
                    // 单周失败不直接放弃，其他周已经拿到的课程仍然可用
                } catch (Exception ignored) {
                }
            }
            pool.shutdownNow();
            if (authErr != null) throw authErr;
        }

        if (collected.isEmpty()) {
            return fail("这个学习通课表里没有课程（可能是空课表，或还没从教务导入）", "empty");
        }

        JSONObject outCur = new JSONObject();
        if (cur != null) {
            outCur.put("schoolYear", cur.optString("schoolYear", ""));
            outCur.put("semester", cur.optInt("semester", 0));
            outCur.put("currentWeek", cur.optInt("currentWeek", 0));
            outCur.put("maxWeek", rawMaxWeek);
            outCur.put("firstWeekDate", fmtFirstWeek(cur.optLong("firstWeekDateReal", 0)));
            JSONArray times = cur.optJSONArray("lessonTimeConfigArray");
            outCur.put("timeCount", times == null ? 0 : times.length());
        }

        JSONArray outLessons = new JSONArray();
        for (JSONObject o : collected.values()) outLessons.put(o);

        JSONObject out = new JSONObject();
        out.put("ok", true);
        out.put("curriculum", outCur);
        out.put("lessons", outLessons);
        return out.toString();
    }

    private static void addLessons(JSONArray lessons, Map<String, JSONObject> collected) {
        if (lessons == null) return;
        for (int i = 0; i < lessons.length(); i++) {
            JSONObject x = lessons.optJSONObject(i);
            if (x == null) continue;
            String name = x.optString("name", "").replaceAll("\\s+", " ").trim();
            int day = x.optInt("dayOfWeek", 0);
            int start = x.optInt("beginNumber", 0);
            if (name.isEmpty() || day < 1 || day > 7 || start < 1) continue;
            int len = x.optInt("length", 1);
            if (len < 1) len = 1;
            String weeks = x.optString("weeks", "");
            int weekType = x.optInt("weekType", 2);
            String key = name + "|" + day + "|" + start + "|" + len + "|" + weeks + "|" + weekType;
            if (collected.containsKey(key)) continue;
            try {
                JSONObject o = new JSONObject();
                o.put("name", name);
                o.put("teacherName", x.optString("teacherName", ""));
                o.put("location", x.optString("location", ""));
                o.put("onlineLocation", x.optString("onlineLocation", ""));
                o.put("dayOfWeek", day);
                o.put("beginNumber", start);
                o.put("length", len);
                o.put("weeks", weeks);
                o.put("weekType", weekType);
                o.put("className", x.optString("className", ""));
                collected.put(key, o);
            } catch (Exception ignored) {
            }
        }
    }

    private static JSONObject getData(String url, String cookie, String referer) throws ApiError {
        HttpURLConnection cn = null;
        try {
            URL u = new URL(url);
            cn = (HttpURLConnection) u.openConnection();
            cn.setInstanceFollowRedirects(false);
            cn.setConnectTimeout(10000);
            cn.setReadTimeout(15000);
            cn.setRequestMethod("GET");
            cn.setRequestProperty("User-Agent", UA);
            cn.setRequestProperty("Accept", "application/json, text/plain, */*");
            cn.setRequestProperty("Referer", referer);
            cn.setRequestProperty("Cache-Control", "no-cache");
            if (cookie != null && !cookie.isEmpty()) cn.setRequestProperty("Cookie", cookie);
            int code = cn.getResponseCode();
            InputStream is = code >= 400 ? cn.getErrorStream() : cn.getInputStream();
            String body = is == null ? "" : read(is);
            if (code >= 300 && code < 400) {
                throw new ApiError("学习通登录已失效，请重新登录", "auth");
            }
            if (code == 401 || code == 403) {
                throw new ApiError("学习通登录已失效，请重新登录", "auth");
            }
            if (code != 200) throw new ApiError("学习通接口返回异常（HTTP " + code + "）", "");
            JSONObject root;
            try {
                root = new JSONObject(body);
            } catch (Exception e) {
                throw new ApiError("学习通返回的不是课表数据，链接可能已失效", "");
            }
            int result = root.optInt("result", 0);
            String msg = root.optString("msg", "");
            if (result != 1) {
                boolean authMsg = msg.contains("登录") || msg.contains("用户信息异常");
                if (authMsg) throw new ApiError("学习通登录已失效，请重新登录", "auth");
                throw new ApiError("学习通拒绝请求" + (msg.isEmpty() ? "" : "：" + msg), "");
            }
            JSONObject data = root.optJSONObject("data");
            if (data == null) throw new ApiError("学习通返回的数据不完整", "");
            return data;
        } catch (ApiError e) {
            throw e;
        } catch (Exception e) {
            throw new ApiError("连接学习通失败：" + shortErr(e), "net");
        } finally {
            if (cn != null) cn.disconnect();
        }
    }

    private static String fmtFirstWeek(long ms) {
        if (ms <= 0) return "";
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA);
            f.setTimeZone(TimeZone.getTimeZone("Asia/Shanghai"));
            return f.format(new Date(ms));
        } catch (Exception e) {
            return "";
        }
    }

    private static String read(InputStream is) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
        is.close();
        return new String(bo.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String shortErr(Exception e) {
        String s = e.getMessage();
        if (s == null || s.isEmpty()) s = e.getClass().getSimpleName();
        return s.replace("\n", " ");
    }

    private static String fail(String msg) {
        return fail(msg, "");
    }

    private static String fail(String msg, String code) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("err", msg);
            if (code != null && !code.isEmpty()) o.put("code", code);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"err\":\"内部错误\"}";
        }
    }
}