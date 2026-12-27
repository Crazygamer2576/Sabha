import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.sabha.personal',
  appName: 'Sabha',
  webDir: 'dist',
  server: { androidScheme: 'https' },
};

export default config;
