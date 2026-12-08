import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { StatusBar, Style } from '@capacitor/status-bar';

interface MindOsNativePlugin {
  setAlarm(options: {
    hour: number;
    minute: number;
    message: string;
    skipUi?: boolean;
  }): Promise<{ ok: boolean; message?: string }>;
  openIcsFile(options: {
    filename: string;
    content: string;
  }): Promise<{ ok: boolean; message?: string }>;
  shareTextFile(options: {
    filename: string;
    content: string;
    mimeType?: string;
    title?: string;
  }): Promise<{ ok: boolean; message?: string }>;
  openExternalUrl(options: { url: string }): Promise<{ ok: boolean; message?: string }>;
  setKeepScreenOn(options: { enabled: boolean }): Promise<{ ok: boolean }>;
}

const MindOsNative = registerPlugin<MindOsNativePlugin>('MindOsNative');

interface NativeInitCallbacks {
  closeTopModal?: () => boolean;
  stopRingingAlarm?: () => boolean;
  returnToTodayTab?: () => boolean;
  showToast?: (message: string, isError?: boolean) => void;
  onOAuthRedirect?: (url: string) => void;
}

const isNative = Capacitor.isNativePlatform();
const isNativeAndroid = isNative && Capacitor.getPlatform() === 'android';

let wakeLockSentinel: WakeLockSentinel | null = null;
let wakeLockDesired = false;
let lastBackPressAt = 0;
let bridgeInitialized = false;

function toPositiveNotifId(rawId: number, offset: number): number {
  const base = Math.abs(Math.floor(Number(rawId) || 1)) % 100000000;
  return base * 10 + offset;
}

async function acquireWebWakeLock(): Promise<void> {
  try {
    if ('wakeLock' in navigator && navigator.wakeLock) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
    }
  } catch {
    // Wake Lock may be unsupported or denied in background tab
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLockDesired && !isNativeAndroid) {
    void acquireWebWakeLock();
  }
});

