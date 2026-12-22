package app.rikai.remote;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.net.nsd.*;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import java.io.*;
import java.util.Map;
import org.json.JSONObject;

public final class Main extends Activity {

  private static final String ORIGIN = "https://rikai.localhost";
  private WebView web;
  private Vault vault;
  private Link link;
  private PermissionRequest camera;
  private boolean foreground;
  private NsdManager.DiscoveryListener discovery;
  private NsdManager nsd;
  private static final Map<String, String> mime = new java.util.HashMap<>();

  static {
    mime.put("js", "text/javascript");
    mime.put("html", "text/html");
    mime.put("svg", "image/svg+xml");
    mime.put("png", "image/png");
    mime.put("css", "text/css");
    mime.put("ttf", "font/ttf");
  }

  public void onCreate(Bundle b) {
    super.onCreate(b);
    vault = new Vault(this);
    nsd = (NsdManager) getSystemService(NSD_SERVICE);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    web = new WebView(this);
    web.setBackgroundColor(0xff111113);
    web.setOnApplyWindowInsetsListener((v, i) -> {
      v.setPadding(
        i.getSystemWindowInsetLeft(),
        i.getSystemWindowInsetTop(),
        i.getSystemWindowInsetRight(),
        i.getSystemWindowInsetBottom()
      );
      return i.consumeSystemWindowInsets();
    });
    setContentView(web);
    WebSettings settings = web.getSettings();
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setMediaPlaybackRequiresUserGesture(false);
    web.setWebViewClient(
      new WebViewClient() {
        public boolean shouldOverrideUrlLoading(
          WebView w,
          WebResourceRequest r
        ) {
          return true;
        }

        public WebResourceResponse shouldInterceptRequest(
          WebView w,
          WebResourceRequest r
        ) {
          // Local frame data must reach the image decoder, never the network.
          if (
            "data".equals(r.getUrl().getScheme()) &&
            r.getUrl().toString().startsWith("data:image/jpeg;base64,")
          ) {
            return null;
          }
          String path = r.getUrl().getPath();
          if (
            r
              .getUrl()
              .toString()
              .startsWith(ORIGIN + "/") &&
            path != null &&
            !path.contains("..")
          ) {
            String type = mime.get(path.substring(path.lastIndexOf('.') + 1));
            if (type != null) try {
              return new WebResourceResponse(
                type,
                "UTF-8",
                getAssets().open(path.substring(1))
              );
            } catch (IOException ignored) {}
          }
          return new WebResourceResponse(
            "text/plain",
            "utf-8",
            403,
            "Forbidden",
            null,
            null
          );
        }
      }
    );
    web.setWebChromeClient(
      new WebChromeClient() {
        public void onPermissionRequest(PermissionRequest r) {
          if (
            !(
              "https".equals(r.getOrigin().getScheme()) &&
              "rikai.localhost".equals(r.getOrigin().getHost())
            ) ||
            !java.util.Arrays.asList(r.getResources()).contains(
              PermissionRequest.RESOURCE_VIDEO_CAPTURE
            )
          ) {
            r.deny();
            return;
          }
          if (
            checkSelfPermission("android.permission.CAMERA") ==
            PackageManager.PERMISSION_GRANTED
          ) r.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
          else {
            camera = r;
            requestPermissions(new String[] { "android.permission.CAMERA" }, 1);
          }
        }

        public void onPermissionRequestCanceled(PermissionRequest r) {
          if (camera == r) camera = null;
        }
      }
    );
    web.addJavascriptInterface(new Bridge(), "Rikai");
    web.loadUrl(ORIGIN + "/remote/index.html");
  }

  public void onRequestPermissionsResult(
    int code,
    String[] permissions,
    int[] result
  ) {
    if (camera != null) {
      if (
        result.length > 0 && result[0] == PackageManager.PERMISSION_GRANTED
      ) camera.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
      else camera.deny();
      camera = null;
    }
  }

  private void emit(JSONObject e) {
    web.evaluateJavascript("window.receive?.(" + e + ")", null);
  }

  private JSONObject message(String event) {
    try {
      return new JSONObject().put("event", event);
    } catch (Exception impossible) {
      throw new AssertionError();
    }
  }

