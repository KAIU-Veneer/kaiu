import React from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../LanguageContext.jsx';
import { WOOD_TYPES, woodLabel } from '../woodTypes.js';
import './WoodLinks.css';

/** A row of links to the wood pages, shared by every page that offers them. */
export default function WoodLinks({ except }) {
  const { lang } = useLanguage();
  return (
    <ul className="wood-links">
      {WOOD_TYPES.filter((wood) => wood.id !== except).map((wood) => (
        <li key={wood.id}><Link to={`/veneer/${wood.id}`}>{woodLabel(wood, lang)}</Link></li>
      ))}
    </ul>
  );
}
