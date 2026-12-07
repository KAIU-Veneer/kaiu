import BrandLogo from '../components/BrandLogo.jsx';
import { LOGIN_URL } from './studioApi.js';
import { useStudio } from './StudioContext.jsx';

/**
 * The first screen for anyone who is not signed in: the logo, one button and a
 * line on who to ask for access. `error` is one of the three values the
 * sign-in redirect can bring back (?error=not_allowed, login_failed,
 * server_error), or 'check' when the page could not even ask who is signed in.
 */
export default function SignIn({ error, onRetry }) {
  const { t } = useStudio();
  const message = error === 'check' ? t.signIn.checkError : error ? t.signIn.errors[error] : null;

  return (
    <div className="st-signin">
      <div className="st-signin-logo"><BrandLogo /></div>
      <h1>{t.signIn.title}</h1>
      <p className="st-lede">{t.signIn.intro}</p>

      {message && (
        <p className="st-notice st-notice-error" role="alert">{message}</p>
      )}

      {/* A normal link: Google's sign-in is a whole-page trip, not a fetch. */}
      <a className="st-btn st-btn-primary st-btn-large" href={LOGIN_URL}>
        <GoogleMark />
        {t.signIn.button}
      </a>
      {error === 'check' && (
        <button type="button" className="st-btn st-btn-quiet" onClick={onRetry}>{t.common.tryAgain}</button>
      )}

      <p className="st-help">{t.signIn.help}</p>
    </div>
  );
}

/** A plain "G" badge: the button says what it does in words, the mark only helps the eye find it. */
function GoogleMark() {
  return <span className="st-google" aria-hidden="true">G</span>;
}
