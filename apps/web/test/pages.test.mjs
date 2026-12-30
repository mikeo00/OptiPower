import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const outfile = resolve(process.cwd(), 'node_modules/.cache/public-pages-test.mjs');
let pages;

before(async () => {
  mkdirSync(resolve(outfile, '..'), { recursive: true });
  await build({
    stdin: {
      contents: `export { HomePage } from './src/pages/HomePage.jsx';
        export { AboutPage, ContactPage, PrivacyPage } from './src/pages/PublicPages.jsx';
        export { LoginPage, RegisterPage, ForgotPasswordPage } from './src/pages/AuthPages.jsx';
        export { AuthProvider } from './src/auth/AuthContext.jsx';
        export { LocaleProvider } from './src/lib/LocaleContext.jsx';`,
      resolveDir: process.cwd(), loader: 'js',
    },
    bundle: true, format: 'esm', packages: 'external', jsx: 'automatic', outfile, loader: { '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl' },
  });
  pages = await import(pathToFileURL(outfile).href);
});
after(() => rmSync(outfile, { force: true }));

async function render(name, path) {
  const { MemoryRouter } = await import('react-router-dom');
  return renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: [path] },
    React.createElement(pages.LocaleProvider, null, React.createElement(pages.AuthProvider, null, React.createElement(pages[name])))));
}

test('every public page renders with one main heading, and every form field has a label', async () => {
  for (const [name, path] of [['HomePage', '/home'], ['AboutPage', '/about'], ['ContactPage', '/contact'], ['PrivacyPage', '/privacy'], ['LoginPage', '/login'], ['RegisterPage', '/register'], ['ForgotPasswordPage', '/forgot-password']]) {
    const html = await render(name, path);
    assert.equal(html.match(/<h1[ >]/g)?.length, 1, `${name} has one h1`);
    const fields = [...html.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)].map(([tag]) => tag).filter((tag) => !/type="hidden"/.test(tag));
    const labels = new Set([...html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map((match) => match[1]));
    for (const tag of fields) {
      const id = /\bid="([^"]+)"/.exec(tag)?.[1];
      const wrapped = html.slice(0, html.indexOf(tag)).lastIndexOf('<label') > html.slice(0, html.indexOf(tag)).lastIndexOf('</label>');
      assert.ok(labels.has(id) || wrapped || /aria-label/.test(tag), `${name}: ${tag}`);
    }
  }
});

test('the home page says its numbers are samples and does not promise live equipment data', async () => {
  const html = await render('HomePage', '/home');
  assert.match(html, /Illustrative demo data/);
  assert.doesNotMatch(html, /real[- ]time/i);
});
