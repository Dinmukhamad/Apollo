import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/* Строгий CSP прямо в странице: работает на любом хостинге. Заголовки, которые нельзя задать здесь (frame-ancestors), — в render.yaml. */
function csp(api: string): Plugin {
  const policy = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", `img-src 'self' ${new URL(api).origin}`, "font-src 'self'", "manifest-src 'self'", "worker-src 'self'",
    `connect-src ${new URL(api).origin}`, 'frame-src https://www.youtube-nocookie.com https://player.vimeo.com', "base-uri 'none'", "form-action 'none'",
  ].join('; ');
  return {
    name: 'apollo-csp',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  };
}

/* sw.js: сайт без сети. В список входит всё, что нужно ученику; конструктор и экраны администратора работают только с сетью. */
function offline(): Plugin {
  const publicFiles = ['/index.html', '/theme.js', '/icon.svg', '/chevron.svg'];
  return {
    name: 'apollo-offline',
    apply: 'build',
    writeBundle: { order: 'post', sequential: true, handler({ dir }, bundle) {
      const files = new Set<string>();
      const add = (name: string) => {
        const chunk = bundle[name];
        if (files.has(name) || chunk?.type !== 'chunk') return;
        files.add(name);
        chunk.viteMetadata?.importedCss.forEach((f) => files.add(f));
        chunk.imports.forEach(add);
      };
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') { if (/inter-(latin|cyrillic(-ext)?)-wght/.test(chunk.fileName)) files.add(chunk.fileName); continue; }
        if (chunk.isEntry || (chunk.isDynamicEntry && !/\/src\/(teach\/|pages\/invites)/.test(chunk.facadeModuleId ?? ''))) add(chunk.fileName);
      }
      const shell = [...publicFiles, ...[...files].sort().map((f) => `/${f}`)];
      const source = readFileSync(join(import.meta.dirname, 'src/sw.js'), 'utf8');
      const version = createHash('sha256').update(source).update(shell.join()).update(readFileSync(join(dir!, 'index.html'))).digest('hex').slice(0, 12);
      writeFileSync(join(dir!, 'sw.js'), source.replace('__VERSION__', version).replace('self.__SHELL__', JSON.stringify(shell)));
    } },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_');
  if (!env.VITE_API_URL) throw new Error('Нет VITE_API_URL: см. web/.env');
  return {
    plugins: [react(), csp(env.VITE_API_URL), offline()],
    build: { assetsInlineLimit: 0, target: 'es2022' },
  };
});
