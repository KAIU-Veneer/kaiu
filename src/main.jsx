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

if (isAdminPath(window.location.pathname)) {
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
