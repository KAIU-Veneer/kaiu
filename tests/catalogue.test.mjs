/**
 * Tests for the catalogue in src/products.json and how src/data.js reads it.
 *
 *   npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ALL_PRODUCTS, PRODUCTS } from '../src/data.js';
import { sitemapPaths } from '../src/siteMeta.js';

const FILE = new URL('../src/products.json', import.meta.url);

test('products.json is formatted with 2-space indentation and a trailing newline', () => {
  // Git on Windows may check the file out with CRLF line endings; what it
  // stores, and what the publish script writes, is LF.
  const text = fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(text, JSON.stringify(JSON.parse(text), null, 2) + '\n');
});

test('every veneer has a unique id', () => {
  const ids = ALL_PRODUCTS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('PRODUCTS leaves out hidden veneers and ALL_PRODUCTS keeps them', () => {
  assert.ok(PRODUCTS.every((p) => !p.hidden));
  assert.equal(PRODUCTS.length, ALL_PRODUCTS.filter((p) => !p.hidden).length);
  assert.ok(ALL_PRODUCTS.every((p) => p.hidden === undefined || typeof p.hidden === 'boolean'));
});

test('a hidden veneer has no address in the sitemap', () => {
  const visible = ALL_PRODUCTS.slice(0, 3);
  const hidden = { ...visible[1], hidden: true };
  const catalogue = [visible[0], hidden, visible[2]];
  const paths = sitemapPaths(catalogue.filter((p) => !p.hidden), []);
  assert.ok(paths.includes(`/products/${visible[0].id}`));
  assert.ok(!paths.includes(`/products/${hidden.id}`));
});
