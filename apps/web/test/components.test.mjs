import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { navSections } from '../src/lib/navigation.js';

test('navigation permissions enforce RBAC routes for each role', () => {
  const allItems = navSections.flatMap((s) => s.items);
  const supportPaths = allItems.filter((i) => i.roles.includes('support')).map((i) => i.path);
  assert.ok(supportPaths.includes('/support'));
  assert.ok(supportPaths.includes('/notifications'));
  assert.ok(!supportPaths.includes('/optimization'));
  assert.ok(!supportPaths.includes('/forecasting'));

  const analystPaths = allItems.filter((i) => i.roles.includes('analyst')).map((i) => i.path);
  assert.ok(analystPaths.includes('/forecasting'));
  assert.ok(analystPaths.includes('/reports'));
  assert.ok(!analystPaths.includes('/optimization'));
});

test('UI components render accessible markup', async () => {
  const cacheDir = resolve(process.cwd(), 'node_modules/.cache');
  mkdirSync(cacheDir, { recursive: true });
  const outfile = resolve(cacheDir, 'ui-components-test.mjs');

  try {
    await build({
      entryPoints: [resolve(process.cwd(), 'src/components/ui/index.jsx')],
      bundle: true,
      format: 'esm',
      packages: 'external',
      jsx: 'automatic',
      outfile,
    });
    const { Badge, Button, Card, EmptyState, LocaleProvider } = await import(pathToFileURL(outfile).href);
    const html = renderToStaticMarkup(
      React.createElement(
        LocaleProvider,
        null,
        React.createElement(
          Card,
          null,
          React.createElement(Badge, { tone: 'success', dot: true }, 'ONLINE'),
          React.createElement(Button, { variant: 'primary' }, 'Run Forecast'),
          React.createElement(EmptyState, { title: 'No alerts', description: 'All systems nominal' })
        )
      )
    );
    assert.match(html, /ONLINE/);
    assert.match(html, /Run Forecast/);
    assert.match(html, /No alerts/);
  } finally {
    rmSync(outfile, { force: true });
  }
});
