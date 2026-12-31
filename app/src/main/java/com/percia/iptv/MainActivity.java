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
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame() && !fallbackLoaded) {
                    fallbackLoaded = true;
                    view.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
                    view.loadUrl(LOCAL_FALLBACK_URL);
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

    private void loadRemoteApp() {
        fallbackLoaded = false;
        web.clearCache(true);
        String bustUrl = REMOTE_BASE_URL + "?v=" + System.currentTimeMillis();
        web.loadUrl(bustUrl);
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
        String js =
            "(function(){" +
            "  var vk = document.getElementById('perciaVirtualKeyboard');" +
            "  if (vk && vk.classList.contains('open')) { vk.classList.remove('open'); return 'true'; }" +
            "  var player = document.getElementById('moviePlayerScreen');" +
            "  if (player && player.classList.contains('active')) {" +
            "    if (typeof window.closeMoviePlayer === 'function') { window.closeMoviePlayer(); return 'true'; }" +
            "  }" +
            "  var detail = document.getElementById('movieDetail');" +
            "  if (detail && detail.classList.contains('active')) {" +
            "    detail.classList.remove('active'); detail.style.display = 'none'; return 'true';" +
            "  }" +
            "  if (typeof window.handleAndroidBack === 'function') {" +
            "    return String(!!window.handleAndroidBack());" +
            "  }" +
            "  return 'false';" +
            "})();";

        web.evaluateJavascript(js, value -> runOnUiThread(() -> {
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
        if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && web != null) {
                web.evaluateJavascript(
                    "(function(){var a=document.activeElement;if(a&&(a.tagName==='BUTTON'||a.getAttribute('role')==='button'||a.tabIndex>=0)){a.click();return true;}return false;})()",
                    null
                );
            }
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
