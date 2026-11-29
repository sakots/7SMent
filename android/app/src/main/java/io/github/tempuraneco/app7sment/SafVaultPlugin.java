package io.github.tempuraneco.app7sment;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 保管庫のフォルダ（Syncthing で同期しているフォルダなど）を Storage Access Framework で読み書きする。
 * パスは保管庫のフォルダからの相対パス（"/" 区切り）。JS 側は src/storage/android.ts。
 */
@CapacitorPlugin(name = "SafVault")
public class SafVaultPlugin extends Plugin {

    private static final String META_FILE = ".7sment.json";
    private static final String BINARY = "application/octet-stream";
    private static final String[] CHILD_COLUMNS = {
        Document.COLUMN_DOCUMENT_ID,
        Document.COLUMN_DISPLAY_NAME,
        Document.COLUMN_MIME_TYPE,
        Document.COLUMN_LAST_MODIFIED,
    };

    /** フォルダの URI → (相対パス → 文書 ID)。毎回フォルダをたどらないためのキャッシュ */
    private final Map<String, Map<String, String>> ids = new ConcurrentHashMap<>();
    /** SAF は 1 ファイルずつ開くと遅い（1 件 40ms 前後）ので、まとめて読むときは並行して開く */
    private final ExecutorService readers = Executors.newFixedThreadPool(8);

    private ContentResolver resolver() {
        return getContext().getContentResolver();
    }

    private Map<String, String> idsOf(Uri tree) {
        return ids.computeIfAbsent(tree.toString(), (k) -> new ConcurrentHashMap<>());
    }

    private static String rootId(Uri tree) {
        return DocumentsContract.getTreeDocumentId(tree);
    }

