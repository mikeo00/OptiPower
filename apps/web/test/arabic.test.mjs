import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from '@babel/parser';
import { arabic, translateToArabic } from '../src/lib/arabic.js';

// Names, units and formats that stay in Latin letters in the Arabic interface.
const LATIN = /\b(HTTP-only|kWh?|MWh|kVA|kg|kgCO2e|USD|VAT|OptiPower|Sentry|OpenAPI|Pino|Helmet|RBAC|Zod|CSRF|HTTP|CSV|PDF|API|ID|EUI|MAPE|MAE|SoC|op_\w+|YYYY-MM|localhost|Open-Meteo|EDL|HVAC|JSON|RESEND_API_KEY|Resend|HTTP-only|Daily|Weekdays)\b|\S+@\S+/g;
const HIDDEN_ATTRIBUTES = /^(className|style|to|href|src|key|id|type|name|value|icon|tone|variant|size|rel|target|role|autoComplete|htmlFor|d|fill|stroke\w*|viewBox|data-.*|dataKey|on[A-Z]\w*)$/;
const CODE = /[{}#]|;\S|;$|^\/|^\.|px|rgba|var\(|repeat\(|https?:|:not\(|^[\w-]*-[\w-]+$|^(Content-|SELECT|%PDF|<<)/;
const IGNORED = new Set(readFileSync(new URL('./arabic-ignored.txt', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean));

function files(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? files(path) : /\.jsx?$/.test(entry.name) ? [path] : [];
  });
}

function visit(node, parents, found) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((item) => visit(item, parents, found)); return; }
  if (!node.type || node.type === 'ImportDeclaration') return;
  found(node, parents);
  for (const key of Object.keys(node)) if (!['loc', 'extra', 'leadingComments', 'trailingComments'].includes(key)) visit(node[key], [node, ...parents], found);
}

const template = (node) => node.quasis.map((part) => part.value.cooked).join('{}');

function webText(node, parents) {
  const [parent] = parents;
  if (parents.some((item) => item.type === 'JSXAttribute' && HIDDEN_ATTRIBUTES.test(item.name.name?.name ?? item.name.name))) return null;
  if (node.type === 'JSXText') return node.value;
  if (node.type === 'StringLiteral') {
    if (parent.type === 'JSXAttribute' && HIDDEN_ATTRIBUTES.test(parent.name.name?.name ?? parent.name.name)) return null;
    return /^[A-Z][a-z]|[a-z]\s|^[A-Z]{2,}[ ·]/.test(node.value) && !CODE.test(node.value) && !/-[a-z]+$|^[a-z]+-/.test(node.value) ? node.value : null;
  }
  if (node.type !== 'TemplateLiteral' || ['CallExpression'].includes(parent.type) && /^(apiRequest|useEffect)$/.test(parent.callee.name)) return null;
  const text = template(node);
  return /[a-z]{3,}/i.test(text) && !/^[/M?]|px|var\(|https?:|mailto|[#=]|;\S|;$/.test(text) && !/^[a-z0-9{}:_.-]+( [a-z0-9{}_-]+)*$/.test(text) ? text : null;
}

// Server messages that reach the screen: errors, alerts, recommendations and validation messages.
function apiText(node, parents) {
  if (!['StringLiteral', 'TemplateLiteral'].includes(node.type)) return null;
  const owner = parents.find((item) => !['ConditionalExpression', 'LogicalExpression', 'BinaryExpression', 'ArrayExpression'].includes(item.type));
  if (owner.type === 'ExpressionStatement' || !['CallExpression', 'NewExpression', 'ObjectProperty', 'ReturnStatement', 'VariableDeclarator', 'AssignmentPattern', 'AssignmentExpression', 'SpreadElement'].includes(owner.type)) return null;
  const name = owner.callee?.property?.name ?? owner.callee?.name;
  if (owner.callee && !/^(httpError|min|max|refine|regex|Error|errorBody)$/.test(name)) return null;
  const text = node.type === 'TemplateLiteral' ? template(node) : node.value;
  return /[a-z]{2,}/.test(text) && (/^[A-Z{]/.test(text) && /\s/.test(text)) && !/^SELECT|<<|^\{\} \d obj|https?:/.test(text) ? text : null;
}

function missing(folder, pick) {
  const result = new Map();
  for (const file of files(folder)) {
    if (/arabic\.js$|openapi\.js$|demo\.js$/.test(file)) continue;
    visit(parse(readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['jsx'] }).program, [], (node, parents) => {
      const text = pick(node, parents)?.replace(/\s+/g, ' ').trim();
      if (!text || IGNORED.has(text) || result.has(text)) return;
      if (/[A-Za-z]{2,}/.test(translateToArabic(text).replace(LATIN, ''))) result.set(text, file.split(/[\\/]/).at(-1));
    });
  }
  return [...result].map(([text, file]) => `${file}|${text}`);
}

test('every interface text has an Arabic translation', () => {
  const found = missing(new URL('../src', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), webText);
  if (process.env.LIST) console.log(found.join('\n'));
  assert.deepEqual(found, []);
});

test('every server message has an Arabic translation', () => {
  const found = missing(new URL('../../api/src', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), apiText);
  if (process.env.LIST) console.log(found.join('\n'));
  assert.deepEqual(found, []);
});

test('every status, type and category has an Arabic translation', () => {
  const schema = readFileSync(new URL('../../api/prisma/schema.prisma', import.meta.url), 'utf8');
  const values = [...schema.matchAll(/^enum \w+ \{([^}]*)\}/gm)].flatMap((match) => match[1].trim().split(/\s+/));
  const untranslated = values.filter((value) => [value, value.replaceAll('_', ' ')].some((text) => translateToArabic(text) === text));
  if (process.env.LIST) console.log(untranslated.join('\n'));
  assert.deepEqual([...new Set(untranslated)], []);
});

test('translations keep every placeholder', () => {
  const count = (text) => (text.match(/\{\d*\}/g) ?? []).length;
  assert.deepEqual(Object.entries(arabic).filter(([source, translated]) => count(source) !== count(translated)).map(([source]) => source), []);
});

test('only interface text is translated: names, addresses and messages stay as typed', () => {
  for (const text of ['Hamra, Beirut', 'Yes, the Grid is down, call me', 'City Hospital', 'main generator 2']) assert.equal(translateToArabic(text), text);
  assert.equal(translateToArabic('Solar: 12 kWh'), 'الطاقة الشمسية: 12 kWh');
  assert.equal(translateToArabic('30 Dec, 21:00'), '30 كانون الأول، 21:00');
  assert.equal(translateToArabic('City Hospital was deleted.'), 'تم حذف City Hospital.');
});
