/**
 * The one address the site calls itself by, and the rules for the title and
 * description each page carries.
 *
 * Shared with scripts/build-sitemap.mjs, which is why this file is plain
 * JavaScript with no JSX: Node imports it directly when it writes the sitemap.
 *
 * The apex redirects to www, so www is what every canonical link and every
 * sitemap entry must say. Pointing them at the address that redirects would
 * split one page's standing across two URLs.
 */
import { WOOD_TYPES, woodLabel, woodTypeOf } from './woodTypes.js';

export const SITE_URL = 'https://www.kaiuveneer.co.id';

/** Appended to every title, so a result reads as one site. */
export const TITLE_SUFFIX = 'KAIU';

/**
 * What a search result shows for each page that is not a veneer or a project;
 * those two take their wording from the catalogue itself.
 *
 * It lives here rather than in LanguageContext so the prerender step can read
 * it: that script runs in Node, which cannot import a file containing JSX.
 * LanguageContext imports it straight back as `t.meta`.
 */
export const STATIC_META = {
  en: {
    home: {
      title: 'KAIU - Wood Veneer Supplier in Jakarta, Indonesia',
      description: 'Premium wood veneer supplier in Jakarta for architects, designers, manufacturers and homeowners. Six collections, consistent sheets. Request a sample.',
    },
    about: {
      title: 'About KAIU - More Than a Surface',
      description: 'How KAIU selects veneer logs, slices them and pairs each face, for people who want the character of real timber without compromise.',
    },
    products: {
      title: 'Wood Veneer Collections - Oak, Walnut and Burl - KAIU',
      description: 'Browse every KAIU wood veneer across six collections, Athens, Berlin, Cairo, Cannes, Oslo and Zurich, from pale oak to smoke-dark walnut.',
    },
    projects: {
      title: 'Projects - Interiors Finished in KAIU Veneer',
      description: 'Recent fit-outs across Jakarta in KAIU veneer, from a private residence in Kuningan to a tea shop in Ciputra Mall and a restaurant in Blok M.',
    },
    services: {
      title: 'Veneer Services - Supply, Panels and Finishing - KAIU',
      description: 'Veneer supply, matching, pressing and finishing. What KAIU can take on between choosing a sheet and installing the surface.',
    },
    contact: {
      title: 'Contact KAIU - Wood Veneer, North Jakarta',
      description: 'Talk to the KAIU team about a project or request a sample. Studio in Pluit, North Jakarta, open Monday to Friday.',
    },
    notFound: { title: 'Page Not Found', description: '' },
  },
  id: {
    home: {
      title: 'KAIU - Jual Veneer Kayu Jakarta, Supplier Veneer Premium',
      description: 'Supplier veneer kayu di Jakarta untuk arsitek, desainer, produsen, dan pemilik rumah. Enam koleksi, konsisten dari lembar ke lembar. Minta sampel.',
    },
    about: {
      title: 'Tentang KAIU - Lebih dari Sekadar Permukaan',
      description: 'Bagaimana KAIU memilih log veneer, mengirisnya, dan memasangkan setiap permukaan, untuk mereka yang menginginkan karakter kayu asli tanpa kompromi.',
    },
    products: {
      title: 'Jual Veneer Kayu - Koleksi Oak, Walnut dan Burl - KAIU',
      description: 'Jelajahi seluruh veneer KAIU dalam enam koleksi, dari oak Skandinavia yang pucat hingga walnut gelap berasap. Lembaran resolusi tinggi dan tampilan ruangan.',
    },
    projects: {
      title: 'Proyek - Interior dengan Veneer KAIU',
      description: 'Pengerjaan terbaru di Jakarta dengan veneer KAIU, dari hunian pribadi di Kuningan hingga kedai teh di Mal Ciputra dan restoran di Blok M.',
    },
    services: {
      title: 'Layanan Veneer - Suplai, Panel dan Finishing - KAIU',
      description: 'Penyediaan veneer, pencocokan, pengepresan, dan finishing. Apa yang dapat KAIU kerjakan antara memilih lembaran dan memasang permukaannya.',
    },
    contact: {
      title: 'Hubungi KAIU - Veneer Kayu, Jakarta Utara',
      description: 'Bicarakan proyek Anda dengan tim KAIU atau minta sampel. Studio di Pluit, Jakarta Utara, buka Senin sampai Jumat.',
    },
    notFound: { title: 'Halaman Tidak Ditemukan', description: '' },
  },
};

