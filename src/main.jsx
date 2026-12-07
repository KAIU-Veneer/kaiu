import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { isAdminPath } from './adminPath.js';
import { LanguageProvider, useLanguage } from './LanguageContext.jsx';
import { LANG_PREFIX } from './siteMeta.js';

// Under /id every route and link is written as if at the root and the router
// adds the prefix. It restarts when the language changes, since a router's
// basename is fixed for as long as it runs. useTransitions={false}: a new page
// replaces the old one at once (blank while its code arrives), instead of the
// old page staying up until then.
function LanguageRouter({ children }) {
  const { lang } = useLanguage();
  return (
    <BrowserRouter key={lang} basename={LANG_PREFIX[lang] || undefined} useTransitions={false}>
      {children}
    </BrowserRouter>
  );
}

const root = ReactDOM.createRoot(document.getElementById('root'));

// The build gives the admin page its own HTML file with this marker (see
// adminShell in scripts/lib/prerenderHtml.mjs), so this script, which every
// visitor downloads, does not have to name the admin's address. The dev server
// has no such file; there the address is checked, and the build drops that part.
const isAdminPage =
  document.querySelector('meta[name="kaiu-page"][content="admin"]') !== null ||
  (import.meta.env.DEV && isAdminPath(window.location.pathname));

if (isAdminPage) {
  // The admin page (/studio, see src/studio/). It is its own page rather than a
  // route inside <App>: it has no header, footer or WhatsApp button, its own
  // language (which must not be moved to /id by the public site's language
  // rules) and no analytics. It is fetched only here, so a visitor to the
  // public site never downloads any of it.
  import('./studio/Studio.jsx').then(({ default: Studio }) => {
    root.render(
      <React.StrictMode>
        <Studio />
      </React.StrictMode>
    );
  });
} else {
  root.render(
    <React.StrictMode>
      <LanguageProvider>
        <LanguageRouter>
          <App />
        </LanguageRouter>
      </LanguageProvider>
    </React.StrictMode>
  );
}
