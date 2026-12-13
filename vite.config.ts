import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

// The game makes no network calls. The GitHub Pages build pins that down with a CSP.
// The OpenGame build (mode "opengame") leaves the CSP out, because the host page may
// add its own player scripts and a refusal there fails the platform's origin check.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'";
const csp = (mode: string): Plugin => ({
  name: 'dirty-air-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    mode === 'opengame'
      ? html
      : html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [csp(mode)],
  build: { target: 'es2022' },
  test: { include: ['tests/**/*.test.ts'] },
}));
