package com.starweave.virtual;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * StarWeave Virtual For Android.
 *
 * A tiny WebView host: the whole engine (parser, VM, .swp reader, renderer,
 * saves, settings) lives in assets/engine.js + app.js, so the APK stays small
 * while supporting the complete .swv / .swproj / .swp feature set.
 */
public class MainActivity extends Activity {
    private static final String TAG = "StarWeave";
    private static final int REQ_SWP = 1001;
    private static final int REQ_TREE = 1002;
    private static final long MAX_FILE_BYTES = 512L * 1024 * 1024;
    private static final int MAX_FILES = 12000;

    private WebView web;
    private File gamesDir;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        gamesDir = new File(getFilesDir(), "games");
        if (!gamesDir.exists()) gamesDir.mkdirs();
        try {
            installDemo();
        } catch (Exception e) {
            Log.w(TAG, "install demo failed", e);
        }

        web = new WebView(this);
        web.setBackgroundColor(0xFF07060F);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "StarWeaveNative");
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");

        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript(
            "(function(){try{return window.swBack?String(!!swBack()):'false'}catch(e){return 'false'}})()",
            value -> {
                if (value == null || "null".equals(value) || "false".equals(value) || "\"false\"".equals(value)) {
                    finish();
                }
            });
    }

    /* ---------------- WebView JS bridge ---------------- */

    private class Bridge {
        @JavascriptInterface
        public String listGames() {
            JSONArray arr = new JSONArray();
            File[] dirs = gamesDir.listFiles();
            if (dirs == null) return arr.toString();
            for (File dir : dirs) {
                if (!dir.isDirectory() || dir.getName().startsWith(".")) continue;
                try {
                    JSONObject o = new JSONObject();
                    o.put("id", dir.getName());
                    String title = dir.getName();
                    String author = "";
                    File proj = new File(dir, ".swproj");
                    if (proj.isFile()) {
                        try {
                            String txt = stripHeader(readText(proj));
                            JSONObject meta = new JSONObject(txt);
                            if (meta.has("title") && !meta.isNull("title")) title = meta.optString("title", title);
                            else if (meta.has("name")) title = meta.optString("name", title);
                            author = meta.optString("author", "");
                        } catch (Exception ignored) {}
                    }
                    String type = "project";
                    if (!new File(dir, ".swproj").isFile()) {
                        File game = new File(dir, "game");
                        File[] gs = game.listFiles();
                        if (gs != null) {
                            for (File g : gs) {
                                if (g.isFile() && g.getName().toLowerCase().endsWith(".swp")) { type = "swp"; break; }
                            }
                        } else {
                            type = "swp";
                        }
                    }
                    if ("demo".equals(dir.getName())) type = "demo";
                    o.put("title", title);
                    o.put("author", author);
                    o.put("type", type);
                    arr.put(o);
                } catch (Exception e) {
                    Log.w(TAG, "listGames entry failed", e);
                }
            }
            return arr.toString();
        }

        @JavascriptInterface
        public String listFiles(String gameId) {
            JSONArray arr = new JSONArray();
            if (!validId(gameId)) return arr.toString();
            File root = new File(gamesDir, gameId);
            if (!root.isDirectory()) return arr.toString();
            List<String> out = new ArrayList<>();
            try {
                collectFiles(root, "", out);
            } catch (Exception e) {
                Log.w(TAG, "listFiles failed", e);
            }
            Collections.sort(out);
            for (String p : out) arr.put(p);
            return arr.toString();
        }

        @JavascriptInterface
        public String readBase64(String gameId, String relPath) {
            if (!validId(gameId) || relPath == null) return "";
            try {
                File root = new File(gamesDir, gameId);
                File f = new File(root, relPath);
                String rootCanon = root.getCanonicalPath() + File.separator;
                if (!f.getCanonicalPath().startsWith(rootCanon)) return "";
                if (!f.isFile() || f.length() > MAX_FILE_BYTES) return "";
                return Base64.encodeToString(readAll(f), Base64.NO_WRAP);
            } catch (Exception e) {
                Log.w(TAG, "readBase64 failed: " + relPath, e);
                return "";
            }
        }

        @JavascriptInterface
        public void pickSwp() {
            runOnUiThread(() -> {
                try {
                    Intent it = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    it.addCategory(Intent.CATEGORY_OPENABLE);
                    it.setType("*/*");
                    startActivityForResult(it, REQ_SWP);
                } catch (Exception e) {
                    toast("无法打开文件选择器：" + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void pickProject() {
            runOnUiThread(() -> {
                try {
                    Intent it = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                    it.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                    startActivityForResult(it, REQ_TREE);
                } catch (Exception e) {
                    toast("无法打开文件夹选择器：" + e.getMessage());
                }
            });
        }


        private int versionCode(File game) {
            try {
                File f = new File(game, "game/script_version.txt");
                if (f.isFile()) {
                    java.util.regex.Matcher m = java.util.regex.Pattern.compile("\\((\\d+)\\s*,\\s*(\\d+)").matcher(readText(f));
                    if (m.find()) return Integer.parseInt(m.group(1)) * 1000 + Integer.parseInt(m.group(2));
                }
            } catch (Exception ignored) {}
            return -1;
        }

        private String[] rpEngine(int code) {
            if (code >= 8060) return new String[]{"renpy86", "8.6.2", "com.renlauncher.engine86"};
            if (code >= 8040) return new String[]{"renpy850", "8.5.0", "com.renlauncher.engine850"};
            if (code >= 8030) return new String[]{"renpy83", "8.3.7", "com.renlauncher.engine83"};
            if (code >= 8020) return new String[]{"renpy823", "8.2.3", "com.renlauncher.engine823"};
            if (code >= 8000) return new String[]{"renpy813", "8.1.3", "com.renlauncher.engine813"};
            if (code >= 7080) return new String[]{"renpy78", "7.8.7", "com.renlauncher.engine78"};
            if (code >= 7040) return new String[]{"renpy771", "7.7.1", "com.renlauncher.engine771"};
            if (code >= 7020) return new String[]{"renpy735", "7.3.5", "com.renlauncher.engine735"};
            return new String[]{"renpy713", "7.1.3", "com.renlauncher.engine713"};
        }

        private void openUrl(String url) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
            catch (Exception e) { toast("无法打开浏览器：" + url); }
        }

        @JavascriptInterface
        public String listExternalGames() {
            JSONArray arr = new JSONArray();
            ArrayList<String> seen = new ArrayList<>();
            File ext = android.os.Environment.getExternalStorageDirectory();
            File[] roots = new File[]{new File(ext, "Download"), new File(ext, "Games"), new File(ext, "RinLoom"), new File(ext, "StarWeave")};
            for (File root : roots) scanExternal(root, 0, arr, seen);
            return arr.toString();
        }

        private void scanExternal(File dir, int depth, JSONArray arr, ArrayList<String> seen) {
            if (dir == null || !dir.isDirectory() || depth > 3 || arr.length() > 100) return;
            String engine = detectEngine(dir);
            if (engine != null) {
                try {
                    String path = dir.getAbsolutePath();
                    if (!seen.contains(path)) {
                        seen.add(path);
                        JSONObject o = new JSONObject();
                        o.put("path", path);
                        o.put("title", dir.getName());
                        o.put("engine", engine);
                        arr.put(o);
                    }
                } catch (Exception ignored) {}
                return;
            }
            File[] fs = dir.listFiles();
            if (fs == null) return;
            for (File f : fs) {
                if (!f.isDirectory()) continue;
                String n = f.getName();
                if (n.startsWith(".") || n.equals("Android") || n.equals("saves") || n.equals("node_modules")) continue;
                scanExternal(f, depth + 1, arr, seen);
            }
        }

        private String detectEngine(File dir) {
            File game = new File(dir, "game");
            if (game.isDirectory()) {
                File[] gs = game.listFiles();
                if (gs != null) for (File g : gs) {
                    String n = g.getName().toLowerCase();
                    if (g.isFile() && (n.endsWith(".rpa") || n.endsWith(".rpyc") || n.equals("script_version.txt"))) return "renpy";
                }
            }
            File[] fs = dir.listFiles();
            if (fs != null) for (File f : fs) if (f.isFile() && f.getName().toLowerCase().endsWith(".xp3")) return "kirikiri";
            if (new File(dir, "nscript.dat").isFile() || new File(dir, "nscr_sec.dat").isFile() || new File(dir, "arc.nsa").isFile()) return "onscripter";
            if (new File(dir, "data/scenario").isDirectory() || new File(dir, "tyrano").isDirectory()) return "tyrano";
            return null;
        }

        @JavascriptInterface
        public void launchExternal(String path, String engine) {
            final File game = new File(path);
            runOnUiThread(() -> {
                try {
                    if ("renpy".equals(engine)) {
                        int code = versionCode(game);
                        if (code < 0) {
                            final String[][] options = {{"7.1.3","com.renlauncher.engine713"},{"7.3.5","com.renlauncher.engine735"},{"7.7.1","com.renlauncher.engine771"},{"7.8.7","com.renlauncher.engine78"},{"8.1.3","com.renlauncher.engine813"},{"8.2.3","com.renlauncher.engine823"},{"8.3.7","com.renlauncher.engine83"},{"8.5.0","com.renlauncher.engine850"},{"8.6.2","com.renlauncher.engine86"}};
                            String[] labels = new String[options.length];
                            for (int i = 0; i < options.length; i++) labels[i] = "Ren'Py " + options[i][0] + " · " + (isPkgInstalled(options[i][1]) ? "已安装" : "未安装");
                            new AlertDialog.Builder(MainActivity.this).setTitle("选择 RP 引擎版本").setItems(labels, (d, which) -> launchRp(game, options[which][0], options[which][1])).setNegativeButton("取消", null).show();
                        } else {
                            String[] e = rpEngine(code);
                            launchRp(game, e[1], e[2]);
                        }
                        return;
                    }
                    if ("kirikiri".equals(engine)) { toast("KiriKiri：请安装 Kirikiroid2 后打开游戏目录：" + path); openUrl("https://github.com/zeas2/Kirikiroid2"); return; }
                    if ("onscripter".equals(engine)) { toast("ONScripter：请安装 ONScripter 后打开游戏目录：" + path); openUrl("https://github.com/bitmingw/ONScripter"); return; }
                    if ("tyrano".equals(engine)) { toast("TyranoScript：将游戏目录用本地 Web 容器打开：" + path); openUrl("file://" + path + "/index.html"); return; }
                    toast("未识别引擎：" + engine);
                } catch (Exception e) { toast("启动失败：" + e.getMessage()); }
            });
        }

        private void launchRp(File game, String version, String pkg) {
            if (!isPkgInstalled(pkg)) {
                toast("未安装 Ren'Py " + version + " 插件，正在打开浏览器下载…");
                openUrl("https://github.com/AIBIJIAO624/RinLoom/releases/download/v0.1.0-beta/RinLoom-Plugin-RenPy-" + version + ".apk");
                return;
            }
            Intent it = new Intent().setClassName(pkg, "com.renlauncher.engine.GameActivity");
            it.putExtra("folder", game.getAbsolutePath());
            it.putExtra("title", game.getName());
            startActivity(it);
        }

        private boolean isPkgInstalled(String pkg) {
            try { getPackageManager().getPackageInfo(pkg, 0); return true; } catch (Exception e) { return false; }
        }

        @JavascriptInterface
        public void openCloudBuild() {
            runOnUiThread(() -> openUrl("https://github.com/AIBIJIAO624/RinLoom/actions"));
        }

        @JavascriptInterface
        public void openTools() {
            runOnUiThread(() -> openUrl("https://github.com/AIBIJIAO624/StarWeave-Developer-Android-Tools/releases"));
        }

        @JavascriptInterface
        public void toast(String msg) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(MainActivity.this::finish);
        }

        @JavascriptInterface
        public String getVersion() {
            return "0.9.0";
        }
    }

    private void toast(String msg) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
    }

    private void jsCall(String fn, String arg) {
        String js = "window." + fn + " && window." + fn + "(" + JSONObject.quote(arg) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    /* ---------------- picking / importing games ---------------- */

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null) return;
        Uri uri = data.getData();
        if (uri == null) return;
        if (requestCode == REQ_SWP) {
            new Thread(() -> {
                try {
                    String id = importSwp(uri);
                    runOnUiThread(() -> {
                        toast("已导入 .swp 游戏");
                        jsCall("onGamePicked", id);
                    });
                } catch (Exception e) {
                    Log.w(TAG, "importSwp failed", e);
                    runOnUiThread(() -> toast("导入失败：" + e.getMessage()));
                }
            }).start();
        } else if (requestCode == REQ_TREE) {
            new Thread(() -> {
                try {
                    String id = importTree(uri);
                    runOnUiThread(() -> {
                        toast("已导入游戏项目");
                        jsCall("onGamePicked", id);
                    });
                } catch (Exception e) {
                    Log.w(TAG, "importTree failed", e);
                    runOnUiThread(() -> toast("导入失败：" + e.getMessage()));
                }
            }).start();
        }
    }

    private String importSwp(Uri uri) throws Exception {
        String name = queryDisplayName(uri);
        if (name == null || name.trim().isEmpty()) name = "game.swp";
        String base = name.toLowerCase().endsWith(".swp") ? name.substring(0, name.length() - 4) : name;
        String id = "swp_" + sanitize(base);
        File dest = new File(gamesDir, id);
        File gameDir = new File(dest, "game");
        deleteRecursive(dest);
        gameDir.mkdirs();
        File out = new File(gameDir, name);
        try (InputStream in = getContentResolver().openInputStream(uri);
             OutputStream os = new FileOutputStream(out)) {
            if (in == null) throw new IOException("无法读取所选文件");
            copyStream(in, os);
        }
        return id;
    }

    private String importTree(Uri treeUri) throws Exception {
        ContentResolver cr = getContentResolver();
        try { cr.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) {}
        String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
        String rootName = rootDocId;
        int sep = Math.max(rootName.lastIndexOf('/'), rootName.lastIndexOf(':'));
        if (sep >= 0 && sep + 1 < rootName.length()) rootName = rootName.substring(sep + 1);
        if (rootName.trim().isEmpty()) rootName = "project";
        String id = "proj_" + sanitize(rootName);
        File tmp = new File(gamesDir, ".tmp_" + System.currentTimeMillis());
        deleteRecursive(tmp);
        tmp.mkdirs();
        int[] stats = new int[]{0, 0}; // files, dirs
        copyChildren(cr, treeUri, rootDocId, tmp, 0, stats);
        if (stats[0] == 0) {
            deleteRecursive(tmp);
            throw new IOException("所选文件夹是空的");
        }
        File root = normalizeImported(tmp);
        if (root == null) {
            deleteRecursive(tmp);
            throw new IOException("没找到 .swproj 或 game/（或 game/scripts/*.swv / *.swp）");
        }
        File dest = new File(gamesDir, id);
        deleteRecursive(dest);
        if (!root.equals(tmp)) {
            // move the found root directory to tmp level is unnecessary: just copy/move to dest
            if (!root.renameTo(tmp)) {
                copyDir(root, tmp);
                deleteRecursive(root);
            }
        }
        if (!tmp.renameTo(dest)) {
            copyDir(tmp, dest);
            deleteRecursive(tmp);
        }
        // Fallback .swproj so the title shows up even for bare folders.
        File proj = new File(dest, ".swproj");
        if (!proj.isFile()) {
            try {
                JSONObject meta = new JSONObject();
                meta.put("engine", "StarWeave");
                meta.put("format", 1);
                meta.put("name", id);
                meta.put("title", rootName);
                meta.put("author", "");
                meta.put("resolution", new JSONArray().put(1280).put(720));
                meta.put("entry", "start");
                writeText(proj, "Made with StarWeave\nThere is no anyting\n" + meta.toString(2));
            } catch (Exception ignored) {}
        }
        return id;
    }

    /** Accepts project root (.swproj / game), a bare game/ folder, or one wrapping folder. */
    private File normalizeImported(File tmp) {
        if (new File(tmp, ".swproj").isFile()) return tmp;
        if (new File(tmp, "game").isDirectory()) {
            if (new File(tmp, "game/scripts").isDirectory() || hasSwp(new File(tmp, "game"))) return tmp;
        }
        // selected the inner game/ folder itself
        if (new File(tmp, "scripts").isDirectory() && new File(tmp, "assets").isDirectory()) {
            File game = new File(tmp, "game");
            game.mkdirs();
            File[] children = tmp.listFiles();
            if (children != null) {
                for (File c : children) {
                    if ("game".equals(c.getName())) continue;
                    if (!c.renameTo(new File(game, c.getName()))) {
                        try { copyDir(c, new File(game, c.getName())); } catch (Exception ignored) {}
                    }
                }
            }
            return tmp;
        }
        File[] children = tmp.listFiles();
        if (children != null) {
            for (File c : children) {
                if (!c.isDirectory()) continue;
                if (new File(c, ".swproj").isFile()) return c;
                if (new File(c, "game").isDirectory() &&
                    (new File(c, "game/scripts").isDirectory() || hasSwp(new File(c, "game")))) return c;
            }
        }
        return null;
    }

    private boolean hasSwp(File gameDir) {
        File[] fs = gameDir.listFiles();
        if (fs == null) return false;
        for (File f : fs) if (f.isFile() && f.getName().toLowerCase().endsWith(".swp")) return true;
        return false;
    }

    private void copyChildren(ContentResolver cr, Uri treeUri, String parentDocId, File dest, int depth, int[] stats) {
        if (depth > 8 || stats[0] >= MAX_FILES) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] cols = new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        };
        try (Cursor c = cr.query(childrenUri, cols, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext() && stats[0] < MAX_FILES) {
                String docId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                if (docId == null || name == null || name.equals(".") || name.equals("..")) continue;
                if (name.startsWith(".") && !".swproj".equals(name)) continue;
                if (mime != null && DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    if (skipDir(name)) continue;
                    File sub = new File(dest, name);
                    if (!sub.mkdirs() && !sub.isDirectory()) continue;
                    try {
                        if (!sub.getCanonicalPath().startsWith(dest.getCanonicalPath() + File.separator)) continue;
                    } catch (IOException e) { continue; }
                    stats[1]++;
                    copyChildren(cr, treeUri, docId, sub, depth + 1, stats);
                } else {
                    File out = new File(dest, name);
                    try {
                        Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                        try (InputStream in = cr.openInputStream(docUri);
                             OutputStream os = new FileOutputStream(out)) {
                            if (in == null) continue;
                            copyStream(in, os);
                        }
                        stats[0]++;
                    } catch (Exception e) {
                        Log.w(TAG, "skip file " + name, e);
                        out.delete();
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "copyChildren failed", e);
        }
    }

    private boolean skipDir(String name) {
        return name.equals("saves") || name.equals("builds") || name.equals("__pycache__")
            || name.equals(".git") || name.equals("Android") || name.equals("node_modules")
            || name.equals("engines") || name.equals("dist") || name.equals(".gradle") || name.equals("build");
    }

    private void collectFiles(File dir, String prefix, List<String> out) throws IOException {
        if (out.size() >= MAX_FILES) return;
        File[] fs = dir.listFiles();
        if (fs == null) return;
        for (File f : fs) {
            if (f.getName().startsWith(".") && f.isDirectory()) continue;
            String rel = prefix.isEmpty() ? f.getName() : prefix + "/" + f.getName();
            if (f.isDirectory()) collectFiles(f, rel, out);
            else out.add(rel);
        }
    }

    /* ---------------- demo + utils ---------------- */

    private void installDemo() throws IOException {
        File demo = new File(gamesDir, "demo");
        deleteRecursive(demo);
        copyAssets("demo", demo);
        File projectJson = new File(demo, "project.json");
        if (projectJson.isFile()) {
            File swproj = new File(demo, ".swproj");
            if (!projectJson.renameTo(swproj)) copyDir(projectJson, swproj);
            projectJson.delete();
        }
    }

    private void copyAssets(String assetPath, File dest) throws IOException {
        String[] list = getAssets().list(assetPath);
        if (list == null || list.length == 0) {
            dest.getParentFile().mkdirs();
            try (InputStream in = getAssets().open(assetPath); OutputStream os = new FileOutputStream(dest)) {
                copyStream(in, os);
            }
            return;
        }
        dest.mkdirs();
        for (String name : list) copyAssets(assetPath + "/" + name, new File(dest, name));
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) {}
        String last = uri.getLastPathSegment();
        return last == null ? null : last.replaceAll(".*/", "");
    }

    private static boolean validId(String id) {
        return id != null && id.length() <= 64 && !id.contains("..")
            && id.matches("[A-Za-z0-9_\\-.\\u4e00-\\u9fff]+");
    }

    private static String sanitize(String s) {
        String out = s.replaceAll("[^A-Za-z0-9_\\-\\u4e00-\\u9fff]", "_");
        if (out.length() > 48) out = out.substring(0, 48);
        if (out.isEmpty()) out = "game";
        return out;
    }

    private static String stripHeader(String text) {
        if (text == null) return "";
        if (text.startsWith("\uFEFF")) text = text.substring(1);
        String[] headers = {
            "Made with StarWeave\nThere is no anyting\n",
            "Made with StarWeave\r\nThere is no anyting\r\n"
        };
        for (String h : headers) if (text.startsWith(h)) return text.substring(h.length());
        return text;
    }

    private static String readText(File f) throws IOException {
        return new String(readAll(f), StandardCharsets.UTF_8);
    }

    private static byte[] readAll(File f) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try (InputStream in = new FileInputStream(f)) {
            copyStream(in, bos);
        }
        return bos.toByteArray();
    }

    private static void writeText(File f, String text) throws IOException {
        File p = f.getParentFile();
        if (p != null) p.mkdirs();
        try (OutputStream os = new FileOutputStream(f)) {
            os.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static void copyStream(InputStream in, OutputStream os) throws IOException {
        byte[] buf = new byte[65536];
        int n;
        long total = 0;
        while ((n = in.read(buf)) > 0) {
            total += n;
            if (total > MAX_FILE_BYTES) break;
            os.write(buf, 0, n);
        }
    }

    private static void copyDir(File src, File dst) throws IOException {
        if (src.isDirectory()) {
            if (!dst.exists() && !dst.mkdirs()) throw new IOException("mkdirs failed: " + dst);
            File[] fs = src.listFiles();
            if (fs != null) for (File f : fs) copyDir(f, new File(dst, f.getName()));
        } else {
            File p = dst.getParentFile();
            if (p != null) p.mkdirs();
            try (InputStream in = new FileInputStream(src); OutputStream os = new FileOutputStream(dst)) {
                copyStream(in, os);
            }
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] fs = f.listFiles();
            if (fs != null) for (File c : fs) deleteRecursive(c);
        }
        f.delete();
    }
}