  void event(Link source, JSONObject e) {
    runOnUiThread(() -> {
      if (link == source) emit(e);
    });
  }

  void ended(Link source) {
    runOnUiThread(() -> {
      if (link == source) {
        link = null;
        immersive(false);
        emit(message("closed"));
      }
    });
  }

  synchronized void persist(Link source, JSONObject data) throws Exception {
    if (source == link) vault.save(data);
  }

  private void immersive(boolean enabled) {
    if (android.os.Build.VERSION.SDK_INT >= 30) {
      WindowInsetsController controller = getWindow().getInsetsController();
      if (controller == null) return;
      if (enabled) {
        controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsets.Type.systemBars());
      } else {
        controller.show(WindowInsets.Type.systemBars());
      }
    } else {
      getWindow().getDecorView().setSystemUiVisibility(enabled
          ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
              | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
          : View.SYSTEM_UI_FLAG_VISIBLE);
    }
  }

  private synchronized void close() {
    immersive(false);
    if (link != null) {
      Link old = link;
      link = null;
      new Thread(old::stop).start();
    }
    web.setKeepScreenOn(false);
  }

  protected void onPause() {
    foreground = false;
    close();
    emit(message("background"));
    stopDiscovery();
    super.onPause();
  }

  protected void onResume() {
    super.onResume();
    foreground = true;
    emit(message("resume"));
  }

  protected void onDestroy() {
    close();
    web.destroy();
    super.onDestroy();
  }

  private void stopDiscovery() {
    if (discovery != null) {
      try {
        nsd.stopServiceDiscovery(discovery);
      } catch (Exception ignored) {}
      discovery = null;
    }
  }

  private void discover() {
    if (discovery != null) return;
    discovery = new NsdManager.DiscoveryListener() {
      public void onDiscoveryStarted(String t) {}

      public void onDiscoveryStopped(String t) {}

      public void onStartDiscoveryFailed(String t, int c) {
        discovery = null;
      }

      public void onStopDiscoveryFailed(String t, int c) {}

      public void onServiceLost(NsdServiceInfo s) {}

      public void onServiceFound(NsdServiceInfo s) {
        nsd.resolveService(
          s,
          new NsdManager.ResolveListener() {
            public void onResolveFailed(NsdServiceInfo i, int code) {}

            public void onServiceResolved(NsdServiceInfo i) {
              runOnUiThread(() -> {
                try {
                  if (
                    foreground &&
                    i.getPort() == 43827 &&
                    i.getHost() instanceof java.net.Inet4Address
                  ) emit(
                    message("found")
                      .put("host", i.getHost().getHostAddress())
                      .put("name", i.getServiceName())
                  );
                } catch (Exception ignored) {}
              });
            }
          }
        );
      }
    };
    nsd.discoverServices("_rikai._tcp.", NsdManager.PROTOCOL_DNS_SD, discovery);
  }

  public final class Bridge {

    @JavascriptInterface
    public void post(String s) {
      if (s.length() > 16000) return;
      runOnUiThread(() -> {
        if (!foreground) return;
        try {
          JSONObject m = new JSONObject(s);
          switch (m.getString("action")) {
            case "discover":
              discover();
              break;
            case "load":
              JSONObject saved = vault.load();
              if (saved == null) emit(message("empty"));
              else emit(
                message("saved")
                  .put("host", saved.getString("host"))
                  .put("prefix", saved.getString("pin").substring(0, 12))
              );
              break;
            case "forget":
              close();
              vault.forget();
              emit(message("empty"));
              break;
            case "connect":
              close();
              stopDiscovery();
              JSONObject peer = m.has("secret") ? m : vault.load();
              if (peer == null) {
                emit(message("empty"));
                break;
              }
              peer.put("host", m.getString("host"));
              link = new Link(Main.this, peer);
              new Thread(link, "rikai-tls").start();
              break;
            case "send":
              if (link != null) link.send(m.getJSONObject("packet").toString());
              break;
            case "stop":
              close();
              break;
            case "immersive":
              immersive(m.getBoolean("on") && link != null);
              break;
            case "awake":
              web.setKeepScreenOn(m.getBoolean("on"));
              break;
            case "haptic":
              web.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
              break;
          }
        } catch (Exception e) {
          close();
          emit(message("closed"));
        }
      });
    }
  }
}
