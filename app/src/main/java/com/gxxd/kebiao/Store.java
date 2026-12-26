package com.gxxd.kebiao;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * 本机存储：多学校档案（school / base / apiRoot / vendor / user）+ AES/GCM 加密密码（密钥在 AndroidKeyStore）。
 * 兼容 v1 单账号数据：首次启动时自动迁移为一个学校档案，旧用户无感升级。
 * 档案里 vendor："zf" = 正方新版教务（可同步）；"web" = 通用网页登录导入（不保存密码，兼容旧值 "scuec"）；
 * "manual" = 手动档案（仅本地排课）。
 */
public final class Store {

    private static final String PREFS = "gxxd_prefs";
    private static final String K_PROFILES = "profiles_v2";
    private static final String K_ACTIVE = "active_v2";
    private static final String K_MIGRATED = "migrated_v2";
    private static final String K_WEB_MIGRATED = "web_migrated_v1";
    private static final String K_SCUEC_MIGRATED_OLD = "scuec_migrated_v1";
    private static final String K_DNS_CACHE = "dns_cache_v1";
    private static final String K_USER_OLD = "jw_user";
    private static final String K_CRED_OLD = "jw_cred_v1";
    private static final String ALIAS = "gxxd_cred_key";

    private Store() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** v1 单账号 -> v2 学校档案（只做一次）。 */
    private static synchronized void ensureMigrated(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (!p.getBoolean(K_MIGRATED, false)) {
            JSONArray arr = new JSONArray();
            String active = "";
            try {
                String user = p.getString(K_USER_OLD, null);
                String cred = p.getString(K_CRED_OLD, null);
                if (user != null && cred != null) {
                    JSONObject o = new JSONObject();
                    String id = newId();
                    o.put("id", id);
                    o.put("school", "广西现代职业技术学院");
                    o.put("base", "http://xjw.gxxd.net.cn");
                    o.put("apiRoot", "http://xjw.gxxd.net.cn/jwglxt");
                    o.put("vendor", "zf");
                    o.put("user", user);
                    o.put("enc", cred);
                    arr.put(o);
                    active = id;
                }
            } catch (Exception ignored) {}
            p.edit().putString(K_PROFILES, arr.toString())
                    .putString(K_ACTIVE, active)
                    .putBoolean(K_MIGRATED, true)
                    .apply();
        }
        migrateWeb(ctx, p);
    }

