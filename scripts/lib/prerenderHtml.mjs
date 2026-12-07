/**
 * Turns the built index.html into one page's HTML: its title, description,
 * social card, canonical and language links, structured data and <noscript>
 * block. scripts/build-prerender.mjs calls render() once per page; it lives
 * here, apart from that script, so the tests can call it without a build.
 *
 * Every replace that inserts page text uses a replacer *function*, never a
 * replacement string. In a replacement string `$&`, `$1`, `` $` `` and `$'`
 * are patterns, so a description containing them would come out mangled (or
 * carrying other parts of the page). A function's return value is inserted
 * exactly as it is. Keep it that way: the catalogue is edited by people, and
 * soon by the admin page.
 */
import { SITE_URL, pathInLang } from '../../src/siteMeta.js';

/** The five characters that must not appear raw in markup or an attribute. */
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Inside a JSON-LD <script> only the closing-tag sequence needs breaking up. */
export const jsonLd = (data) => JSON.stringify(data).replace(/</g, '\\u003c');

/** Replaces the content of one <meta> by its name or property attribute. */
export const setMeta = (html, attr, key, value) => {
  const re = new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`);
  if (!re.test(html)) return html;
  return html.replace(re, (_, open, close) => `${open}${esc(value)}${close}`);
};

const OG_LOCALE = { en: 'en_US', id: 'id_ID' };

/**
 * The admin page's own HTML (dist/studio/index.html), built from the same
 * shell. It keeps only what the app needs to start, so it carries no Analytics
 * tag (what staff do is not counted), no search description and no social card.
 * The marker is how src/main.jsx knows to load the admin instead of the website.
 */
export function adminShell(shell) {
  const keep = shell.match(/<link rel="(?:icon|apple-touch-icon|stylesheet|modulepreload)"[^>]*>|<script type="module"[^>]*><\/script>/g) ?? [];
  if (!keep.some((tag) => tag.startsWith('<script'))) throw new Error('No app script found in the built index.html.');
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<meta name="robots" content="noindex, nofollow">',
    '<meta name="kaiu-page" content="admin">',
    '<title>KAIU Studio</title>',
    ...keep,
    '</head>',
    '<body>',
    '<div id="root"></div>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * One page's HTML, built from `shell` (the contents of dist/index.html).
 * `page` is { title, description, image?, ogType?, schema?, breadcrumbs?, noscript? }.
 */
export function render(shell, route, page, lang = 'en') {
  let html = shell;
  const url = SITE_URL + pathInLang(route, lang);

  html = html.replace(/<html lang="[^"]*">/, () => `<html lang="${lang}">`);
  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(page.title)}</title>`);
  html = setMeta(html, 'name', 'description', page.description);
  html = setMeta(html, 'property', 'og:title', page.title);
  html = setMeta(html, 'property', 'og:description', page.description);
  html = setMeta(html, 'property', 'og:url', url);
  html = setMeta(html, 'property', 'og:type', page.ogType || 'website');
  html = setMeta(html, 'property', 'og:locale', OG_LOCALE[lang]);
  html = setMeta(html, 'property', 'og:locale:alternate', OG_LOCALE[lang === 'en' ? 'id' : 'en']);
  if (page.image) html = setMeta(html, 'property', 'og:image', page.image);
  html = html.replace(
    /<link rel="canonical" href="[^"]*">/,
    () =>
      `<link rel="canonical" href="${esc(url)}">\n` +
      `<link rel="alternate" hreflang="en" href="${esc(SITE_URL + route)}">\n` +
      `<link rel="alternate" hreflang="id" href="${esc(SITE_URL + pathInLang(route, 'id'))}">\n` +
      `<link rel="alternate" hreflang="x-default" href="${esc(SITE_URL + route)}">`
  );

  if (page.schema?.length) {
    const scripts = page.schema
      .map((data) => `<script type="application/ld+json" class="page-ld">\n${jsonLd(data)}\n</script>`)
      .join('\n');
    html = html.replace('</head>', () => `${scripts}\n</head>`);
  }

  // The trail carries the id useDocumentMeta looks for, so React replaces
  // this one when the visitor navigates instead of leaving two on the page.
  if (page.breadcrumbs) {
    html = html.replace(
      '</head>',
      () => `<script type="application/ld+json" id="breadcrumbs-ld">\n${jsonLd(page.breadcrumbs)}\n</script>\n</head>`
    );
  }

  if (page.noscript) {
    html = html.replace(/<noscript>[\s\S]*?<\/noscript>/, () => `<noscript>\n${page.noscript}\n</noscript>`);
  }

  return html;
}
