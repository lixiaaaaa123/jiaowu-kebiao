package com.gxxd.kebiao;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/**
 * WebView 容器：前端全部在 assets 内，原生只负责桥接、登录抓取与提醒。
 */
public class MainActivity extends Activity {

    private static final int REQ_CX_LOGIN = 301;
    private static final int REQ_WEB_LOGIN = 302;
    private WebView web;
    private FrameLayout root;
    private Bridge bridge;
    private boolean pageReady;
    private boolean pendingOpenToday;
    private int insetTopPx, insetBottomPx;
    private String cxLoginToken;
    private String webLoginMode = "page";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent launchIntent = getIntent();
        pendingOpenToday = launchIntent != null && launchIntent.getBooleanExtra("open_today", false);
        root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // Android 15 起强制全面屏：
        // 1) 内容画到状态栏/导航栏下面，WebView 的 env(safe-area-inset-bottom) 恒为 0 → 把系统栏高度传给网页；
        // 2) 软键盘弹出时窗口不再自动缩（adjustResize 失效）→ 根容器底部垫一个键盘高度，输入框才不会被键盘挡住。
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int ime = 0;
            if (Build.VERSION.SDK_INT >= 30) {
                insetTopPx = insets.getInsets(WindowInsets.Type.statusBars() | WindowInsets.Type.displayCutout()).top;
                ime = insets.getInsets(WindowInsets.Type.ime()).bottom;
                insetBottomPx = ime > 0 ? 0 : insets.getInsets(WindowInsets.Type.navigationBars()).bottom;
            } else {
                insetTopPx = insets.getSystemWindowInsetTop();
                insetBottomPx = insets.getStableInsetBottom();
            }
            v.setPadding(0, 0, 0, ime);
            pushInsets();
            return insets;
        });
        root.requestApplyInsets();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                pushInsets();
                if (pendingOpenToday) {
                    pendingOpenToday = false;
                    openTodayPage();
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        bridge = new Bridge(this, web);
        web.addJavascriptInterface(bridge, "KB");
        web.loadUrl("file:///android_asset/index.html");

        Notifier.ensureChannel(this);
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 100);
        }
    }

    /** 由网页按当前主题调用：设置状态栏底色和图标明暗（Android 15+ 状态栏区域由顶栏背景铺满）。 */
    void applyStatusBar(String colorHex, boolean darkIcons) {
        runOnUiThread(() -> {
            int color;
            try {
                color = Color.parseColor(colorHex == null ? "#10131A" : colorHex);
            } catch (Throwable e) {
                return;
            }
            Window w = getWindow();
            if (Build.VERSION.SDK_INT < 35) {
                try {
                    w.setStatusBarColor(color);
                } catch (Throwable ignored) {
                }
            }
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController c = w.getInsetsController();
                if (c != null) {
                    int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
                    c.setSystemBarsAppearance(darkIcons ? mask : 0, mask);
                }
            } else {
                View d = w.getDecorView();
                int f = d.getSystemUiVisibility();
                if (darkIcons) f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                else f &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                d.setSystemUiVisibility(f);
            }
        });
    }

    /** 由 Bridge.loginChaoxing 在主线程调用：打开学习通官方登录页。 */
    void openChaoxingLogin(String token) {
        cxLoginToken = token == null ? "" : token;
        try {
            startActivityForResult(new Intent(this, ChaoxingLoginActivity.class), REQ_CX_LOGIN);
        } catch (Exception e) {
            String t = cxLoginToken;
            cxLoginToken = null;
            if (bridge != null) bridge.cancelChaoxingLogin(t);
        }
    }

    /** 由 Bridge.loginWeb 在主线程调用：打开网页登录页（普通网页导入 / 柳职大新版认证）。 */
    void openWebLogin(String school, String entry, String mode, String apiRoot) {
        try {
            Intent it = new Intent(this, WebLoginActivity.class);
            it.putExtra("school", school == null ? "" : school);
            it.putExtra("entry", entry == null ? "" : entry);
            it.putExtra("mode", mode == null ? "page" : mode);
            it.putExtra("apiRoot", apiRoot == null ? "" : apiRoot);
            webLoginMode = mode == null ? "page" : mode;
            startActivityForResult(it, REQ_WEB_LOGIN);
        } catch (Exception e) {
            if (bridge != null) bridge.cancelWebImport("打不开网页登录页：" + e.getMessage());
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_CX_LOGIN) {
            String t = cxLoginToken;
            cxLoginToken = null;
            if (bridge == null) return;
            if (resultCode == RESULT_OK) bridge.finishChaoxingLogin(t);
            else bridge.cancelChaoxingLogin(t);
        } else if (requestCode == REQ_WEB_LOGIN) {
            if (bridge == null) return;
            boolean zfMode = "zf_cookie".equals(webLoginMode);
            webLoginMode = "page";
            if (resultCode == RESULT_OK && data != null) {
                if (zfMode) bridge.finishJwWebLogin(data.getStringExtra("result"));
                else bridge.finishWebImport(data.getStringExtra("result"));
            } else if (zfMode) {
                bridge.finishJwWebLogin("{\"ok\":false,\"code\":\"cancel\",\"err\":\"已取消登录，未同步\"}");
            } else {
                bridge.cancelWebImport(null);
            }
        }
    }

    private void pushInsets() {
        if (web == null || !pageReady) return;
        float d = getResources().getDisplayMetrics().density;
        String js = "document.documentElement.style.setProperty('--kb-top','" + (insetTopPx / d) + "px');"
                + "document.documentElement.style.setProperty('--kb-bottom','" + (insetBottomPx / d) + "px');";
        web.evaluateJavascript(js, null);
    }

    private void openTodayPage() {
        if (web != null && pageReady) {
            web.evaluateJavascript("window.KB_openToday && window.KB_openToday();", null);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra("open_today", false)) {
            if (pageReady && web != null) openTodayPage();
            else pendingOpenToday = true;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (bridge != null) bridge.onResumeInstall();
    }

    @Override
    public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript("!!(window.KB_onAndroidBack && window.KB_onAndroidBack())", value -> {
            if ("true".equals(value)) return;
            if (web != null && web.canGoBack()) {
                web.goBack();
            } else {
                defaultBack();
            }
        });
    }

    private void defaultBack() {
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}