package com.gxxd.kebiao;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 通用「网页登录导入」容器：
 * - 不收集、不保存账号密码，学校统一身份认证 / 教务登录由学生本人在官方网页里输入；
 * - 打开学校档案里的教务入口网址（中南民族大学保留 教务直连 / 信息门户 / WebVPN 三条预置线路）；
 * - 只允许打开该校主域名下的页面（中南民大额外放行 scmu.edu.cn 选课域名）；
 * - 学生在网页里打开课表查询页后，点「读取本页课表」，用注入脚本解析当前页表格，
 *   识别成功后把课程 JSON 交回 MainActivity / Bridge，接入现有课表。
 */
public class WebLoginActivity extends Activity {

    private static final String URL_SCUEC_DIRECT =
            "https://id.scuec.edu.cn/authserver/login?service=https%3A%2F%2Fssfw.scuec.edu.cn%2Fssfw%2Fcas_index.jsp";
    private static final String URL_SCUEC_PORTAL = "https://ehall.scuec.edu.cn/new/index.html";
    private static final String URL_SCUEC_VPN = "https://webvpn.scuec.edu.cn/";
    private static final String[] SCUEC_MODE_NAMES = {"教务直连", "信息门户", "WebVPN"};
    private static final String[] SCUEC_MODE_URLS = {URL_SCUEC_DIRECT, URL_SCUEC_PORTAL, URL_SCUEC_VPN};

    private WebView web;
    private ProgressBar bar;
    private LinearLayout box;
    private TextView status;
    private TextView readBtn;
    private final List<TextView> modeBtns = new ArrayList<>();
    private final Handler ui = new Handler(Looper.getMainLooper());

    private String school = "";
    private String entryUrl = "";
    private boolean presetScuec = false;
    private String[] modeNames = new String[0];
    private String[] modeUrls = new String[0];
    private final List<String> allowedRoots = new ArrayList<>();
    private int activeMode = 0;
    private boolean reading = false;
    private boolean done = false;
    private boolean pageBlocked = false;
    private boolean pageError = false;
    private boolean errorToasted = false;
    private boolean zfMode = false;       // 柳职大新版统一身份认证：登录后拿教务 Cookie 复用正方接口
    private String zfApiRoot = "";
    private boolean zfFinishing = false;
    private int zfHarvestTries = 0;
    private float density;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        density = getResources().getDisplayMetrics().density;

        Intent it = getIntent();
        school = safe(it.getStringExtra("school"));
        entryUrl = safe(it.getStringExtra("entry"));
        zfMode = "zf_cookie".equals(safe(it.getStringExtra("mode")));
        zfApiRoot = safe(it.getStringExtra("apiRoot"));
        if (entryUrl.isEmpty()) {
            Toast.makeText(this, "还没填教务入口网址，请点「编辑」补上", Toast.LENGTH_SHORT).show();
            setResult(RESULT_CANCELED);
            finish();
            return;
        }

        String entryHost = hostOf(entryUrl);
        presetScuec = isScuecHost(entryHost);
        if (presetScuec) {
            modeNames = SCUEC_MODE_NAMES;
            modeUrls = SCUEC_MODE_URLS;
            allowedRoots.add("scuec.edu.cn");
            allowedRoots.add("scmu.edu.cn");
        } else {
            String root = registrableDomain(entryHost);
            if (root.isEmpty()) {
                Toast.makeText(this, "教务入口网址格式不对，请回「我的」点「编辑」修改", Toast.LENGTH_SHORT).show();
                setResult(RESULT_CANCELED);
                finish();
                return;
            }
            modeNames = new String[]{"教务入口"};
            modeUrls = new String[]{entryUrl};
            allowedRoots.add(root);
        }

        FrameLayout rootView = new FrameLayout(this);
        rootView.setBackgroundColor(0xFFF5F7FA);

        box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(0xFFF5F7FA);
        rootView.addView(box, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 顶栏：标题 + 提示 + 取消
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setBackgroundColor(0xFFFFFFFF);
        top.setPadding(dp(14), dp(10), dp(6), dp(10));

        LinearLayout titleCol = new LinearLayout(this);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        titleCol.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView title = new TextView(this);
        title.setText(school.isEmpty() ? "网页登录导入" : school);
        title.setTextColor(0xFF111827);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);

