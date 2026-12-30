package id.playgo.slm;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Antrean notifikasi bank ke MKR. Disimpan di HP sampai terkirim, supaya tidak hilang saat internet putus.
 * Hanya aplikasi bank di daftar yang dibaca; OTP/PIN/kata sandi dan teks tanpa nominal tidak pernah dikirim.
 */
final class BankSender {
    private static final String PREFS = "bank_notifications";
    private static final String DEFAULT_PACKAGES = "com.bca.mybca.omni.android,com.bca";
    private static final int MAX_QUEUE = 200;
    private static final Pattern SENSITIVE = Pattern.compile("\\b(otp|pin|password|kata ?sandi)\\b|kode (verifikasi|otp|aktivasi|rahasia|keamanan)|jangan (berikan|bagikan|sebarkan)", Pattern.CASE_INSENSITIVE);
    private static final Pattern HAS_AMOUNT = Pattern.compile("(Rp|IDR)\\.?\\s*\\d", Pattern.CASE_INSENSITIVE);
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private BankSender() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean isLinked(Context context) {
        return !prefs(context).getString("token", "").isEmpty();
    }

    /** Dipanggil halaman MKR (Owner) lewat jembatan aplikasi. Alamat wajib https di domain aplikasi. */
    static boolean link(Context context, String token, String url, String packages, String allowedHost) {
        if (token == null || token.length() < 20 || url == null) return false;
        Uri uri = Uri.parse(url);
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null || !uri.getHost().equals(allowedHost)) return false;
        prefs(context).edit()
                .putString("token", token)
                .putString("url", url)
                .putString("packages", packages == null || packages.isEmpty() ? DEFAULT_PACKAGES : packages)
                .apply();
        return true;
    }

    static Set<String> packages(Context context) {
        Set<String> set = new HashSet<>();
        for (String p : prefs(context).getString("packages", DEFAULT_PACKAGES).split(",")) {
            if (!p.trim().isEmpty()) set.add(p.trim());
        }
        return set;
    }

    /** Catatan untuk baris status di halaman HP bank: jam saja, tanpa isi notifikasi. */
    static void note(Context context, String key, long value) {
        prefs(context).edit().putLong(key, value).apply();
    }

    /** Status untuk halaman HP bank. Tidak memuat token, nominal, atau teks notifikasi. */
    static String statusJson(Context context) {
        SharedPreferences p = prefs(context);
        int queue = 0;
        try { queue = new JSONArray(p.getString("queue", "[]")).length(); } catch (Exception ignored) { }
        return ",\"connectedAt\":" + p.getLong("connectedAt", 0L)
                + ",\"seenAt\":" + p.getLong("seenAt", 0L)
                + ",\"sentAt\":" + p.getLong("sentAt", 0L)
                + ",\"lastCode\":" + p.getInt("lastCode", 0)
                + ",\"queue\":" + queue;
    }

    /** Kabari MKR bahwa HP ini hidup (tanpa data notifikasi), supaya Owner melihat jam terakhir HP aktif. */
    static void ping(Context context) {
        if (!isLinked(context)) return;
        EXECUTOR.execute(() -> {
            SharedPreferences p = prefs(context);
            String token = p.getString("token", "");
            String url = p.getString("url", "");
            if (token.isEmpty() || url.isEmpty()) return;
            try {
                JSONObject item = new JSONObject();
                item.put("ping", true);
                int code = post(context, url, token, item);
                p.edit().putInt("lastCode", code).apply();
            } catch (Exception ignored) {
                // Dicoba lagi saat aplikasi dibuka.
            }
        });
    }

    static void enqueue(Context context, String packageName, String title, String text, long postedAt) {
        if (!isLinked(context) || !packages(context).contains(packageName)) return;
        String full = (title == null ? "" : title) + "\n" + (text == null ? "" : text);
        if (SENSITIVE.matcher(full).find() || !HAS_AMOUNT.matcher(full).find()) return;
        EXECUTOR.execute(() -> {
            synchronized (BankSender.class) {
                try {
                    JSONArray queue = new JSONArray(prefs(context).getString("queue", "[]"));
                    JSONObject item = new JSONObject();
                    item.put("packageName", packageName);
                    item.put("title", title == null ? JSONObject.NULL : title);
                    item.put("text", text == null ? JSONObject.NULL : text);
                    item.put("postedAt", postedAt);
                    queue.put(item);
                    while (queue.length() > MAX_QUEUE) queue.remove(0);
                    prefs(context).edit().putString("queue", queue.toString()).apply();
                } catch (Exception ignored) {
                    // Antrean rusak: mulai dari kosong pada notifikasi berikutnya.
                    prefs(context).edit().remove("queue").apply();
                }
            }
            flushNow(context);
        });
    }

    /** Kirim ulang antrean, mis. saat aplikasi dibuka. */
    static void flush(Context context) {
        if (isLinked(context)) EXECUTOR.execute(() -> flushNow(context));
    }

    private static void flushNow(Context context) {
        synchronized (BankSender.class) {
            SharedPreferences p = prefs(context);
            String token = p.getString("token", "");
            String url = p.getString("url", "");
            if (token.isEmpty() || url.isEmpty()) return;
            try {
                JSONArray queue = new JSONArray(p.getString("queue", "[]"));
                JSONArray left = new JSONArray();
                for (int i = 0; i < queue.length(); i++) {
                    JSONObject item = queue.getJSONObject(i);
                    int code = post(context, url, token, item);
                    p.edit().putInt("lastCode", code).apply();
                    if (code >= 200 && code < 300) p.edit().putLong("sentAt", System.currentTimeMillis()).apply();
                    if (code == 401) {
                        // HP dicabut dari MKR: hapus token dan antrean.
                        p.edit().remove("token").remove("queue").apply();
                        return;
                    }
                    // Gagal jaringan/server: simpan untuk dicoba lagi. 400 (data salah) dibuang.
                    if (code < 0 || code == 429 || code >= 500) left.put(item);
                }
                p.edit().putString("queue", left.toString()).apply();
            } catch (Exception ignored) {
                // Dicoba lagi pada notifikasi berikutnya.
            }
        }
    }

    private static int post(Context context, String url, String token, JSONObject item) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(15000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(item.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = connection.getResponseCode();
            if (code >= 200 && code < 300) {
                try (InputStream in = connection.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n = in.read(buf);
                    if (n > 0) updatePackages(context, new String(buf, 0, n, StandardCharsets.UTF_8));
                } catch (Exception ignored) {
                    // Jawaban tidak terbaca: tidak apa-apa, notifikasi sudah diterima.
                }
            }
            return code;
        } catch (Exception e) {
            return -1;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** MKR mengirim daftar aplikasi bank terbaru, jadi daftar bisa diubah tanpa APK baru. */
    private static void updatePackages(Context context, String body) {
        try {
            JSONArray list = new JSONObject(body).getJSONObject("data").getJSONArray("packages");
            StringBuilder csv = new StringBuilder();
            for (int i = 0; i < list.length(); i++) {
                if (i > 0) csv.append(',');
                csv.append(list.getString(i));
            }
            if (csv.length() > 0) prefs(context).edit().putString("packages", csv.toString()).apply();
        } catch (Exception ignored) {
            // Daftar tetap seperti sebelumnya.
        }
    }
}
