package com.shun9904406.mindos;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.provider.AlarmClock;
import android.view.WindowManager;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "MindOsNative")
public class MindOsNativePlugin extends Plugin {

    @PluginMethod
    public void setAlarm(PluginCall call) {
        Integer hourObj = call.getInt("hour");
        Integer minuteObj = call.getInt("minute");
        if (hourObj == null || minuteObj == null) {
            call.reject("缺少 hour 或 minute 參數");
            return;
        }

        int hour = Math.max(0, Math.min(23, hourObj));
        int minute = Math.max(0, Math.min(59, minuteObj));
        String message = call.getString("message", "MindOS 提醒");
        boolean skipUi = Boolean.TRUE.equals(call.getBoolean("skipUi", false));

        Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, hour)
            .putExtra(AlarmClock.EXTRA_MINUTES, minute)
            .putExtra(AlarmClock.EXTRA_MESSAGE, message)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, skipUi)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        try {
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("message", String.format("已喚起 Android 系統時鐘（%02d:%02d · %s）", hour, minute, message));
            call.resolve(ret);
        } catch (ActivityNotFoundException ex) {
            call.reject("找不到支援 SET_ALARM 的系統時鐘 App", ex);
        } catch (Exception ex) {
            call.reject("啟動系統時鐘失敗：" + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void openIcsFile(PluginCall call) {
        String rawFilename = call.getString("filename", "mindos-event.ics");
        String content = call.getString("content", "");
        if (content == null || content.trim().isEmpty()) {
            call.reject("ICS 內容為空");
            return;
        }

        String safeName = sanitizeFilename(rawFilename, "mindos-event.ics");
        if (!safeName.endsWith(".ics")) {
            safeName = safeName + ".ics";
        }

        try {
            File file = writeCacheFile(safeName, content);
            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                file
            );

            Intent viewIntent = new Intent(Intent.ACTION_VIEW);
            viewIntent.setDataAndType(uri, "text/calendar");
            viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

            try {
                getContext().startActivity(viewIntent);
            } catch (ActivityNotFoundException noDirectApp) {
                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType("text/calendar");
                shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(shareIntent, "選擇行事曆 App 匯入提醒");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
            }

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("message", "已開啟行事曆匯入：" + safeName);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("無法建立或開啟 .ics 檔：" + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void shareTextFile(PluginCall call) {
        String rawFilename = call.getString("filename", "mindos-backup.json");
        String content = call.getString("content", "");
        String mimeType = call.getString("mimeType", "application/json");
        String title = call.getString("title", "儲存或分享 MindOS 檔案");

        if (content == null || content.isEmpty()) {
            call.reject("匯出內容為空");
            return;
        }

        String safeName = sanitizeFilename(rawFilename, "mindos-backup.json");
        try {
            File file = writeCacheFile(safeName, content);
            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                file
            );

            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType(mimeType != null ? mimeType : "application/json");
            sendIntent.putExtra(Intent.EXTRA_STREAM, uri);
            sendIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
            sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(sendIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("message", "已開啟系統分享／儲存備份檔：" + safeName);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("匯出備份檔失敗：" + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.trim().isEmpty()) {
            call.reject("網址為空");
            return;
        }

        String trimmed = url.trim();
        try {
            Intent intent;
            if (trimmed.startsWith("intent:")) {
                intent = Intent.parseUri(trimmed, Intent.URI_INTENT_SCHEME);
            } else if (
                trimmed.startsWith("https://") ||
                trimmed.startsWith("http://") ||
                trimmed.startsWith("geo:")
            ) {
                intent = new Intent(Intent.ACTION_VIEW, Uri.parse(trimmed));
            } else {
                call.reject("不支援的外部網址協定");
                return;
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("無法開啟外部應用程式：" + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("找不到前景 Activity");
            return;
        }

        activity.runOnUiThread(() -> {
            if (enabled) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    private File writeCacheFile(String filename, String content) throws IOException {
        File dir = new File(getContext().getCacheDir(), "mindos_exports");
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("無法建立暫存目錄");
        }
        File outFile = new File(dir, filename);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.flush();
        }
        return outFile;
    }

    private String sanitizeFilename(String input, String fallback) {
        if (input == null || input.trim().isEmpty()) return fallback;
        String cleaned = input.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (cleaned.startsWith(".")) cleaned = "mindos" + cleaned;
        return cleaned.isEmpty() ? fallback : cleaned;
    }
}
