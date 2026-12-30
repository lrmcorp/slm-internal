package id.playgo.slm;

import android.app.Notification;
import android.content.ComponentName;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/** Membaca notifikasi dari aplikasi bank yang terdaftar saja; aplikasi lain langsung diabaikan. */
public class BankNotificationListener extends NotificationListenerService {
    @Override
    public void onListenerConnected() {
        BankSender.note(this, "connectedAt", System.currentTimeMillis());
        BankSender.ping(this);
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
        if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        Bundle extras = n.extras;
        if (extras == null) return;
        BankSender.note(this, "seenAt", System.currentTimeMillis());
        CharSequence title = extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence big = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        CharSequence text = big != null ? big : extras.getCharSequence(Notification.EXTRA_TEXT);
        BankSender.enqueue(this, pkg, title == null ? null : title.toString(), text == null ? null : text.toString(), sbn.getPostTime());
    }
}
