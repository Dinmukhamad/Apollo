import js from '@eslint/js';
import a11y from 'eslint-plugin-jsx-a11y';
import hooks from 'eslint-plugin-react-hooks';
import { defineConfig } from 'eslint/config';
import ts from 'typescript-eslint';

export default defineConfig(
  { ignores: ['dist', 'public', 'src/api/schema.d.ts', 'test-results', 'playwright-report'] },
  js.configs.recommended,
  ts.configs.strict,
  { files: ['src/**/*.{ts,tsx}'], extends: [hooks.configs.flat['recommended-latest'], a11y.flatConfigs.strict] },
  { files: ['src/sw.js'], languageOptions: { globals: Object.fromEntries(['self', 'caches', 'location', 'fetch', 'Request', 'Response', 'URL'].map((g) => [g, 'readonly'])) } },
  {
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      // разметка преподавателей никогда не вставляется в страницу как HTML
      'no-restricted-syntax': ['error',
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'HTML не вставляем: это путь к краже аккаунта.' },
        { selector: "MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]", message: 'HTML не вставляем: это путь к краже аккаунта.' }],
    },
  },
);
