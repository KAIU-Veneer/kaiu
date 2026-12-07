import { createContext, useContext, useEffect } from 'react';

/**
 * What every admin screen needs: the page language and its words (t), the API
 * client, who is signed in, and `announce`, which says something to screen
 * readers without moving focus. Provided once by Studio.jsx.
 */
export const StudioContext = createContext(null);

export function useStudio() {
  const value = useContext(StudioContext);
  if (!value) throw new Error('useStudio must be used inside <Studio>');
  return value;
}

/**
 * The page's <head> while the admin is open: a plain title and a
 * noindex, nofollow tag. The page shell (index.html) is shared with the public
 * site, so the public site's canonical link, description, social card and
 * structured data are removed too: nothing about the public home page should
 * be claimed by /studio.
 */
export function useStudioHead(title, lang) {
  useEffect(() => {
    document.title = title;
    document.documentElement.lang = lang;
  }, [title, lang]);

  useEffect(() => {
    let robots = document.head.querySelector('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.setAttribute('name', 'robots');
      document.head.appendChild(robots);
    }
    robots.setAttribute('content', 'noindex, nofollow');
    document.head
      .querySelectorAll('link[rel="canonical"], link[rel="alternate"], meta[name="description"], meta[property^="og:"], meta[name^="twitter:"], script[type="application/ld+json"]')
      .forEach((el) => el.remove());
  }, []);
}
