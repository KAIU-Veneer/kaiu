/**
 * The wood pages at /veneer/<id>: one each for the names buyers search by.
 *
 * Plain JavaScript with no JSX, because the sitemap and prerender scripts
 * import it from Node.
 *
 * A veneer belongs to a wood by its name, not by the `species` field in
 * data.js, which is unverified and not shown on the site. The wording below
 * therefore describes the look a veneer is sold as and claims no species.
 */
export const WOOD_TYPES = [
  { id: 'oak', en: 'oak', idName: 'oak' },
  { id: 'walnut', en: 'walnut', idName: 'walnut' },
  { id: 'ash', en: 'ash', idName: 'ash' },
  { id: 'ebony', en: 'ebony', idName: 'eboni' },
  { id: 'teak', en: 'teak', idName: 'jati' },
];

const capital = (s) => s[0].toUpperCase() + s.slice(1);

/**
 * The last wood named wins: "Light Ash Oak" is an oak in an ash colour, and
 * "Oak Burl" is an oak with a burl figure.
 */
export function woodTypeOf(product) {
  const words = product.name.toLowerCase().split(/[^a-z]+/);
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const found = WOOD_TYPES.find((w) => w.id === words[i]);
    if (found) return found;
  }
  return null;
}

export const productsOfWood = (products, woodId) =>
  products.filter((p) => woodTypeOf(p)?.id === woodId);

/** "Oak veneer" / "Veneer jati" */
export const woodLabel = (wood, lang = 'en') =>
  lang === 'id' ? `Veneer ${wood.idName}` : `${capital(wood.en)} veneer`;

/** The page's heading, title, description and opening paragraph. */
export function woodCopy(wood, count, lang = 'en') {
  if (lang === 'id') {
    const name = capital(wood.idName);
    const also = wood.id === 'teak' ? ' (teak)' : wood.id === 'ebony' ? ' (ebony)' : '';
    return {
      heading: `Veneer kayu ${wood.idName}${also}`,
      title: `Jual Veneer ${name} Jakarta - ${count} Pilihan - KAIU`,
      description: `Jual veneer kayu ${wood.idName}${also} di Jakarta: ${count} pilihan dari KAIU, bisa dipres ke panel HMR atau plywood dan difinishing. Minta sampel.`,
      intro: `KAIU memasok ${count} veneer ${wood.idName} untuk arsitek, desainer interior, produsen furnitur, dan pemilik rumah. Tersedia sebagai lembaran, atau sudah dipres pada HMR atau plywood dan difinishing di workshop kami.`,
    };
  }
  return {
    heading: `${capital(wood.en)} veneer`,
    title: `${capital(wood.en)} Veneer Supplier in Jakarta - ${count} Options - KAIU`,
    description: `${count} ${wood.en} veneers from KAIU in Jakarta, supplied as sheets or pressed onto HMR or plywood and finished. Request a sample.`,
    intro: `KAIU supplies ${count} ${wood.en} veneers to architects, interior designers, furniture makers and homeowners. Take them as sheets, or pressed onto HMR or plywood and finished in our workshop.`,
  };
}
