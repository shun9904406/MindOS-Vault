import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.shun9904406.mindos',
  appName: 'MindOS',
  webDir: 'dist',
  backgroundColor: '#F4EFE6',
  android: {
    backgroundColor: '#F4EFE6',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#F4EFE6',
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_mindos',
      iconColor: '#5E3826',
    },
  },
};

export default config;
