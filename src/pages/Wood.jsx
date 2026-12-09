import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { pillClass } from '../components/Shared.jsx';
import WoodLinks from '../components/WoodLinks.jsx';
import { PRODUCTS, PROJECTS, DEFAULT_DIMENSION } from '../data.js';
import { cardSwatch, IMAGE_SIZES } from '../imageSrc.js';
import { useLanguage } from '../LanguageContext.jsx';
import { shortProductName } from '../siteMeta.js';
import useDocumentMeta from '../useDocumentMeta.js';
import { WOOD_TYPES, productsOfWood, woodCopy, woodLabel } from '../woodTypes.js';
import NotFound from './NotFound.jsx';
import './Products.css';
import './Wood.css';

function WoodPage({ wood }) {
  const { t, lang } = useLanguage();
  const products = productsOfWood(PRODUCTS, wood.id);
  const copy = woodCopy(wood, products.length, lang);
  const projects = PROJECTS.filter((project) =>
    project.veneers?.some((id) => products.some((p) => p.id === id))
  );

  useDocumentMeta({
    title: copy.title,
    description: copy.description,
    breadcrumbs: [
      [t.productDetail.home, '/'],
      [t.products.title, '/products'],
      [woodLabel(wood, lang), `/veneer/${wood.id}`],
    ],
  });

  return (
    <div>
      <div className="products-header page-section-head">
        <h1>{copy.heading}</h1>
        <p className="wood-intro">{copy.intro}</p>
        <div className="wood-actions">
          <Link to="/contact" className={pillClass()}>{t.wood.sample}</Link>
          <Link to="/products" className={pillClass('outline')}>{t.wood.all}</Link>
        </div>
      </div>

      <div className="page-section-body">
        <div className="product-grid">
          {products.map((p) => (
            <Link key={p.id} to={`/products/${p.id}`} className="product-card">
              <img {...cardSwatch(p.image)} sizes={IMAGE_SIZES.cardSwatch}
                   className="swatch" alt={woodAlt(p, lang)} loading="lazy" decoding="async" />
              <h2 className="product-card-name">{shortProductName(p)}</h2>
              <span className="product-collection-label">{p.collectionLabel.toUpperCase()} · {(p.dimension || DEFAULT_DIMENSION).split(' x ').slice(0, 2).join(' × ')}</span>
            </Link>
          ))}
        </div>

        <section className="wood-block">
          <h2>{t.wood.aboutTitle}</h2>
          <p>{t.about.materialP1}</p>
          <p>{t.about.materialP2}</p>
        </section>

        {projects.length > 0 && (
          <section className="wood-block">
            <h2>{t.wood.projects}</h2>
            <ul className="wood-links">
              {projects.map((project) => (
                <li key={project.id}><Link to={`/projects/${project.id}`}>{project.title}</Link></li>
              ))}
            </ul>
          </section>
        )}

        <section className="wood-block">
          <h2>{t.wood.others}</h2>
          <WoodLinks except={wood.id} />
        </section>
      </div>
    </div>
  );
}

const woodAlt = (product, lang) =>
  lang === 'id' ? `Veneer ${product.name}` : `${product.name} veneer`;

export default function Wood() {
  const { type } = useParams();
  const wood = WOOD_TYPES.find((w) => w.id === type);
  return wood ? <WoodPage wood={wood} /> : <NotFound />;
}
