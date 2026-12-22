import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/* Строгий CSP прямо в странице: работает на любом хостинге. Заголовки, которые нельзя задать здесь (frame-ancestors), — в render.yaml. */
function csp(api: string): Plugin {
  const policy = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", `img-src 'self' ${new URL(api).origin}`, "font-src 'self'", "manifest-src 'self'",
    `connect-src ${new URL(api).origin}`, 'frame-src https://www.youtube-nocookie.com https://player.vimeo.com', "base-uri 'none'", "form-action 'none'",
  ].join('; ');
  return {
    name: 'apollo-csp',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_');
  if (!env.VITE_API_URL) throw new Error('Нет VITE_API_URL: см. web/.env');
  return {
    plugins: [react(), csp(env.VITE_API_URL)],
    build: { assetsInlineLimit: 0, target: 'es2022' },
  };
});
