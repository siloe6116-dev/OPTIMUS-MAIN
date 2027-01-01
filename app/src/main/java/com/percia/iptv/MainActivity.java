package com.percia.iptv;

import android.app.*;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;

public class MainActivity extends Activity {
    private WebView web;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;
    private boolean fallbackLoaded = false;
    private boolean handlingBack = false;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable resetBackFlag = () -> handlingBack = false;

    private static final String REMOTE_BASE_URL =
            "https://siloe6116-dev.github.io/OPTIMUS-MAIN/app/src/main/assets/index.html";
    private static final String LOCAL_FALLBACK_URL =
            "file:///android_asset/index.html";

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY |
            View.SYSTEM_UI_FLAG_FULLSCREEN |
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    public void onCreate(Bundle b) {
        super.onCreate(b);
        immersive();
        web = new WebView(this);
        web.setBackgroundColor(0xFF101010);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);

        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.requestFocus();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customCallback = callback;
                ((FrameLayout) findViewById(android.R.id.content)).addView(
                    view,
                    new FrameLayout.LayoutParams(-1, -1)
                );
                web.setVisibility(View.GONE);
                immersive();
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                ((FrameLayout) findViewById(android.R.id.content)).removeView(customView);
                customView = null;
                web.setVisibility(View.VISIBLE);
                if (customCallback != null) customCallback.onCustomViewHidden();
                immersive();
            }
        });

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = (request != null && request.getUrl() != null)
                        ? request.getUrl().toString()
                        : "";
                if (url.startsWith("intent://")) {
                    // Evita recargas o bucles a VLC desde Chromecast
                    return true;
                }
                return false;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame() && !fallbackLoaded) {
                    loadLocalFallback(view);
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request != null && request.isForMainFrame() && !fallbackLoaded) {
                    int status = errorResponse != null ? errorResponse.getStatusCode() : 0;
                    if (status == 404 || status >= 500) {
                        loadLocalFallback(view);
                    }
                }
            }
        });

        setContentView(web);
        web.setInitialScale(0);
        web.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT));

        loadRemoteApp();
    }

    private void loadLocalFallback(WebView view) {
        if (fallbackLoaded) return;
        fallbackLoaded = true;
        view.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
        view.loadUrl(LOCAL_FALLBACK_URL);
    }

    private void loadRemoteApp() {
        fallbackLoaded = false;
        web.clearCache(true);
        String bustUrl = REMOTE_BASE_URL + "?v=" + System.currentTimeMillis();
        web.loadUrl(bustUrl);
    }

    @Override
    protected void onResume() {
        super.onResume();
        handlingBack = false;
        mainHandler.removeCallbacks(resetBackFlag);
        immersive();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    private boolean handleBackInternal() {
        if (customView != null) {
            ((FrameLayout) findViewById(android.R.id.content)).removeView(customView);
            customView = null;
            web.setVisibility(View.VISIBLE);
            if (customCallback != null) customCallback.onCustomViewHidden();
            immersive();
            return true;
        }
        if (web == null || handlingBack) return false;

        handlingBack = true;
        mainHandler.removeCallbacks(resetBackFlag);
        mainHandler.postDelayed(resetBackFlag, 1500);

        String js =
            "(function(){" +
            "  if (typeof window.handleAndroidBack === 'function') {" +
            "    return String(!!window.handleAndroidBack());" +
            "  }" +
            "  var vk = document.getElementById('perciaVirtualKeyboard');" +
            "  if (vk && vk.classList.contains('open')) { vk.classList.remove('open'); return 'true'; }" +
            "  var mp = document.getElementById('moviePlayerScreen');" +
            "  if (mp && mp.classList.contains('active')) {" +
            "    if (typeof window.closeMoviePlayerScreen === 'function') { window.closeMoviePlayerScreen(); return 'true'; }" +
            "    if (typeof window.closeMoviePlayer === 'function') { window.closeMoviePlayer(); return 'true'; }" +
            "  }" +
            "  var lp = document.getElementById('livePlayerScreen');" +
            "  if (lp && lp.classList.contains('active')) {" +
            "    var lb = document.getElementById('backLivePlayer') || document.getElementById('closeLivePlayer');" +
            "    if (lb) { lb.click(); return 'true'; }" +
            "  }" +
            "  var sp = document.getElementById('seriesPlayer');" +
            "  if (sp && sp.classList.contains('active')) {" +
            "    var sb = document.getElementById('seriesPlayerClose');" +
            "    if (sb) { sb.click(); return 'true'; }" +
            "  }" +
            "  var det = document.getElementById('movieDetail');" +
            "  if (det && getComputedStyle(det).display !== 'none') {" +
            "    det.classList.remove('active'); det.style.display = 'none'; return 'true';" +
            "  }" +
            "  var sd = document.getElementById('seriesDetail');" +
            "  if (sd && getComputedStyle(sd).display !== 'none') {" +
            "    var sdb = document.getElementById('seriesDetailBack');" +
            "    if (sdb) { sdb.click(); return 'true'; }" +
            "  }" +
            "  return 'false';" +
            "})();";

        web.evaluateJavascript(js, value -> runOnUiThread(() -> {
            mainHandler.removeCallbacks(resetBackFlag);
            handlingBack = false;
            boolean handled = value != null && value.contains("true");
            if (!handled) {
                if (web.canGoBack()) web.goBack();
                else MainActivity.super.onBackPressed();
            }
        }));
        return true;
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (code == KeyEvent.KEYCODE_BACK) {
            if (event.getAction() == KeyEvent.ACTION_UP) {
                handleBackInternal();
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        if (!handleBackInternal()) {
            super.onBackPressed();
        }
    }
}
