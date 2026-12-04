/**
 * Tests for scripts/lib/prerenderHtml.mjs: page text must reach the HTML
 * exactly as written. A replacement *string* would expand `$&`, `$1`, `` $` ``
 * and `$'` instead of showing them.
 *
 *   npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { esc, render, setMeta } from '../scripts/lib/prerenderHtml.mjs';

/** The parts of dist/index.html that render() rewrites. */
const SHELL = [
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '<title>KAIU</title>',
  '<meta name="description" content="site">',
  '<meta property="og:title" content="site">',
  '<meta property="og:description" content="site">',
  '<meta property="og:url" content="site">',
  '<meta property="og:type" content="website">',
  '<meta property="og:locale" content="en_US">',
  '<meta property="og:locale:alternate" content="id_ID">',
  '<meta property="og:image" content="site">',
  '<link rel="canonical" href="https://www.kaiuveneer.co.id/">',
  '</head>',
  '<body><noscript>site</noscript><div id="root"></div></body>',
  '</html>',
].join('\n');

const TRICKY = "Costs $& and $1, before $` after $' and $$ dollars";

test('dollar patterns in page text come out literally', () => {
  const html = render(SHELL, '/products/x', {
    title: TRICKY,
    description: TRICKY,
    image: `https://example.com/${TRICKY}`,
    schema: [{ description: TRICKY }],
    breadcrumbs: { name: TRICKY },
    noscript: `  <p>${esc(TRICKY)}</p>`,
  });

  const escaped = esc(TRICKY);
  assert.ok(html.includes(`<title>${escaped}</title>`), 'title');
  assert.ok(html.includes(`<meta name="description" content="${escaped}">`), 'description');
  assert.ok(html.includes(`<meta property="og:title" content="${escaped}">`), 'og:title');
  assert.ok(html.includes(`<meta property="og:description" content="${escaped}">`), 'og:description');
  assert.ok(html.includes(`<noscript>\n  <p>${escaped}</p>\n</noscript>`), 'noscript');
  assert.ok(html.includes(JSON.stringify({ description: TRICKY })), 'structured data');
  assert.ok(html.includes(JSON.stringify({ name: TRICKY })), 'breadcrumbs');
  // Nothing from elsewhere in the page was pasted in by a `$` pattern.
  assert.equal(html.split('<head>').length, 2);
  assert.equal(html.split('<noscript>').length, 2);
  assert.ok(!html.includes('site</noscript>'));
});

test('setMeta keeps a description with $& and $1 as written', () => {
  const html = setMeta('<meta name="description" content="old">', 'name', 'description', 'Price $& and $1');
  assert.equal(html, '<meta name="description" content="Price $&amp; and $1">');
});

test('render still fills in the language, canonical and alternates', () => {
  const html = render(SHELL, '/products/x', { title: 'T', description: 'D' }, 'id');
  assert.ok(html.includes('<html lang="id">'));
  assert.ok(html.includes('<link rel="canonical" href="https://www.kaiuveneer.co.id/id/products/x">'));
  assert.ok(html.includes('hreflang="en" href="https://www.kaiuveneer.co.id/products/x"'));
  assert.ok(html.includes('<meta property="og:locale" content="id_ID">'));
});
