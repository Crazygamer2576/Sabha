import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0', port: 5174, strictPort: true, allowedHosts: true,
  },
  preview: { host: '0.0.0.0', port: 4174, strictPort: true, allowedHosts: true,
    },
  // Do not publish source maps (which include private project structure and the four HTML sources).
  build: { target:'es2022', sourcemap:false },
  test: { environment:'node', include:['test/**/*.test.ts'] },
});
