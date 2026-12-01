package com.ssq.generator;

import android.annotation.SuppressLint;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.WebViewAssetLoader;

/**
 * 双色球选号器 —— WebView 壳
 *
 * 用 WebViewAssetLoader 把 assets/www 通过 https://appassets.androidplatform.net/ 提供,
 * 这样 localStorage / Service Worker / fetch 的行为与网页版完全一致
 * (file:// 下 localStorage 不可靠、Service Worker 也不注册)。
 */
public class MainActivity extends AppCompatActivity {

    private static final String DOMAIN = "appassets.androidplatform.net";
    private WebView webView;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .setDomain(DOMAIN)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(true);
        // 让页面里的远程 JSON 也能取到
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view,
                                                             WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // 外部链接交给系统浏览器,应用内的留在 WebView
                String url = request.getUrl().toString();
                if (url.startsWith("https://" + DOMAIN)) return false;
                try {
                    android.content.Intent i = new android.content.Intent(
                            android.content.Intent.ACTION_VIEW,
                            android.net.Uri.parse(url));
                    startActivity(i);
                } catch (Exception ignored) { }
                return true;
            }
        });

        // 原生桥:让页面可以绕开浏览器的 CORS 限制直接抓 500.com 的历史页
        // (原生代码不受同源策略限制),页面拿到 HTML 后自己解析成开奖数据。
        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        // WebChromeClient:WebView 默认**不处理** JS 的 alert/confirm/prompt,
        // 结果 confirm() 永远返回 false(点「清除留痕」会没反应)。
        // 这里补上默认实现,让它们至少能正常返回;App 内部已改用自绘弹窗,不依赖原生对话框。
        webView.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override
            public boolean onJsAlert(android.webkit.WebView view, String url,
                                    String message, android.webkit.JsResult result) {
                result.cancel();
                return true;
            }

            @Override
            public boolean onJsConfirm(android.webkit.WebView view, String url,
                                       String message,
                                       android.webkit.JsResult result) {
                result.cancel();
                return true;
            }

            @Override
            public boolean onJsPrompt(android.webkit.WebView view, String url,
                                      String message, String defaultValue,
                                      android.webkit.JsPromptResult result) {
                result.cancel();
                return true;
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl("https://" + DOMAIN + "/assets/www/index.html");
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack();
                else finish();
            }
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
        }
        super.onDestroy();
    }

    /**
     * 原生桥:抓取外部页面并把文本回传给页面。
     *
     * 为什么要它:浏览器 / WebView 里 fetch 受同源策略(CORS)限制,不能直接抓
     * 500.com;原生代码不受这个限制。页面拿到 HTML 后自己解析成开奖数据。
     *
     * 500.com 的历史页是 GBK 编码,这里按 GBK 解码再交给页面。
     */
    public class AndroidBridge {

        @android.webkit.JavascriptInterface
        public void fetchText(final String url, final String callbackId) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    String body;
                    try {
                        java.net.URL u = new java.net.URL(url);
                        java.net.HttpURLConnection c =
                                (java.net.HttpURLConnection) u.openConnection();
                        c.setConnectTimeout(20000);
                        c.setReadTimeout(60000);
                        c.setRequestProperty("User-Agent",
                                "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36");
                        c.setRequestProperty("Accept", "text/html,*/*");
                        java.io.InputStream in = c.getInputStream();
                        // 某些服务端会返回 gzip,HttpURLConnection 不一定自动解压 —— 手动处理
                        String enc = c.getContentEncoding();
                        if (enc != null && enc.toLowerCase().contains("gzip")) {
                            in = new java.util.zip.GZIPInputStream(in);
                        }
                        byte[] buf = readAll(in);
                        in.close();
                        c.disconnect();
                        body = new String(buf, "GBK");
                    } catch (Exception e) {
                        body = "{\"__error__\":\"" + e.getClass().getSimpleName()
                                + ": " + String.valueOf(e.getMessage()).replace('"', '\'')
                                + "\"}";
                    }
                    final String payload = body;
                    webView.post(new Runnable() {
                        @Override
                        public void run() {
                            String js = "window.__nativeFetchDone && window.__nativeFetchDone("
                                    + jsonString(callbackId) + ","
                                    + jsonString(payload) + ")";
                            webView.evaluateJavascript(js, null);
                        }
                    });
                }
            }).start();
        }

        @android.webkit.JavascriptInterface
        public String platform() {
            return "android";
        }

        private static byte[] readAll(java.io.InputStream in) throws Exception {
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toByteArray();
        }

        private static String jsonString(String s) {
            StringBuilder sb = new StringBuilder("\"");
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                switch (c) {
                    case '"':  sb.append("\\\""); break;
                    case '\\': sb.append("\\\\"); break;
                    case '\n': sb.append("\\n");  break;
                    case '\r': sb.append("\\r");  break;
                    case '\t': sb.append("\\t");  break;
                    default:
                        if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                        else sb.append(c);
                }
            }
            return sb.append("\"").toString();
        }
    }
}