const bridge = {
  isNative,
  isNativeAndroid,
  platform: Capacitor.getPlatform(),
  oauthRedirectUri: 'com.shun9904406.mindos:/oauth2redirect',

  async init(callbacks: NativeInitCallbacks = {}): Promise<void> {
    if (bridgeInitialized) return;
    bridgeInitialized = true;
    if (isNativeAndroid) {
      document.documentElement.classList.add('is-native-android');
      try {
        await StatusBar.setOverlaysWebView({ overlay: false });
        await StatusBar.setBackgroundColor({ color: '#F4EFE6' });
        await StatusBar.setStyle({ style: Style.Light });
      } catch {
        // Ignore if status bar plugin unavailable
      }

      try {
        await LocalNotifications.createChannel({
          id: 'mindos_alarms',
          name: 'MindOS 排程與鬧鐘提醒',
          description: '排程到期前 15 分鐘與準時提醒通知',
          importance: 5,
          visibility: 1,
          vibration: true,
        });
      } catch {
        // Ignore channel setup failures on older devices
      }

      try {
        await App.addListener('backButton', () => {
          if (callbacks.closeTopModal && callbacks.closeTopModal()) {
            void bridge.haptic('tap');
            return;
          }
          if (callbacks.stopRingingAlarm && callbacks.stopRingingAlarm()) {
            void bridge.haptic('tap');
            return;
          }
          if (callbacks.returnToTodayTab && callbacks.returnToTodayTab()) {
            void bridge.haptic('tap');
            return;
          }
          const now = Date.now();
          if (now - lastBackPressAt < 2000) {
            void App.exitApp();
          } else {
            lastBackPressAt = now;
            void bridge.haptic('tap');
            callbacks.showToast?.('再按一次返回鍵即可離開 MindOS', false);
          }
        });
      } catch {
        // Ignore back button listener failure
      }

      try {
        await App.addListener('appUrlOpen', (event) => {
          const url = event?.url || '';
          if (
            url.startsWith('com.shun9904406.mindos:') ||
            url.startsWith('mindos://')
          ) {
            Browser.close().catch(() => {});
            callbacks.onOAuthRedirect?.(url);
          }
        });
      } catch {
        // Ignore deep link listener failure
      }
    }

    // Escape key closes modals on desktop / hardware keyboards
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && callbacks.closeTopModal) {
        callbacks.closeTopModal();
      }
    });
  },

  async haptic(kind: 'tap' | 'toggle' | 'success' | 'warning' | 'alarm' = 'tap'): Promise<void> {
    if (isNative) {
      try {
        if (kind === 'tap') {
          await Haptics.impact({ style: ImpactStyle.Light });
        } else if (kind === 'toggle') {
          await Haptics.impact({ style: ImpactStyle.Medium });
        } else if (kind === 'success') {
          await Haptics.notification({ type: NotificationType.Success });
        } else if (kind === 'warning') {
          await Haptics.notification({ type: NotificationType.Warning });
        } else if (kind === 'alarm') {
          await Haptics.vibrate({ duration: 280 });
        }
        return;
      } catch {
        // Fallback below
      }
    }

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        if (kind === 'alarm') navigator.vibrate([180, 100, 180]);
        else if (kind === 'success') navigator.vibrate([18, 40, 18]);
        else navigator.vibrate(10);
      }
    } catch {
      // Ignore vibration errors
    }
  },

  async setKeepScreenOn(enabled: boolean): Promise<void> {
    wakeLockDesired = enabled;
    if (isNativeAndroid) {
      try {
        await MindOsNative.setKeepScreenOn({ enabled });
        return;
      } catch {
        // Fallback below
      }
    }

    if (enabled) {
      await acquireWebWakeLock();
    } else if (wakeLockSentinel) {
      try {
        await wakeLockSentinel.release();
      } catch {
        // Ignore release errors
      }
      wakeLockSentinel = null;
    }
  },

  async setAndroidSystemAlarm(options: {
    hour: number;
    minute: number;
    message: string;
  }): Promise<{ ok: boolean; nativeHandled: boolean; message: string }> {
    if (isNativeAndroid) {
      try {
        await bridge.haptic('toggle');
        const res = await MindOsNative.setAlarm({
          hour: options.hour,
          minute: options.minute,
          message: options.message || 'MindOS 提醒',
          skipUi: false,
        });
        return {
          ok: Boolean(res?.ok),
          nativeHandled: true,
          message: res?.message || '已喚起 Android 系統時鐘設定鬧鐘。',
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '無法啟動系統時鐘');
        return {
          ok: false,
          nativeHandled: true,
          message: `無法開啟系統時鐘（${msg}），建議改用下方「手機本地通知」或「.ics 行事曆提醒」。`,
        };
      }
    }

    return {
      ok: false,
      nativeHandled: false,
      message: '',
    };
  },

  async scheduleLocalReminder(options: {
    id: number;
    title: string;
    body: string;
    dateStr: string;
    timeStr: string;
  }): Promise<{ ok: boolean; nativeHandled: boolean; message: string }> {
    if (!isNativeAndroid) {
      return { ok: false, nativeHandled: false, message: '' };
    }

    try {
      const perm = await LocalNotifications.requestPermissions();
      if (perm.display !== 'granted') {
        return {
          ok: false,
          nativeHandled: true,
          message: '尚未允許 Android 通知權限，請至系統「設定 → 應用程式 → MindOS → 通知」開啟。',
        };
      }

      const targetDate = new Date(`${options.dateStr}T${options.timeStr}:00+08:00`);
      const now = Date.now();
      if (Number.isNaN(targetDate.getTime()) || targetDate.getTime() <= now) {
        return {
          ok: false,
          nativeHandled: true,
          message: '排程時間已過，請將日期或時間調整至未來再啟用手機通知。',
        };
      }

      const pre15 = new Date(targetDate.getTime() - 15 * 60 * 1000);
      const notifications: Array<{
        id: number;
        title: string;
        body: string;
        channelId: string;
        schedule: { at: Date; allowWhileIdle: boolean };
      }> = [
        {
          id: toPositiveNotifId(options.id, 1),
          title: `⏰ MindOS 時間到：${options.title}`,
          body: options.body,
          channelId: 'mindos_alarms',
          schedule: { at: targetDate, allowWhileIdle: true },
        },
      ];

      if (pre15.getTime() > now + 10000) {
        notifications.push({
          id: toPositiveNotifId(options.id, 2),
          title: `🔔 15 分鐘後：${options.title}`,
          body: `${options.timeStr} ${options.body}`,
          channelId: 'mindos_alarms',
          schedule: { at: pre15, allowWhileIdle: true },
        });
      }

      await LocalNotifications.schedule({ notifications });
      await bridge.haptic('success');
      return {
        ok: true,
        nativeHandled: true,
        message: `已排定 Android 原生系統通知（${options.dateStr} ${options.timeStr}${pre15.getTime() > now + 10000 ? ' ＋ 15 分鐘前預告' : ''}）。`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '排程失敗');
      return {
        ok: false,
        nativeHandled: true,
        message: `Android 系統通知排程失敗（${msg}），已保留 App 內即時提醒。`,
      };
    }
  },

  async cancelLocalReminder(id: number): Promise<void> {
    if (!isNativeAndroid) return;
    try {
      await LocalNotifications.cancel({
        notifications: [
          { id: toPositiveNotifId(id, 1) },
          { id: toPositiveNotifId(id, 2) },
        ],
      });
    } catch {
      // Ignore cancellation errors
    }
  },

  async openIcsFile(options: {
    filename: string;
    content: string;
  }): Promise<{ ok: boolean; nativeHandled: boolean; message: string }> {
    if (!isNativeAndroid) {
      return { ok: false, nativeHandled: false, message: '' };
    }
    try {
      await bridge.haptic('tap');
      const res = await MindOsNative.openIcsFile(options);
      return {
        ok: Boolean(res?.ok),
        nativeHandled: true,
        message: res?.message || `已開啟行事曆匯入 ${options.filename}`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '無法開啟 .ics');
      return {
        ok: false,
        nativeHandled: true,
        message: `無法直接開啟行事曆（${msg}），請改用 Google 日曆同步。`,
      };
    }
  },

  async shareBackupJson(options: {
    filename: string;
    content: string;
  }): Promise<{ ok: boolean; nativeHandled: boolean; message: string }> {
    if (!isNativeAndroid) {
      return { ok: false, nativeHandled: false, message: '' };
    }
    try {
      await bridge.haptic('tap');
      const res = await MindOsNative.shareTextFile({
        filename: options.filename,
        content: options.content,
        mimeType: 'application/json',
        title: '儲存或分享 MindOS JSON 備份',
      });
      return {
        ok: Boolean(res?.ok),
        nativeHandled: true,
        message: res?.message || `已開啟系統分享／儲存介面：${options.filename}`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '分享失敗');
      return {
        ok: false,
        nativeHandled: true,
        message: `無法開啟系統分享（${msg}），已填入下方文字區供手動複製。`,
      };
    }
  },

  async openExternalUrl(url: string): Promise<void> {
    if (!url) return;
    if (isNativeAndroid) {
      try {
        await MindOsNative.openExternalUrl({ url });
        return;
      } catch {
        try {
          await Browser.open({ url });
          return;
        } catch {
          // Fallback below
        }
      }
    }

    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  async openOAuthBrowser(url: string): Promise<void> {
    if (isNative) {
      await Browser.open({
        url,
        presentationStyle: 'popover',
        toolbarColor: '#F4EFE6',
      });
      return;
    }
    await bridge.openExternalUrl(url);
  },

  async closeOAuthBrowser(): Promise<void> {
    if (isNative) {
      try {
        await Browser.close();
      } catch {
        // Ignore if already closed
      }
    }
  },
};

declare global {
  interface Window {
    MindOsBridge?: typeof bridge;
  }
}

window.MindOsBridge = bridge;

export default bridge;