        TextView sub = new TextView(this);
        sub.setText(zfMode ? "登录新版统一身份认证 → 自动同步课表、成绩、考试"
                : (presetScuec ? "登录统一身份认证 → 打开课表查询 → 读取本页"
                : "登录学校账号 → 打开课表查询 → 读取本页"));
        sub.setTextColor(0xFF6B7280);
        sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        sub.setPadding(0, dp(2), 0, 0);

        titleCol.addView(title);
        titleCol.addView(sub);
        top.addView(titleCol);

        TextView cancel = new TextView(this);
        cancel.setText("取消");
        cancel.setTextColor(0xFF6B7280);
        cancel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        cancel.setPadding(dp(10), dp(8), dp(10), dp(8));
        cancel.setOnClickListener(v -> cancelAndFinish());
        top.addView(cancel);

        // 线路切换栏：只有多线路（目前是中南民大预置）时才显示
        LinearLayout modeBar = new LinearLayout(this);
        modeBar.setOrientation(LinearLayout.HORIZONTAL);
        modeBar.setGravity(Gravity.CENTER_VERTICAL);
        modeBar.setBackgroundColor(0xFFF8FAFC);
        modeBar.setPadding(dp(8), dp(6), dp(8), dp(6));
        if (modeNames.length <= 1) {
            modeBar.setVisibility(View.GONE);
        } else {
            for (int i = 0; i < modeNames.length; i++) {
                final int idx = i;
                TextView mb = new TextView(this);
                mb.setText(modeNames[i]);
                mb.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
                mb.setGravity(Gravity.CENTER);
                mb.setPadding(dp(4), dp(6), dp(4), dp(6));
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                lp.setMargins(dp(3), 0, dp(3), 0);
                mb.setLayoutParams(lp);
                mb.setOnClickListener(v -> loadMode(idx));
                modeBtns.add(mb);
                modeBar.addView(mb);
            }
        }

        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setIndeterminate(true);
        bar.setVisibility(View.GONE);

