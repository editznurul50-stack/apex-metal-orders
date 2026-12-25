package com.apexmetal.orders;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** Shows the live order system, saves its Excel and PDF files on the phone and picks files for import. */
public class Main extends Activity {
  static final String HOST = "editznurul50-stack.github.io", PATH = "/apex-metal-orders/", HOME = "https://" + HOST + PATH;
  static final String NO_NET = "No internet connection", TURN_ON = "Turn on Wi-Fi or mobile data, then try again. Your saved data is safe.";
  static final int PICK = 1, ALLOW = 2;
  static final String BACK = "window.apexBack?apexBack():false";

  FrameLayout root;
  WebView web;
  View offline;
  TextView note, hint;
  boolean failed;
  long begun;
  ValueCallback<Uri[]> picking;
  String[] waiting;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    root = new FrameLayout(this);
    setContentView(root);
    offline = offlinePage();
    start();
  }

  void start() {
    root.removeAllViews();
    web = new WebView(this);
    web.setBackgroundColor(getColor(R.color.dark));
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    s.setSupportZoom(true);
    s.setBuiltInZoomControls(true);
    s.setDisplayZoomControls(false);
    s.setTextZoom(100);
    WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
    web.addJavascriptInterface(new Files(), "ApexPhone");
    web.setWebViewClient(new Page());
    web.setWebChromeClient(new Chrome());
    root.addView(web, new FrameLayout.LayoutParams(-1, -1));
    root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
    offline.setVisibility(View.GONE);
    begun = SystemClock.elapsedRealtime();
    failed = false;
    web.loadUrl(HOME);
  }

  static boolean ours(Uri u) {
    return "https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith(PATH);
  }

  class Page extends WebViewClient {
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
      if (ours(r.getUrl())) return false;
      String scheme = r.getUrl().getScheme();
      if (r.hasGesture() && ("https".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme))) open(new Intent(Intent.ACTION_VIEW, r.getUrl()));
      return true;
    }
    @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) fail(); }
    @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) { if (r.isForMainFrame()) fail(); }
    @Override public void onPageFinished(WebView v, String url) { if (!failed) offline.setVisibility(View.GONE); }
    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
      /* the phone stopped the page, mostly for lack of memory: open it again, but not over and over */
      boolean atOnce = SystemClock.elapsedRealtime() - begun < 30000;
      if (picking != null) { picking.onReceiveValue(null); picking = null; }
      root.removeView(v);
      v.destroy();
      start();
      if (atOnce) { web.stopLoading(); web.loadUrl("about:blank"); note.setText("The page could not be opened"); hint.setText("Close other apps and update Android System WebView in Play Store, then try again. Your saved data is safe."); fail(); }
      return true;
    }
  }

  void fail() { failed = true; offline.setVisibility(View.VISIBLE); }

  class Chrome extends WebChromeClient {
    @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
      if (picking != null) picking.onReceiveValue(null);
      picking = done;
      /* file apps often give .xlsx a wrong type, so every file is offered and the page checks it */
      Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
          .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
      try {
        startActivityForResult(i, PICK);
      } catch (ActivityNotFoundException e) {
        picking = null;
        say("No app on this phone can choose a file.");
        return false;
      }
      return true;
    }
  }

  @Override protected void onActivityResult(int code, int result, Intent data) {
    if (code != PICK || picking == null) return;
    Uri[] files = null;
    if (result == RESULT_OK && data != null) {
      ClipData c = data.getClipData();
      if (c != null) {
        files = new Uri[c.getItemCount()];
        for (int i = 0; i < files.length; i++) files[i] = c.getItemAt(i).getUri();
      } else if (data.getData() != null) files = new Uri[] {data.getData()};
    }
    picking.onReceiveValue(files);
    picking = null;
  }

  /** The page hands its Excel, PDF and backup files to this. Only our own page can be open here. */
  class Files {
    @JavascriptInterface public void save(String name, String type, String base64) {
      runOnUiThread(() -> {
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
          waiting = new String[] {name, type, base64};
          requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, ALLOW);
        } else store(name, type, base64);
      });
    }
  }

  @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
    if (code != ALLOW || waiting == null) return;
    String[] w = waiting;
    waiting = null;
    if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) store(w[0], w[1], w[2]);
    else say("The file was not saved. Allow storage for APEX Metal in the phone's settings.");
  }

  void store(String asked, String type, String base64) {
    String name = asked.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
    new Thread(() -> {
      try {
        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        if (Build.VERSION.SDK_INT >= 29) {
          ContentResolver cr = getContentResolver();
          ContentValues v = new ContentValues();
          v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
          v.put(MediaStore.MediaColumns.MIME_TYPE, type);
          v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/APEX Metal");
          v.put(MediaStore.MediaColumns.IS_PENDING, 1);
          Uri u = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
          if (u == null) throw new IOException("no place to save");
          try (OutputStream o = cr.openOutputStream(u)) {
            o.write(data);
          } catch (Exception e) {
            cr.delete(u, null, null);
            throw e;
          }
          v.clear();
          v.put(MediaStore.MediaColumns.IS_PENDING, 0);
          cr.update(u, v, null, null);
          runOnUiThread(() -> saved(name, type, u));
        } else {
          File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "APEX Metal");
          dir.mkdirs();
          int dot = name.lastIndexOf('.');
          File f = new File(dir, name);
          for (int n = 1; f.exists(); n++) f = new File(dir, dot < 0 ? name + " (" + n + ")" : name.substring(0, dot) + " (" + n + ")" + name.substring(dot));
          try (OutputStream o = new FileOutputStream(f)) { o.write(data); }
          MediaScannerConnection.scanFile(this, new String[] {f.getPath()}, new String[] {type}, (path, u) -> runOnUiThread(() -> saved(name, type, u)));
        }
      } catch (Exception e) {
        runOnUiThread(() -> say("The file could not be saved. Check the free space on the phone."));
      }
    }).start();
  }

  void saved(String name, String type, Uri u) {
    if (isFinishing()) return;
    AlertDialog.Builder b = new AlertDialog.Builder(this).setTitle("File saved").setMessage(name + "\n\nFolder: Downloads / APEX Metal").setNegativeButton("CLOSE", null);
    if (u != null) {
      b.setPositiveButton("OPEN", (d, w) -> open(new Intent(Intent.ACTION_VIEW).setDataAndType(u, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)));
      b.setNeutralButton("SHARE", (d, w) -> {
        Intent i = new Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        i.setClipData(ClipData.newRawUri(name, u));
        open(Intent.createChooser(i, "Share " + name));
      });
    }
    b.show();
  }

  void open(Intent i) {
    try { startActivity(i); } catch (ActivityNotFoundException e) { say("No app on this phone can open this. Install one from Play Store."); }
  }

  void say(String text) { if (!isFinishing()) new AlertDialog.Builder(this).setMessage(text).setPositiveButton("OK", null).show(); }

  /* BACK closes an open window or list, then goes to Orders, then puts the app away without losing what was typed. */
  @Override public void onBackPressed() {
    if (offline.getVisibility() == View.VISIBLE) { moveTaskToBack(true); return; }
    web.evaluateJavascript(BACK, r -> { if (!"true".equals(r)) moveTaskToBack(true); });
  }

  @Override protected void onPause() { super.onPause(); web.onPause(); }
  @Override protected void onResume() { super.onResume(); web.onResume(); }
  @Override protected void onDestroy() { root.removeAllViews(); web.destroy(); super.onDestroy(); }

  View offlinePage() {
    int dp = Math.round(getResources().getDisplayMetrics().density);
    LinearLayout l = new LinearLayout(this);
    l.setOrientation(LinearLayout.VERTICAL);
    l.setGravity(Gravity.CENTER);
    l.setPadding(32 * dp, 0, 32 * dp, 0);
    l.setBackgroundColor(getColor(R.color.dark));
    l.setClickable(true);
    TextView t = note = new TextView(this);
    t.setText(NO_NET);
    t.setTextSize(22);
    t.setTextColor(Color.WHITE);
    t.setGravity(Gravity.CENTER);
    TextView m = hint = new TextView(this);
    m.setText(TURN_ON);
    m.setTextSize(16);
    m.setTextColor(0xFFCCE8E5);
    m.setGravity(Gravity.CENTER);
    m.setPadding(0, 12 * dp, 0, 24 * dp);
    Button b = new Button(this);
    b.setText("TRY AGAIN");
    b.setOnClickListener(v -> { failed = false; note.setText(NO_NET); hint.setText(TURN_ON); begun = SystemClock.elapsedRealtime(); web.loadUrl(HOME); });
    l.addView(t);
    l.addView(m);
    l.addView(b, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, 52 * dp));
    return l;
  }
}
