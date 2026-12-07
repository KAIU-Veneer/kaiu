import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BrandLogo from '../components/BrandLogo.jsx';
import { ADMIN_PATH } from '../adminPath.js';
import Dialog from './Dialog.jsx';
import JobScreen from './JobScreen.jsx';
import ProductForm from './ProductForm.jsx';
import ProductList from './ProductList.jsx';
import SignIn from './SignIn.jsx';
import { LOGIN_URL, createApi, loginErrorFromUrl } from './studioApi.js';
import { StudioContext, useStudio, useStudioHead } from './StudioContext.jsx';
import { LANGS, apiErrorText, loadLang, saveLang, textFor } from './studioText.js';
import { loadPending } from './pendingJob.js';
import { newJobId, runPublish } from './publishRunner.js';
import { upload } from '@vercel/blob/client';
import './Studio.css';

/**
 * The admin page (/studio): sign in, the list of veneers, the add / edit form,
 * and the progress screen. This file is the frame around them and owns what
 * they share: the language, the signed-in person, the catalogue, and the
 * "you have been signed out" notice.
 *
 * It is loaded only when the address is /studio (src/main.jsx), so none of
 * this reaches a visitor to the public site. README.md ("The admin page")
 * describes it for whoever looks after it next.
 */
export default function Studio() {
  const [lang, setLangState] = useState(() => loadLang(localStorage));
  const t = textFor(lang);
  const tRef = useRef(t);
  tRef.current = t;
  const setLang = (next) => { saveLang(localStorage, next); setLangState(next); };
  useStudioHead(t.pageTitle, lang);

  // Who is signed in. 'checking' until the first answer; the sign-in error (if the
  // redirect brought one) is read once and removed from the address.
  const [auth, setAuth] = useState({ status: 'checking', user: null });
  const [loginError, setLoginError] = useState(() => loginErrorFromUrl(window.location.search));
  const [sessionLost, setSessionLost] = useState(false);
  const authRef = useRef(auth);
  authRef.current = auth;

  const api = useMemo(
    () => createApi({ onSignedOut: () => { if (authRef.current.status === 'in') setSessionLost(true); } }),
    []
  );

  const [announcement, setAnnouncement] = useState('');
  const announce = useCallback((message) => {
    setAnnouncement('');
    setTimeout(() => setAnnouncement(message), 50);
  }, []);

  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, '', ADMIN_PATH);
  }, []);

  // `quiet` is for "I have signed in again": a failed check then changes nothing on screen
  // (the form underneath must stay exactly as it is) and only reports false.
  const checkSession = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setAuth((a) => (a.status === 'in' ? a : { status: 'checking', user: null }));
    try {
      const me = await api.get('me');
      setAuth({ status: 'in', user: { email: me.email, name: me.name } });
      return true;
    } catch (error) {
      if (quiet) return false;
      if (error.code === 'not_signed_in') setAuth({ status: 'out', user: null });
      else setAuth({ status: 'error', user: null });
      return false;
    }
  }, [api]);
  useEffect(() => { checkSession(); }, [checkSession]);

  // ---- the catalogue, the same for every screen ---------------------------
  const [catalogue, setCatalogue] = useState({ status: 'idle', products: [], photos: {} });
  const loadCatalogue = useCallback(async () => {
    setCatalogue((c) => ({ ...c, status: 'loading' }));
    try {
      const data = await api.get('products');
      setCatalogue({ status: 'ready', products: data.products, photos: data.photos || {} });
    } catch (error) {
      if (error.code === 'not_signed_in') return setCatalogue((c) => ({ ...c, status: 'idle' }));
      setCatalogue((c) => ({ ...c, status: 'error', errorText: apiErrorText(tRef.current, error) }));
    }
  }, [api]);

  // ---- which screen ---------------------------------------------------------
  const [view, setView] = useState({ name: 'list' });
  const [pending, setPending] = useState(null);

  // On sign-in: an update started earlier (and not finished) is picked up again.
  const resumedOnce = useRef(false);
  useEffect(() => {
    if (auth.status !== 'in' || resumedOnce.current) return;
    resumedOnce.current = true;
    const saved = loadPending(localStorage);
    if (saved) {
      setPending(saved);
      setView({ name: 'job', job: { ...saved, startedAt: saved.at, items: [] }, resumed: true });
    }
  }, [auth.status]);

  useEffect(() => {
    if (auth.status === 'in' && view.name === 'list') loadCatalogue();
  }, [auth.status, view.name, loadCatalogue]);

  const toList = () => { setPending(loadPending(localStorage)); setView({ name: 'list' }); };

  /** Hide, unhide and delete: no form, no photos, straight to the progress screen. */
  const runSimple = (action, product) => {
    const jobId = newJobId();
    const plan = { jobId, action, product: { id: product.id }, items: [] };
    setView({
      name: 'job',
      job: { jobId, action, name: product.name, id: product.id, hadFiles: false, items: [], startedAt: Date.now() },
      run: (callbacks) => runPublish({ api, plan, upload, ...callbacks }),
    });
  };

  const signOut = async () => {
    try { await api.post('logout'); } catch { /* the cookie is cleared by the server; either way this tab is done */ }
    setAuth({ status: 'out', user: null });
    setView({ name: 'list' });
    setCatalogue({ status: 'idle', products: [], photos: {} });
    resumedOnce.current = false;
  };

  const context = { t, lang, api, user: auth.user, announce };

  let body;
  if (auth.status === 'checking') {
    body = <p className="st-center st-muted" role="status">{t.signIn.checking}</p>;
  } else if (auth.status !== 'in') {
    body = <SignIn error={auth.status === 'error' ? 'check' : loginError} onRetry={() => checkSession()} />;
  } else if (view.name === 'form') {
    body = (
      <ProductForm
        key={`${view.mode}-${view.product?.id || 'new'}`}
        mode={view.mode}
        product={view.product}
        catalogue={catalogue}
        onBackToList={toList}
        onFinished={(outcome) => { if (outcome.step === 'live') loadCatalogue(); setPending(null); }}
      />
    );
  } else if (view.name === 'job') {
    body = (
      <JobScreen
        key={view.job.jobId}
        job={view.job}
        run={view.run}
        resumed={view.resumed}
        onBackToList={toList}
        onFinished={(outcome) => { if (outcome.step === 'live') loadCatalogue(); setPending(null); }}
      />
    );
  } else {
    body = (
      <ProductList
        catalogue={catalogue}
        pending={pending}
        onReload={loadCatalogue}
        onAdd={() => setView({ name: 'form', mode: 'create' })}
        onEdit={(product) => setView({ name: 'form', mode: 'update', product })}
        onRunSimple={runSimple}
        onViewPending={() => setView({ name: 'job', job: { ...pending, startedAt: pending.at, items: [] }, resumed: true })}
      />
    );
  }

  return (
    <StudioContext.Provider value={context}>
      <div className="studio">
        <a className="st-skip" href="#st-main">{t.common.skip}</a>
        <header className="st-header">
          <div className="st-header-brand">
            <BrandLogo />
            <span className="st-appname">{t.appName}</span>
          </div>
          <div className="st-header-tools">
            <div className="st-lang" role="group" aria-label={t.common.language}>
              {LANGS.map((code) => (
                <button key={code} type="button" lang={code} aria-pressed={lang === code} onClick={() => setLang(code)}>
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
            {auth.status === 'in' && (
              <div className="st-user">
                <span className="st-user-email" title={auth.user.email}>
                  <span className="st-sr-only">{t.common.signedInAs} </span>{auth.user.email}
                </span>
                <button type="button" className="st-btn st-btn-light" onClick={signOut}>{t.common.signOut}</button>
              </div>
            )}
          </div>
        </header>

        <main id="st-main" className="st-main" tabIndex={-1}>{body}</main>

        <div className="st-sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>

        {sessionLost && (
          <SignedOutNotice
            onContinue={async () => {
              const back = await checkSession({ quiet: true });
              if (back) setSessionLost(false);
              return back;
            }}
          />
        )}
      </div>
    </StudioContext.Provider>
  );
}

/**
 * "You've been signed out": shown over the screen, which stays as it is
 * underneath, so nothing typed is lost. Signing in again opens a second tab
 * (a whole-page trip to Google would throw the form away); coming back and
 * pressing the button carries on where the person was.
 */
function SignedOutNotice({ onContinue }) {
  const { t } = useStudio();
  const [stillOut, setStillOut] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog labelledBy="st-lost-title" dismissable={false} tone="danger">
      <h2 id="st-lost-title">{t.sessionLost.title}</h2>
      <p>{t.sessionLost.body}</p>
      {stillOut && <p className="st-notice st-notice-error" role="alert">{t.sessionLost.stillOut}</p>}
      <div className="st-dialog-actions st-dialog-stack">
        <a className="st-btn st-btn-primary" href={LOGIN_URL} target="_blank" rel="noopener">{t.sessionLost.signInAgain}</a>
        <button
          type="button"
          className="st-btn st-btn-quiet"
          disabled={busy}
          onClick={async () => { setBusy(true); const back = await onContinue(); setBusy(false); setStillOut(!back); }}
        >
          {t.sessionLost.done}
        </button>
      </div>
    </Dialog>
  );
}
