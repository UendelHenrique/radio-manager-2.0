import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.GITHUB_ACTIONS === 'true' ? '/radio-manager-2.0/' : '/',
  publicDir: false,
});