    private static Uri docUri(Uri tree, String id) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, id);
    }

    private static String join(String dir, String name) {
        return dir.isEmpty() ? name : dir + "/" + name;
    }

    private static String parentOf(String path) {
        int i = path.lastIndexOf('/');
        return i < 0 ? "" : path.substring(0, i);
    }

    private static String nameOf(String path) {
        return path.substring(path.lastIndexOf('/') + 1);
    }

    private String displayName(Uri tree) {
        try (Cursor c = resolver().query(docUri(tree, rootId(tree)), new String[] { Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        }
        return "";
    }

    // ---------- フォルダの選択とアクセス権 ----------

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION |
                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            ret.put("uri", "");
            ret.put("name", "");
            call.resolve(ret);
            return;
        }
        Uri tree = data.getData();
        try {
            // 再起動後も使えるようにアクセス権を保存する
            resolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            ret.put("uri", tree.toString());
            ret.put("name", displayName(tree));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("フォルダへのアクセス権を取得できませんでした: " + e);
        }
    }

    @PluginMethod
    public void checkAccess(PluginCall call) {
        Uri tree = Uri.parse(call.getString("uri", ""));
        boolean granted = false;
        for (UriPermission p : resolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(tree) && p.isReadPermission() && p.isWritePermission()) granted = true;
        }
        String name = "";
        if (granted) {
            try {
                name = displayName(tree);
            } catch (Exception e) {
                granted = false; // フォルダが消えた
            }
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("name", name);
        call.resolve(ret);
    }

    // ---------- 一覧 ----------

    @PluginMethod
    public void list(PluginCall call) {
        try {
            Uri tree = Uri.parse(call.getString("uri", ""));
            Map<String, String> cache = idsOf(tree);
            cache.clear();
            JSArray entries = new JSArray();
            walk(tree, rootId(tree), "", cache, entries);
            JSObject ret = new JSObject();
            ret.put("entries", entries);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("フォルダを読めませんでした: " + e);
        }
    }

    /** "." で始まるもの（.stfolder・.stversions・.obsidian など）と node_modules は読まない。直下の .7sment.json だけは返す */
    private void walk(Uri tree, String dirId, String dir, Map<String, String> cache, JSArray out) throws JSONException {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, dirId);
        try (Cursor c = resolver().query(children, CHILD_COLUMNS, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                String id = c.getString(0);
                String name = c.getString(1);
                if (name == null) continue;
                String path = join(dir, name);
                boolean meta = dir.isEmpty() && name.equals(META_FILE);
                if ((name.startsWith(".") && !meta) || name.equals("node_modules")) continue;
                cache.put(path, id);
                if (Document.MIME_TYPE_DIR.equals(c.getString(2))) {
                    walk(tree, id, path, cache, out);
                } else {
                    JSONObject entry = new JSONObject();
                    entry.put("path", path);
                    entry.put("updated", c.isNull(3) ? 0 : c.getLong(3));
                    out.put(entry);
                }
            }
        }
    }

    // ---------- パス → 文書 ID ----------

    /** 見つからなければ null */
    private String findId(Uri tree, String path) {
        Map<String, String> cache = idsOf(tree);
        String cached = cache.get(path);
        if (cached != null) return cached;
        String parentId = path.contains("/") ? findId(tree, parentOf(path)) : rootId(tree);
        if (parentId == null) return null;
        String found = null;
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
        try (Cursor c = resolver().query(children, CHILD_COLUMNS, null, null, null)) {
            if (c == null) return null;
            String dir = parentOf(path);
            while (c.moveToNext()) {
                String name = c.getString(1);
                if (name == null) continue;
                cache.put(join(dir, name), c.getString(0));
                if (name.equals(nameOf(path))) found = c.getString(0);
            }
        }
        return found;
    }

    /** 消えた・作り直されたファイルのキャッシュを捨てる（フォルダなら中身も） */
    private void forget(Uri tree, String path) {
        Map<String, String> cache = idsOf(tree);
        cache.remove(path);
        cache.keySet().removeIf((k) -> k.startsWith(path + "/"));
    }

    private String createFile(Uri tree, String path) throws IOException {
        String dir = parentOf(path);
        String parentId = dir.isEmpty() ? rootId(tree) : findId(tree, dir);
        if (parentId == null) parentId = createDir(tree, dir);
        String name = nameOf(path);
        // octet-stream なら拡張子を付け足されない
        Uri created = DocumentsContract.createDocument(resolver(), docUri(tree, parentId), BINARY, name);
        if (created == null) throw new IOException("ファイルを作れませんでした: " + path);
        String id = DocumentsContract.getDocumentId(created);
        idsOf(tree).put(path, id);
        return id;
    }

    private String createDir(Uri tree, String dir) throws IOException {
        String parent = parentOf(dir);
        String parentId = parent.isEmpty() ? rootId(tree) : findId(tree, parent);
        if (parentId == null) parentId = createDir(tree, parent);
        Uri created = DocumentsContract.createDocument(resolver(), docUri(tree, parentId), Document.MIME_TYPE_DIR, nameOf(dir));
        if (created == null) throw new IOException("フォルダを作れませんでした: " + dir);
        String id = DocumentsContract.getDocumentId(created);
        idsOf(tree).put(dir, id);
        return id;
    }

    // ---------- 読み書き ----------

    private byte[] readBytes(Uri tree, String path) throws IOException {
        for (int attempt = 0; attempt < 2; attempt++) {
            String id = findId(tree, path);
            if (id == null) return null;
            try (InputStream in = resolver().openInputStream(docUri(tree, id))) {
                if (in == null) return null;
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[16384];
                for (int n; (n = in.read(chunk)) > 0; ) buf.write(chunk, 0, n);
                return buf.toByteArray();
            } catch (FileNotFoundException e) {
                forget(tree, path); // 他のアプリ（Syncthing）が消した・置き換えた
            }
        }
        return null;
    }

    /** 読めなかったファイルは null にして failed に入れる（1 件のために保管庫全体を開けなくしない） */
    @PluginMethod
    public void readText(PluginCall call) {
        try {
            Uri tree = Uri.parse(call.getString("uri", ""));
            JSONArray paths = call.getArray("paths", new JSArray());
            List<Future<byte[]>> jobs = new ArrayList<>(paths.length());
            for (int i = 0; i < paths.length(); i++) {
                String path = paths.getString(i);
                jobs.add(readers.submit(() -> readBytes(tree, path)));
            }
            JSArray contents = new JSArray();
            JSArray failed = new JSArray();
            for (int i = 0; i < jobs.size(); i++) {
                try {
                    byte[] bytes = jobs.get(i).get();
                    contents.put(bytes == null ? JSONObject.NULL : new String(bytes, StandardCharsets.UTF_8));
                } catch (ExecutionException e) {
                    contents.put(JSONObject.NULL);
                    JSONObject f = new JSONObject();
                    f.put("path", paths.getString(i));
                    f.put("error", String.valueOf(e.getCause()));
                    failed.put(f);
                }
            }
            JSObject ret = new JSObject();
            ret.put("contents", contents);
            ret.put("failed", failed);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("読み込みに失敗しました: " + e);
        }
    }

    @PluginMethod
    public void readBase64(PluginCall call) {
        try {
            Uri tree = Uri.parse(call.getString("uri", ""));
            byte[] bytes = readBytes(tree, call.getString("path", ""));
            JSObject ret = new JSObject();
            ret.put("data", bytes == null ? JSONObject.NULL : Base64.encodeToString(bytes, Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("読み込みに失敗しました: " + e);
        }
    }

    private void writeTo(Uri doc, byte[] bytes) throws IOException {
        OutputStream out;
        try {
            out = resolver().openOutputStream(doc, "wt");
        } catch (IllegalArgumentException | UnsupportedOperationException e) {
            out = resolver().openOutputStream(doc, "w"); // "wt" に対応していない提供元
        }
        if (out == null) throw new IOException("書き込み先を開けませんでした");
        try (OutputStream o = out) {
            o.write(bytes);
        }
    }

    @PluginMethod
    public void write(PluginCall call) {
        try {
            Uri tree = Uri.parse(call.getString("uri", ""));
            String path = call.getString("path", "");
            String base64 = call.getString("base64");
            byte[] bytes = base64 != null ? Base64.decode(base64, Base64.DEFAULT) : call.getString("text", "").getBytes(StandardCharsets.UTF_8);
            String id = findId(tree, path);
            if (id == null) id = createFile(tree, path);
            try {
                writeTo(docUri(tree, id), bytes);
            } catch (FileNotFoundException e) {
                // キャッシュが古かった（他のアプリが消した）: 作り直す
                forget(tree, path);
                String again = findId(tree, path);
                writeTo(docUri(tree, again != null ? again : createFile(tree, path)), bytes);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("保存に失敗しました: " + e);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        try {
            Uri tree = Uri.parse(call.getString("uri", ""));
            String path = call.getString("path", "");
            String id = findId(tree, path);
            if (id != null) {
                try {
                    DocumentsContract.deleteDocument(resolver(), docUri(tree, id));
                } catch (FileNotFoundException e) {
                    // 既に無い
                }
                forget(tree, path);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("削除に失敗しました: " + e);
        }
    }

    // ---------- その他 ----------

    @PluginMethod
    public void saveDocument(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mime", BINARY));
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("name", "export"));
        startActivityForResult(call, intent, "onDocumentCreated");
    }

    @ActivityCallback
    private void onDocumentCreated(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        JSObject ret = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }
        try {
            writeTo(data.getData(), call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            ret.put("saved", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("書き出しに失敗しました: " + e);
        }
    }

    @PluginMethod
    public void setBackgroundColor(PluginCall call) {
        try {
            int color = Color.parseColor(call.getString("color", "#1e1f22"));
            getActivity().runOnUiThread(() -> {
                getActivity().getWindow().getDecorView().setBackgroundColor(color);
                call.resolve();
            });
        } catch (IllegalArgumentException e) {
            call.reject("色の形式が正しくありません");
        }
    }
}
