package com.gxxd.kebiao;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 从 GitHub Releases 读取最新版本信息（公开仓库，无需 Token，不携带任何用户数据）。
 * 返回给前端 window.KB_onUpdate(json)
 */
public final class UpdateClient {

    private UpdateClient() {}

    public static String check(String repo, String tagPrefix) {
        HttpURLConnection cn = null;
        try {
            String r = repo == null ? "" : repo.trim();
            if (!r.matches("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")) {
                return err("仓库名格式不正确");
            }
            String prefix = tagPrefix == null ? "" : tagPrefix.trim();
            URL u = prefix.isEmpty()
                    ? new URL("https://api.github.com/repos/" + r + "/releases/latest")
                    : new URL("https://api.github.com/repos/" + r + "/releases?per_page=100");
            cn = (HttpURLConnection) u.openConnection();
            cn.setConnectTimeout(8000);
            cn.setReadTimeout(8000);
            cn.setRequestMethod("GET");
            cn.setRequestProperty("Accept", "application/vnd.github+json");
            cn.setRequestProperty("User-Agent", "GxxdKebiao-Android");
            cn.setRequestProperty("Cache-Control", "no-cache");
            int code = cn.getResponseCode();
            if (code < 200 || code >= 300) {
                if (code == 404) return err("还没有发布版本");
                if (code == 403 || code == 429) return err("请求太频繁，请稍后再试");
                return err("HTTP " + code);
            }
            InputStream in = cn.getInputStream();
            BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line).append('\n');
            br.close();

            JSONObject o = null;
            if (prefix.isEmpty()) {
                o = new JSONObject(sb.toString());
            } else {
                JSONArray list = new JSONArray(sb.toString());
                String bestTag = "";
                for (int i = 0; i < list.length(); i++) {
                    JSONObject rel = list.optJSONObject(i);
                    if (rel == null || rel.optBoolean("draft", false)) continue;
                    String tag = rel.optString("tag_name", "");
                    if (!tag.startsWith(prefix)) continue;
                    // GitHub 返回顺序不等于版本顺序（1.0.9 可能排在 1.0.10 前面），
                    // 必须遍历全部匹配项，按版本号取最大，不能取第一条。
                    if (o == null || isNewerVersion(tag, bestTag)) {
                        o = rel;
                        bestTag = tag;
                    }
                }
                if (o == null) return err("还没有发布版本");
            }
            String tag = o.optString("tag_name", "");
            String name = o.optString("name", "");
            String notes = o.optString("body", "");
            String page = o.optString("html_url", "");
            String apkUrl = "";
            String apkName = "";
            JSONArray assets = o.optJSONArray("assets");
            if (assets != null) {
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject a = assets.optJSONObject(i);
                    if (a == null) continue;
                    String n = a.optString("name", "");
                    if (n.toLowerCase().endsWith(".apk")) {
                        apkUrl = a.optString("browser_download_url", "");
                        apkName = n;
                        break;
                    }
                }
            }
            if (tag.isEmpty()) return err("最新版本信息为空");
            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("tag", tag);
            out.put("name", name);
            out.put("notes", notes);
            out.put("page", page);
            out.put("apkUrl", apkUrl);
            out.put("apkName", apkName);
            return out.toString();
        } catch (Exception e) {
            String m = e.getMessage();
            if (m == null || m.trim().isEmpty()) m = e.getClass().getSimpleName();
            return err(m);
        } finally {
            if (cn != null) cn.disconnect();
        }
    }

    /** 从 tag 中提取 major.minor.patch，用于比较版本大小。 */
    private static int[] versionParts(String tag) {
        int[] out = new int[]{0, 0, 0};
        if (tag == null) return out;
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("(\\d+)\\.(\\d+)\\.(\\d+)")
                .matcher(tag);
        if (m.find()) {
            try {
                out[0] = Integer.parseInt(m.group(1));
                out[1] = Integer.parseInt(m.group(2));
                out[2] = Integer.parseInt(m.group(3));
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static boolean isNewerVersion(String a, String b) {
        int[] x = versionParts(a);
        int[] y = versionParts(b);
        for (int i = 0; i < 3; i++) {
            if (x[i] != y[i]) return x[i] > y[i];
        }
        return false;
    }

    private static String err(String msg) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("err", msg == null ? "网络错误" : msg);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"err\":\"网络错误\"}";
        }
    }
}
