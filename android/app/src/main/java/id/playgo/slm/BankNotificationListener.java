package id.playgo.slm;

import android.app.Notification;
import android.content.ComponentName;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/** Membaca notifikasi dari aplikasi bank yang terdaftar saja; aplikasi lain langsung diabaikan. */
public class BankNotificationListener extends NotificationListenerService {
    /** Pembaca yang sedang tersambung; null saat diputus sistem. */
    private static volatile BankNotificationListener connected;

    /** Membaca ulang notifikasi bank yang masih ada di layar. False kalau pembaca sedang terputus. */
    static boolean rescan() {
        BankNotificationListener listener = connected;
        if (listener == null) return false;
        listener.readActive();
        return true;
    }

    @Override
    public void onListenerConnected() {
        BankSender.note(this, "connectedAt", System.currentTimeMillis());
        connected = this;
        BankSender.ping(this);
        readActive();
    }

    private void readActive() {
        // Notifikasi bank yang masuk saat pembaca mati dan masih ada di layar notifikasi ikut dikirim.
        // Server membuang yang sudah pernah diterima, jadi aman dikirim ulang.
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active != null) for (StatusBarNotification sbn : active) handle(sbn);
        } catch (RuntimeException ignored) {
            // Sistem belum siap memberi daftar; notifikasi berikutnya tetap terbaca.
        }
    }

    @Override
    public void onListenerDisconnected() {
        connected = null;
        BankSender.note(this, "connectedAt", 0L);
        // HP (terutama Xiaomi/Oppo/Vivo) sering memutus pembaca; minta sistem menyambungkannya lagi.
        try {
            requestRebind(new ComponentName(this, BankNotificationListener.class));
        } catch (RuntimeException ignored) {
            // Disambungkan lagi saat aplikasi dibuka.
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        handle(sbn);
    }

    private void handle(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || !BankSender.packages(this).contains(pkg)) return;
        Notification n = sbn.getNotification();
        if (n == null || n.extras == null) return;
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) {
            // Notifikasi bank kadang hanya berupa ringkasan grup. Ditunggu sebentar: kalau isinya sama dengan
            // notifikasi biasa yang juga tampil, ringkasan dilewati supaya satu transfer tidak tercatat dua kali.
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                if (!shownSeparately(sbn)) send(sbn);
            }, 3000);
            return;
        }
        send(sbn);
    }

    private boolean shownSeparately(StatusBarNotification summary) {
        String text = textOf(summary.getNotification());
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active == null) return true;
            for (StatusBarNotification other : active) {
                if (!summary.getPackageName().equals(other.getPackageName()) || summary.getKey().equals(other.getKey())) continue;
                if ((other.getNotification().flags & Notification.FLAG_GROUP_SUMMARY) == 0 && text != null && text.equals(textOf(other.getNotification()))) return true;
            }
            return false;
        } catch (RuntimeException e) {
            return true;
        }
    }

    private static String textOf(Notification n) {
        Bundle extras = n.extras;
        CharSequence big = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        CharSequence text = big != null && big.length() > 0 ? big : extras.getCharSequence(Notification.EXTRA_TEXT);
        return text == null ? null : text.toString();
    }

    private void send(StatusBarNotification sbn) {
        BankSender.note(this, "seenAt", System.currentTimeMillis());
        CharSequence title = sbn.getNotification().extras.getCharSequence(Notification.EXTRA_TITLE);
        BankSender.enqueue(this, sbn.getPackageName(), title == null ? null : title.toString(), textOf(sbn.getNotification()), sbn.getPostTime());
    }
}
