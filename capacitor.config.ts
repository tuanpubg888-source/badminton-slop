import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.shuttletrack.rally',
  appName: 'ShuttleTrack',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
    backgroundColor: '#0F1115',
  },
  server: {
    iosScheme: 'capacitor',
  },
};

export default config;