    /**
     * v2.4.0 起网页登录导入统一用 vendor="web"（任意学校都能用）。
     * 1) 把 v2.3.0 的 "scuec" 档案改成 "web"，保留学号显示、清掉旧密码密文；
     * 2) 把更早版本被误存成 "zf"/"manual" 的中南民族大学档案改成 "web" 并补上官方入口。
     */
    private static void migrateWeb(Context ctx, SharedPreferences p) {
        if (p.getBoolean(K_WEB_MIGRATED, false)) return;
        try {
            JSONArray a = new JSONArray(p.getString(K_PROFILES, "[]"));
            boolean changed = false;
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null) continue;
                String vendor = o.optString("vendor", "manual");
                String blob = o.optString("base", "") + " " + o.optString("apiRoot", "")
                        + " " + o.optString("ssoUrl", "");
                String school = o.optString("school", "");
                String lower = blob.toLowerCase(java.util.Locale.ROOT);
                boolean isScuecHost = lower.contains("scuec.edu.cn") || lower.contains("scmu.edu.cn");
                boolean isScuecName = school.contains("中南民族大学") || school.contains("中南民大");

                if ("scuec".equals(vendor)) {
                    o.put("vendor", "web");
                    if (o.optString("base", "").trim().isEmpty() || !isScuecHost) {
                        o.put("base", "https://ssfw.scuec.edu.cn/ssfw/index.do");
                        o.put("apiRoot", "https://ssfw.scuec.edu.cn/ssfw");
                        o.put("ssoUrl", "https://id.scuec.edu.cn/authserver/index.do");
                    } else {
                        if (o.optString("apiRoot", "").trim().isEmpty()) o.put("apiRoot", "https://ssfw.scuec.edu.cn/ssfw");
                        if (o.optString("ssoUrl", "").trim().isEmpty()) o.put("ssoUrl", "https://id.scuec.edu.cn/authserver/index.do");
                    }
                    if (school.trim().isEmpty()) o.put("school", "中南民族大学");
                    o.put("enc", "");
                    changed = true;
                    continue;
                }
                if (!"zf".equals(vendor) && !"manual".equals(vendor)) continue;
                if (!isScuecHost && !isScuecName) continue;
                // 只迁移中南民大；别的学校档案即便名字像也不动（通用学校由用户重新探测保存）
                o.put("vendor", "web");
                o.put("base", "https://ssfw.scuec.edu.cn/ssfw/index.do");
                o.put("apiRoot", "https://ssfw.scuec.edu.cn/ssfw");
                o.put("ssoUrl", "https://id.scuec.edu.cn/authserver/index.do");
                o.put("enc", "");
                if (school.trim().isEmpty()) o.put("school", "中南民族大学");
                changed = true;
            }
            if (changed) p.edit().putString(K_PROFILES, a.toString()).apply();
            p.edit().putBoolean(K_WEB_MIGRATED, true).apply();
        } catch (Exception ignored) {
            p.edit().putBoolean(K_WEB_MIGRATED, true).apply();
        }
    }

    private static String newId() {
        return "p_" + Long.toString(System.currentTimeMillis(), 36)
                + Integer.toString((int) (Math.random() * 1296), 36);
    }

    private static JSONArray arr(Context ctx) {
        ensureMigrated(ctx);
        try {
            return new JSONArray(prefs(ctx).getString(K_PROFILES, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    /** 对外（JS）只暴露非敏感字段，密码密文永不出原生层。 */
    private static JSONObject pub(JSONObject o) {
        JSONObject r = new JSONObject();
        try {
            r.put("id", o.optString("id"));
            r.put("school", o.optString("school"));
            r.put("base", o.optString("base"));
            r.put("apiRoot", o.optString("apiRoot"));
            r.put("vendor", o.optString("vendor", "manual"));
            r.put("ssoUrl", o.optString("ssoUrl", ""));
            r.put("user", o.optString("user"));
            r.put("hasPass", !o.optString("enc", "").isEmpty());
        } catch (Exception ignored) {}
        return r;
    }

    public static String profilesJson(Context ctx) {
        JSONArray a = arr(ctx);
        JSONArray out = new JSONArray();
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o != null) out.put(pub(o));
        }
        return out.toString();
    }

    public static String activeProfileJson(Context ctx) {
        JSONArray a = arr(ctx);
        String id = prefs(ctx).getString(K_ACTIVE, "");
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o != null && id.equals(o.optString("id"))) return pub(o).toString();
        }
        return "";
    }

    /** 网页登录成功后，把当前正方档案的 apiRoot 更新为登录落点推导出的实际地址（保留密码密文）。 */
    public static void updateActiveApiRoot(Context ctx, String apiRoot) {
        String root = apiRoot == null ? "" : apiRoot.trim();
        if (root.isEmpty()) return;
        try {
            JSONArray a = arr(ctx);
            String id = prefs(ctx).getString(K_ACTIVE, "");
            boolean changed = false;
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null || !id.equals(o.optString("id"))) continue;
                if (!"zf".equals(o.optString("vendor"))) continue;
                if (!root.equals(o.optString("apiRoot"))) {
                    o.put("apiRoot", root);
                    changed = true;
                }
                break;
            }
            if (changed) prefs(ctx).edit().putString(K_PROFILES, a.toString()).apply();
        } catch (Exception ignored) {}
    }

    /** 保存（新增或更新）一个学校档案，并设为当前学校。返回当前档案 JSON。 */
    public static String saveProfile(Context ctx, String json) {
        try {
            JSONObject in = new JSONObject(json);
            JSONArray a = arr(ctx);
            String id = in.optString("id", "");
            JSONObject tgt = null;
            if (!id.isEmpty()) {
                for (int i = 0; i < a.length(); i++) {
                    JSONObject o = a.optJSONObject(i);
                    if (o != null && id.equals(o.optString("id"))) { tgt = o; break; }
                }
            }
            if (tgt == null) {
                tgt = new JSONObject();
                id = newId();
                tgt.put("id", id);
                a.put(tgt);
            }
            String vendor = in.optString("vendor", "manual");
            tgt.put("school", in.optString("school", "未命名学校"));
            tgt.put("base", in.optString("base", ""));
            tgt.put("apiRoot", in.optString("apiRoot", ""));
            tgt.put("vendor", vendor);
            tgt.put("ssoUrl", in.optString("ssoUrl", ""));
            tgt.put("user", in.optString("user", ""));
            String pass = in.optString("pass", "");
            if ("web".equals(vendor) || "scuec".equals(vendor)) {
                // 网页登录导入不保存任何密码密文（从旧 zf 档案改过来时也清掉）
                tgt.put("enc", "");
            } else if (!pass.isEmpty()) {
                tgt.put("enc", encrypt(pass));
            } else if (!tgt.has("enc")) {
                tgt.put("enc", "");
            }
            prefs(ctx).edit().putString(K_PROFILES, a.toString()).putString(K_ACTIVE, id).apply();
            return pub(tgt).toString();
        } catch (Exception e) {
            throw new RuntimeException("保存失败：" + e.getMessage(), e);
        }
    }

    public static String switchProfile(Context ctx, String id) {
        JSONArray a = arr(ctx);
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o != null && id.equals(o.optString("id"))) {
                prefs(ctx).edit().putString(K_ACTIVE, id).apply();
                return pub(o).toString();
            }
        }
        throw new RuntimeException("找不到该学校档案");
    }

    public static String removeProfile(Context ctx, String id) {
        JSONArray a = arr(ctx);
        JSONArray out = new JSONArray();
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o != null && !id.equals(o.optString("id"))) out.put(o);
        }
        String active = prefs(ctx).getString(K_ACTIVE, "");
        if (active.equals(id)) {
            active = "";
            if (out.length() > 0) {
                JSONObject f = out.optJSONObject(0);
                if (f != null) active = f.optString("id", "");
            }
        }
        prefs(ctx).edit().putString(K_PROFILES, out.toString()).putString(K_ACTIVE, active).apply();
        return activeProfileJson(ctx);
    }

    /** 取当前学校账号 [user, pass]；未绑定返回 null。 */
    public static String[] loadActiveCred(Context ctx) {
        String id = prefs(ctx).getString(K_ACTIVE, "");
        JSONArray a = arr(ctx);
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null || !id.equals(o.optString("id"))) continue;
            String user = o.optString("user", "");
            String enc = o.optString("enc", "");
            if (user.isEmpty() || enc.isEmpty()) return null;
            try {
                return new String[]{user, decrypt(enc)};
            } catch (Exception e) {
                throw new RuntimeException("凭据解密失败，请编辑该学校重新填写密码", e);
            }
        }
        return null;
    }

    public static void clearAll(Context ctx) {
        prefs(ctx).edit().remove(K_PROFILES).remove(K_ACTIVE).remove(K_MIGRATED)
                .remove(K_WEB_MIGRATED).remove(K_SCUEC_MIGRATED_OLD)
                .remove(K_USER_OLD).remove(K_CRED_OLD).remove(K_DNS_CACHE).apply();
    }

    /** 系统 DNS 失效时用过的公共 DNS 结果与状态缓存（30 分钟内有效，JwClient 负责解析）。 */
    public static String getDnsCache(Context ctx) {
        return prefs(ctx).getString(K_DNS_CACHE, "");
    }

    public static void saveDnsCache(Context ctx, String json) {
        prefs(ctx).edit().putString(K_DNS_CACHE, json == null ? "" : json).apply();
    }

    // ---------- 加解密（与 v1 相同：AES/GCM + AndroidKeyStore） ----------

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            return (SecretKey) ks.getKey(ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private static String encrypt(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = c.getIV();
        byte[] ct = c.doFinal(plain.getBytes("UTF-8"));
        byte[] out = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, out, 0, iv.length);
        System.arraycopy(ct, 0, out, iv.length, ct.length);
        return Base64.encodeToString(out, Base64.NO_WRAP);
    }

    private static String decrypt(String packed) throws Exception {
        byte[] all = Base64.decode(packed, Base64.NO_WRAP);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, 12));
        return new String(c.doFinal(all, 12, all.length - 12), "UTF-8");
    }
}