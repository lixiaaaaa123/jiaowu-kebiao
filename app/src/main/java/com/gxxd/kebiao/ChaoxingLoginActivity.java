package com.gxxd.kebiao;

import android.app.Activity;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Locale;

/**
 * 学习通官方登录页容器：只加载超星域名，不向网页注入任何 JS 桥，不读取/保存账号密码。
 * 登录成功后把结果交回 MainActivity，由 Bridge 用 WebView 的会话 Cookie 读取「我的课表」。
 */
public class ChaoxingLoginActivity extends Activity {

    private static final String START_URL = "https://kb.chaoxing.com/res/app/curriculum/schedule.html";

    private WebView web;
    private ProgressBar bar;
    private LinearLayout box;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean sawLoginPage = false;
    private boolean done = false;
    private float density;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        density = getResources().getDisplayMetrics().density;

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFFF5F7FA);

        box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(0xFFF5F7FA);
        root.addView(box, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 顶栏：标题 + 提示 + 取消/读取课表
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setBackgroundColor(0xFFFFFFFF);
        top.setPadding(dp(14), dp(10), dp(6), dp(10));

        LinearLayout titleCol = new LinearLayout(this);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        titleCol.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView title = new TextView(this);
        title.setText("登录学习通");
        title.setTextColor(0xFF111827);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f);
        title.setTypeface(Typeface.DEFAULT_BOLD);

        TextView sub = new TextView(this);
        sub.setText("登录后自动读取课表，不用复制链接");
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
        cancel.setOnClickListener(v -> {
            setResult(RESULT_CANCELED);
            finish();
        });
        top.addView(cancel);

        TextView doneBtn = new TextView(this);
        doneBtn.setText("读取课表");
        doneBtn.setTextColor(0xFF2563EB);
        doneBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        doneBtn.setTypeface(Typeface.DEFAULT_BOLD);
        doneBtn.setPadding(dp(10), dp(8), dp(8), dp(8));
        doneBtn.setOnClickListener(v -> {
            String url = web == null ? "" : web.getUrl();
            if (isPassportUrl(url)) {
                Toast.makeText(this, "请先完成学习通登录", Toast.LENGTH_SHORT).show();
                return;
            }
            finishOk();
        });
        top.addView(doneBtn);

        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setIndeterminate(true);
        bar.setVisibility(View.GONE);

        web = new WebView(this);
        LinearLayout.LayoutParams webLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);

        box.addView(top, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        box.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        box.addView(web, webLp);

        setContentView(root);

        // 本页是浅色背景，把状态栏/导航栏图标改成深色，避免白底白字看不见（需在 setContentView 之后调用）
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

        // 全面屏适配：把状态栏/导航栏/输入法高度垫到容器上，顶栏和登录输入框不被遮挡
        root.setOnApplyWindowInsetsListener((v, insets) -> {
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
        root.requestApplyInsets();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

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
                Uri uri = request.getUrl();
                if (uri == null) return true;
                String scheme = uri.getScheme();
                String host = uri.getHost();
                if (scheme == null || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) {
                    return true;
                }
                // 只允许在超星域名内跳转，避免登录页被带到站外
                return host == null || !isChaoxingHost(host);
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (isPassportUrl(url)) sawLoginPage = true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (bar != null) bar.setVisibility(View.GONE);
                if (done) return;
                String host = hostOf(url);
                if (host != null && isChaoxingHost(host) && !isPassportHost(host)) {
                    pollSchedule(0);
                }
            }
        });

        web.loadUrl(START_URL);
    }

    /**
     * 等页面自己的脚本加载完：如果 Schedule.curriculum.uuid 出现，说明已经登录且拿到课表。
     * 刚登录回来若页面脚本还没跑完，或者学校课表页结构变化，等待几次后也会放行，由原生接口进一步校验。
     */
    private void pollSchedule(int attempt) {
        if (done || web == null) return;
        String url = web.getUrl();
        if (isPassportUrl(url)) return;
        web.evaluateJavascript(
                "(function(){try{return (window.Schedule && Schedule.curriculum && Schedule.curriculum.uuid) ? 'ok' : '';}catch(e){return '';}})()",
                value -> {
                    if (done || web == null) return;
                    String current = web.getUrl();
                    if (isPassportUrl(current)) return;
                    if (value != null && value.contains("ok")) {
                        finishOk();
                        return;
                    }
                    if (sawLoginPage && attempt >= 3) {
                        finishOk();
                        return;
                    }
                    if (attempt >= 14) return;
                    long delay = attempt < 3 ? 450 : 800;
                    ui.postDelayed(() -> pollSchedule(attempt + 1), delay);
                });
    }

    private void finishOk() {
        if (done) return;
        done = true;
        ui.removeCallbacksAndMessages(null);
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {
        }
        setResult(RESULT_OK);
        finish();
    }

    @Override
    public void onBackPressed() {
        setResult(RESULT_CANCELED);
        finish();
    }

    @Override
    protected void onDestroy() {
        done = true;
        ui.removeCallbacksAndMessages(null);
        if (web != null) {
            web.stopLoading();
            web.setWebViewClient(new WebViewClient());
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private static String hostOf(String url) {
        if (url == null) return null;
        try {
            return Uri.parse(url).getHost();
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean isChaoxingHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.equals("chaoxing.com") || h.endsWith(".chaoxing.com");
    }

    private static boolean isPassportHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.startsWith("passport") || h.startsWith("sso") || h.startsWith("login") || h.startsWith("auth");
    }

    private static boolean isPassportUrl(String url) {
        if (url == null) return false;
        String host = hostOf(url);
        if (isPassportHost(host)) return true;
        String lower = url.toLowerCase(Locale.ROOT);
        return lower.contains("/mlogin") || lower.contains("/login");
    }

    private int dp(int v) {
        return Math.round(v * density);
    }
}