/** Which static path each STATIC_META key answers on. */
export const STATIC_META_PATHS = {
  '/': 'home',
  '/about': 'about',
  '/products': 'products',
  '/projects': 'projects',
  '/services': 'services',
  '/contact': 'contact',
};

/** The paths that exist regardless of the catalogue. */
export const STATIC_PATHS = ['/', '/about', '/products', '/projects', '/services', '/contact'];

/**
 * A description is cut to fit what a search result shows, at a word boundary
 * so it does not end mid-word. Google shortens anything longer anyway, and
 * choosing where it stops reads better than letting it fall where it may.
 */
export function clampDescription(text, limit = 155) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit);
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/** "Oslo Cement Grey" -> "Cement Grey", the name as the page shows it. */
export const shortProductName = (product) =>
  product.name.startsWith(`${product.collectionLabel} `)
    ? product.name.slice(product.collectionLabel.length + 1)
    : product.name;

/**
 * The title bar for one veneer, built from what its page shows: the name as
 * the heading has it, then the wood type and collection from the spec list.
 * "Carbon Oak - Oak veneer, Berlin Collection - KAIU", or in Indonesian
 * "Carbon Oak - Veneer oak, Koleksi Berlin - KAIU". A veneer with no known
 * wood type leaves that part out.
 */
export const productTitle = (product, lang = 'en') => {
  const wood = woodTypeOf(product);
  const collection = lang === 'id' ? `Koleksi ${product.collectionLabel}` : `${product.collectionLabel} Collection`;
  const about = wood ? `${woodLabel(wood, lang)}, ${collection}` : collection;
  return `${shortProductName(product)} - ${about} - ${TITLE_SUFFIX}`;
};

/**
 * The search-result description for one veneer: the opening of the same
 * paragraph its page shows, which names the veneer without its collection.
 */
export const productDescription = (product, lang = 'en') => {
  const text = (lang === 'id' && product.idLongDesc) || product.longDesc || '';
  return clampDescription(text.split(product.name).join(shortProductName(product)));
};

/** The title bar for one project, e.g. "Teazzi - Ciputra Mall Jakarta - Tea Shop in KAIU Veneer". */
export const projectTitle = (project, lang = 'en') => {
  const room = (lang === 'id' && project.idRoom) || project.room;
  return lang === 'id'
    ? `${project.title} - ${room} dengan Veneer ${TITLE_SUFFIX}`
    : `${project.title} - ${room} in ${TITLE_SUFFIX} Veneer`;
};

/** Every page the sitemap should list, in the order a visitor would meet them. */
export const sitemapPaths = (products, projects) => [
  ...STATIC_PATHS,
  ...WOOD_TYPES.map((w) => `/veneer/${w.id}`),
  ...projects.map((p) => `/projects/${p.id}`),
  ...products.map((p) => `/products/${p.id}`),
];

/**
 * The two languages each have their own address: English at the root, the
 * same page in Indonesian under /id. A search engine can only rank what has
 * an address, so a language chosen by a switch alone is invisible to anyone
 * searching in it.
 */
export const LANG_PREFIX = { en: '', id: '/id' };

export const langFromPath = (pathname) =>
  pathname === '/id' || pathname.startsWith('/id/') ? 'id' : 'en';

/** `/id/products/x` -> `/products/x`; `/id` -> `/`. */
export const withoutLang = (pathname) =>
  langFromPath(pathname) === 'id' ? pathname.slice(3) || '/' : pathname;

/** `/products/x` and 'id' -> `/id/products/x`; `/` and 'id' -> `/id`. */
export const pathInLang = (route, lang) =>
  LANG_PREFIX[lang] + (route === '/' && LANG_PREFIX[lang] ? '' : route);