        web = new WebView(this);
        LinearLayout.LayoutParams webLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);

        // 底部：状态提示 + 读取按钮
        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.HORIZONTAL);
        bottom.setGravity(Gravity.CENTER_VERTICAL);
        bottom.setBackgroundColor(0xFFFFFFFF);
        bottom.setPadding(dp(12), dp(8), dp(10), dp(8));

        status = new TextView(this);
        status.setText("正在打开教务页面…");
        status.setTextColor(0xFF6B7280);
        status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        status.setLineSpacing(0, 1.15f);
        status.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bottom.addView(status);

        readBtn = new TextView(this);
        readBtn.setText(zfMode ? "登录完成，去同步" : "读取本页课表");
        readBtn.setTextColor(0xFFFFFFFF);
        readBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        readBtn.setTypeface(Typeface.DEFAULT_BOLD);
        readBtn.setGravity(Gravity.CENTER);
        readBtn.setPadding(dp(14), dp(9), dp(14), dp(9));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(10));
        bg.setColor(0xFF2563EB);
        readBtn.setBackground(bg);
        readBtn.setOnClickListener(v -> onReadClicked());
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rlp.setMargins(dp(8), 0, 0, 0);
        readBtn.setLayoutParams(rlp);
        bottom.addView(readBtn);

        box.addView(top, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        box.addView(modeBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        box.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        box.addView(web, webLp);
        box.addView(bottom, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        setContentView(rootView);
        styleSystemBars();
        applyInsets(rootView);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        // 不支持多窗口：门户里的「教务系统（师生端）」target=_blank 会直接在当前 WebView 打开
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (bar != null) bar.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            }
        });

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request == null || handleUrl(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(Uri.parse(url));
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                pageBlocked = false;
                pageError = false;
                errorToasted = false;
                zfFinishing = false;
                zfHarvestTries = 0;
                if (reading) setReading(false);
                setStatus("正在打开页面…", false);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (bar != null) bar.setVisibility(View.GONE);
                if (done || view == null) return;
                if (pageError) return; // 保留 onReceivedError 的错误提示，别被登录页提示盖掉
                String pageTitle = view.getTitle() == null ? "" : view.getTitle();
                String lowTitle = pageTitle.toLowerCase(Locale.ROOT);
                if (lowTitle.contains("403") || lowTitle.contains("forbidden")) {
                    showBlockedHint();
                    return;
                }
                if (isAuthUrl(url) || isAuthTitle(lowTitle)) {
                    zfFinishing = false;
                    setStatus(zfMode ? "请在新版统一身份认证页登录（学号密码 / 短信 / 微信扫码均可）"
                            : "请先登录学校账号（学号 + 密码由你本人在网页输入）", false);
                    return;
                }
                if (zfMode) {
                    if (isZfHomeUrl(url)) {
                        setStatus("登录成功，正在同步课表、成绩、考试…", false);
                        scheduleZfFinish(350);
                    } else {
                        setStatus("已打开 " + hostOf(url) + "：完成登录并进入教务首页后会自动同步；也可以点右侧「登录完成，去同步」", false);
                    }
                    check403(view);
                    return;
                }
                String low = (url == null ? "" : url).toLowerCase(Locale.ROOT) + " " + lowTitle;
                if (low.contains("课表") || low.contains("kbcx") || low.contains("kcb") || low.contains("schedule")
                        || low.contains("timetable")) {
                    setStatus("检测到疑似课表页：等表格显示完整后点右侧「读取本页课表」；若页面空白，先在网页切到有课的那一周", false);
                } else {
                    setStatus("已打开 " + hostOf(url) + "：请在里面进入「课表查询 / 我的课表」", false);
                }
                check403(view);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    pageError = true;
                    String desc = error == null ? "网络错误" : String.valueOf(error.getDescription());
                    String tail = presetScuec ? "，或换上方「信息门户」「WebVPN」再试" : "，或回「设置 → 学校与教务」换一个教务入口网址再试";
                    String hint;
                    if (desc.contains("NAME_NOT_RESOLVED") || desc.contains("找不到") || desc.contains("UnknownHost")) {
                        hint = "域名解析失败，请检查手机网络（流量 / Wi-Fi）" + tail;
                    } else {
                        hint = "请检查网络；若只有校园网能访问，请连学校 Wi-Fi / WebVPN 后重试" + tail;
                    }
                    setStatus("网页打不开：" + desc + "。" + hint, true);
                    if (!errorToasted) {
                        errorToasted = true;
                        Toast.makeText(WebLoginActivity.this, "网页打不开：" + desc, Toast.LENGTH_SHORT).show();
                    }
                }
            }
        });

        updateModeStyles();
        loadMode(0);
    }

    private void styleSystemBars() {
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController wic = getWindow().getInsetsController();
                if (wic != null) {
                    wic.setSystemBarsAppearance(
                            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
                }
            } else {
                getWindow().getDecorView().setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            }
        } catch (Throwable ignored) {
        }
    }

    private void applyInsets(FrameLayout rootView) {
        rootView.setOnApplyWindowInsetsListener((v, insets) -> {
            int topInset;
            int bottomInset;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets sys = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                topInset = sys.top;
                bottomInset = sys.bottom;
            } else {
                topInset = insets.getSystemWindowInsetTop();
                bottomInset = insets.getSystemWindowInsetBottom();
            }
            box.setPadding(0, topInset, 0, bottomInset);
            return insets;
        });
        rootView.requestApplyInsets();
    }

    private void loadMode(int idx) {
        if (idx < 0 || idx >= modeUrls.length) idx = 0;
        activeMode = idx;
        updateModeStyles();
        pageBlocked = false;
        setStatus("正在打开「" + modeNames[idx] + "」…", false);
        if (web != null) {
            web.stopLoading();
            web.loadUrl(modeUrls[idx]);
        }
    }

    private void updateModeStyles() {
        for (int i = 0; i < modeBtns.size(); i++) {
            TextView mb = modeBtns.get(i);
            if (mb == null) continue;
            boolean on = i == activeMode;
            GradientDrawable g = new GradientDrawable();
            g.setCornerRadius(dp(14));
            g.setColor(on ? 0xFF2563EB : 0xFFE5E7EB);
            mb.setBackground(g);
            mb.setTextColor(on ? 0xFFFFFFFF : 0xFF374151);
            mb.setTypeface(on ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        }
    }

    private void setStatus(String text, boolean isError) {
        if (status == null) return;
        status.setText(text == null ? "" : text);
        status.setTextColor(isError ? 0xFFDC2626 : 0xFF6B7280);
    }

    private void showBlockedHint() {
        pageBlocked = true;
        if (presetScuec && activeMode == 0) {
            setStatus("教务直连被拒绝（403）：点上方「信息门户」或「WebVPN」换条线路", true);
        } else if (presetScuec) {
            setStatus("当前线路返回 403：换上方另一条线路，或切到校园网 / 学校 WebVPN 再试", true);
        } else {
            setStatus("当前页面被拒绝（403）：试试校园网 / 学校 WebVPN，或回「设置 → 学校与教务」换一个教务入口网址", true);
        }
    }

    private void check403(WebView view) {
        if (view == null) return;
        view.evaluateJavascript(
                "(function(){try{var t=((document.body&&document.body.innerText)||'')+' '+(document.title||'');return /403\\s*forbidden|403 forbidden|403错误|无权访问|禁止访问/i.test(t)?'1':'0';}catch(e){return '0';}})()",
                value -> {
                    if (done || pageBlocked || web == null) return;
                    if (value != null && value.contains("1")) {
                        showBlockedHint();
                    }
                });
    }

    private boolean handleUrl(Uri uri) {
        if (uri == null) return true;
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (scheme == null || host == null) return true;
        if (!(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) return true;
        if (!isAllowedHost(host)) {
            Toast.makeText(this, "已拦截校外域名：" + host, Toast.LENGTH_SHORT).show();
            return true;
        }
        return false;
    }

    private boolean isAllowedHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        for (String root : allowedRoots) {
            if (h.equals(root) || h.endsWith("." + root)) return true;
        }
        return false;
    }

    private static boolean isScuecHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.equals("scuec.edu.cn") || h.endsWith(".scuec.edu.cn")
                || h.equals("scmu.edu.cn") || h.endsWith(".scmu.edu.cn");
    }

    /**
     * 学校主域名（注册域）：jw.xxx.edu.cn → xxx.edu.cn；jwgl.abc.com → abc.com；
     * IP 原样返回；常见的 edu.cn / com.cn 等二级后缀会一起保留。
     */
    static String registrableDomain(String host) {
        if (host == null) return "";
        String h = host.trim().toLowerCase(Locale.ROOT);
        if (h.isEmpty()) return "";
        if (h.matches("^\\d{1,3}(\\.\\d{1,3}){3}$") || h.contains(":")) return h;
        String[] parts = h.split("\\.");
        if (parts.length <= 2) return h;
        String last2 = parts[parts.length - 2] + "." + parts[parts.length - 1];
        boolean twoLevel = last2.equals("edu.cn") || last2.equals("com.cn") || last2.equals("net.cn")
                || last2.equals("org.cn") || last2.equals("gov.cn") || last2.equals("ac.cn")
                || last2.equals("edu.hk") || last2.equals("com.hk") || last2.equals("org.hk")
                || last2.equals("edu.tw") || last2.equals("com.tw") || last2.equals("edu.mo")
                || last2.equals("com.mo") || last2.equals("edu.sg") || last2.equals("com.sg")
                || last2.equals("co.uk") || last2.equals("ac.uk") || last2.equals("edu.au")
                || last2.equals("com.au") || last2.equals("co.jp") || last2.equals("ac.jp")
                || last2.equals("or.jp");
        if (twoLevel && parts.length >= 3) {
            return parts[parts.length - 3] + "." + last2;
        }
        return last2;
    }

    private static String hostOf(String url) {
        if (url == null) return "";
        try {
            String h = Uri.parse(url).getHost();
            return h == null ? "" : h;
        } catch (Exception e) {
            return "";
        }
    }

    private static String safe(String s) {
        return s == null ? "" : s.trim();
    }

    /** 是否还停在统一身份认证 / 登录页（用来阻止在登录页直接点读取）。 */
    private static boolean isAuthUrl(String url) {
        if (url == null) return false;
        String low = url.toLowerCase(Locale.ROOT);
        return low.contains("authserver") || low.contains("/cas/") || low.contains("cas/login")
                || low.contains("caslogin") || low.contains("cas_index") || low.contains("cas_login")
                || low.contains("/login") || low.contains("login.") || low.contains("login?")
                || low.contains("signin") || low.contains("/sso") || low.contains("oauth");
    }

    private static boolean isAuthTitle(String lowTitle) {
        if (lowTitle == null) return false;
        return lowTitle.contains("统一身份认证") || lowTitle.contains("统一认证")
                || lowTitle.contains("cas登录") || lowTitle.contains("cas login");
    }

    // ---------- 读取本页课表 ----------

    private void onReadClicked() {
        if (done || web == null) return;
        if (reading) return;
        String url = web.getUrl();
        if (url == null || url.isEmpty()) {
            Toast.makeText(this, "页面还没加载好", Toast.LENGTH_SHORT).show();
            return;
        }
        if (isAuthUrl(url)) {
            Toast.makeText(this, zfMode ? "请先完成新版统一身份认证登录" : "请先登录学校账号，再打开课表查询页", Toast.LENGTH_SHORT).show();
            return;
        }
        if (zfMode) {
            zfHarvestTries = 0;
            tryFinishZfCookie(true);
            return;
        }
        String js = readAsset("scuec_extract.js");
        if (js == null || js.trim().isEmpty()) {
            Toast.makeText(this, "课表解析脚本缺失，请安装完整版", Toast.LENGTH_SHORT).show();
            return;
        }
        setReading(true);
        web.evaluateJavascript(js, value -> {
            setReading(false);
            if (done) return;
            handleExtractResult(value);
        });
    }

    private void setReading(boolean on) {
        reading = on;
        if (readBtn != null) {
            readBtn.setText(on ? "读取中…" : (zfMode ? "登录完成，去同步" : "读取本页课表"));
            readBtn.setAlpha(on ? 0.55f : 1f);
            readBtn.setEnabled(!on);
        }
    }

    private void scheduleZfFinish(long delayMs) {
        if (done || zfFinishing) return;
        zfFinishing = true;
        ui.postDelayed(() -> {
            zfFinishing = false;
            if (!done) tryFinishZfCookie(false);
        }, delayMs);
    }

    /** 柳职大：WebView 登录进入正方教务后，取出教务域 Cookie 交给原生层复用正方数据接口。 */
    private void tryFinishZfCookie(boolean manual) {
        if (done || web == null) return;
        String url = web.getUrl();
        if (url == null || url.isEmpty() || isAuthUrl(url)) {
            if (manual) Toast.makeText(this, "请先完成新版统一身份认证登录", Toast.LENGTH_SHORT).show();
            return;
        }
        String root = deriveZfRoot(url, zfApiRoot);
        List<String> urls = new ArrayList<>();
        Bridge.addCookieUrls(urls, url);
        Bridge.addCookieUrls(urls, root);
        Bridge.addCookieUrls(urls, zfApiRoot);
        Map<String, String> jar = new LinkedHashMap<>();
        try {
            CookieManager cm = CookieManager.getInstance();
            for (String u : urls) {
                try { Bridge.mergeCookieHeader(jar, cm.getCookie(u)); } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
        String cookies = Bridge.joinCookies(jar);
        if (cookies.isEmpty()) {
            zfHarvestTries++;
            if (!manual && zfHarvestTries <= 3) {
                scheduleZfFinish(450);
                return;
            }
            setStatus("还没拿到教务登录状态：请确认已登录并进入教务首页，再点右侧按钮", true);
            if (manual) Toast.makeText(this, "还没拿到登录状态，请等页面加载完再点一次", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("type", "zf_cookie");
            out.put("apiRoot", root);
            out.put("cookies", cookies);
            out.put("url", url);
            setStatus("已拿到教务登录状态，正在同步课表、成绩、考试…", false);
            finishWithResult(out);
        } catch (Exception e) {
            setStatus("同步信息生成失败：" + e.getMessage(), true);
        }
    }

    private static boolean isZfHomeUrl(String url) {
        if (url == null) return false;
        String low = url.toLowerCase(Locale.ROOT);
        return low.contains("/xtgl/") || low.contains("index_initmenu");
    }

    private static String deriveZfRoot(String landingUrl, String fallbackRoot) {
        String u = landingUrl == null ? "" : landingUrl.trim();
        int idx = u.toLowerCase(Locale.ROOT).indexOf("/xtgl/");
        if (idx > 0) return cleanRoot(u.substring(0, idx));
        String fb = fallbackRoot == null ? "" : fallbackRoot.trim();
        if (!fb.isEmpty()) return cleanRoot(fb);
        int p = u.indexOf("://");
        int slash = p > 0 ? u.indexOf('/', p + 3) : -1;
        return slash > 0 ? cleanRoot(u.substring(0, slash)) : cleanRoot(u);
    }

    private static String cleanRoot(String s) {
        String r = s == null ? "" : s.trim();
        int js = r.toLowerCase(Locale.ROOT).indexOf(";jsessionid");
        if (js > 0) r = r.substring(0, js);
        while (r.endsWith("/")) r = r.substring(0, r.length() - 1);
        return r;
    }

    private void handleExtractResult(String value) {
        JSONObject r = null;
        try {
            Object parsed = new JSONTokener(value == null ? "null" : value).nextValue();
            String json = null;
            if (parsed instanceof String) {
                json = (String) parsed;
            } else if (parsed instanceof JSONObject) {
                r = (JSONObject) parsed;
            }
            if (json != null && !json.trim().isEmpty()) r = new JSONObject(json);
        } catch (Exception e) {
            r = null;
        }
        if (r == null) {
            r = new JSONObject();
            try {
                r.put("ok", false);
                r.put("err", "页面脚本没有返回结果（可能网页正在跳转），请等页面加载完再试");
            } catch (Exception ignored) {
            }
        }
        JSONArray courses = r.optJSONArray("courses");
        if (r.optBoolean("ok") && courses != null && courses.length() > 0) {
            finishWithResult(r);
            return;
        }
        showNotFoundDialog(r);
    }

    private void showNotFoundDialog(JSONObject r) {
        JSONObject diag = r.optJSONObject("diag");
        String pageTitle = diag == null ? "" : diag.optString("title", "");
        String url = diag == null ? "" : diag.optString("url", "");
        int tables = diag == null ? 0 : diag.optInt("tables", 0);
        String msg = "没在当前页认出课表。\n\n"
                + "当前页面：" + (pageTitle.isEmpty() ? "（无标题）" : pageTitle) + "\n"
                + (url.isEmpty() ? "" : url + "\n")
                + "发现表格：" + tables + " 个\n\n"
                + "请先在网页里打开「课表查询 / 我的课表」，等课表显示出来再点「读取本页课表」。\n\n"
                + "如果课表页当前是空白周，先在网页里切到有课的那一周（如第1-16周）再读。\n\n"
                + "如果已经打开课表页还是读不出，点「复制页面内容」把当前页文字发给开发者，我按学校页面补适配。";
        AlertDialog dlg = new AlertDialog.Builder(this)
                .setTitle("没识别到课表")
                .setMessage(msg)
                .setNegativeButton("知道了", null)
                .setPositiveButton("复制页面内容", (d, which) -> copyDiag(diag))
                .create();
        dlg.show();
        TextView btn = null;
        try {
            btn = dlg.getButton(AlertDialog.BUTTON_POSITIVE);
        } catch (Throwable ignored) {
        }
        if (btn != null) {
            btn.setTextColor(0xFF2563EB);
        }
    }

    private void copyDiag(JSONObject diag) {
        try {
            StringBuilder sb = new StringBuilder();
            sb.append("【教务网页诊断】");
            if (!school.isEmpty()) sb.append(" ").append(school);
            sb.append("\n");
            if (diag != null) {
                sb.append("URL: ").append(diag.optString("url", "")).append("\n");
                sb.append("标题: ").append(diag.optString("title", "")).append("\n");
                sb.append("表格: ").append(diag.optInt("tables", 0))
                        .append("，课表: ").append(diag.optInt("gridTables", 0))
                        .append("，列表: ").append(diag.optInt("listTables", 0))
                        .append("，iframe: ").append(diag.optInt("frames", 1)).append("\n\n");
                sb.append(diag.optString("text", ""));
            }
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("教务页面内容", sb.toString()));
            Toast.makeText(this, "已复制页面内容，发给开发者即可", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "复制失败：" + e.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    private void finishWithResult(JSONObject result) {
        if (done) return;
        done = true;
        ui.removeCallbacksAndMessages(null);
        flushCookies();
        Intent data = new Intent();
        data.putExtra("result", result.toString());
        setResult(RESULT_OK, data);
        finish();
    }

    private void cancelAndFinish() {
        if (done) return;
        done = true;
        ui.removeCallbacksAndMessages(null);
        flushCookies();
        setResult(RESULT_CANCELED);
        finish();
    }

    private void flushCookies() {
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {
        }
    }

    private String readAsset(String name) {
        try (InputStream is = getAssets().open(name);
             ByteArrayOutputStream bo = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
            return new String(bo.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            cancelAndFinish();
        }
    }

    @Override
    protected void onPause() {
        flushCookies();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        done = true;
        ui.removeCallbacksAndMessages(null);
        if (web != null) {
            web.stopLoading();
            web.setWebViewClient(new WebViewClient());
            web.setWebChromeClient(new WebChromeClient());
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private int dp(int v) {
        return Math.round(v * density);
    }
}