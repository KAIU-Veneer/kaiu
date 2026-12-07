// The setup half of Google's gtag.js snippet (measurement ID G-21Y826VE3D).
// Kept out of index.html so the Content-Security-Policy can keep refusing
// inline script. The loader itself is the <script async> tag in index.html.
window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }

// The admin page (/studio, see src/adminPath.js) is not counted: what staff do
// there must not appear in Analytics. Nothing is configured there and the
// opt-out flag stops the loader sending anything. On the live site the page's
// Content-Security-Policy (vercel.json) also blocks the loader itself.
if (/^\/studio(\/|$)/.test(window.location.pathname)) {
  window['ga-disable-G-21Y826VE3D'] = true;
} else {
  gtag('js', new Date());
  gtag('config', 'G-21Y826VE3D');
}
