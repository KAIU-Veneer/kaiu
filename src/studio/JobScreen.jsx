import { useEffect, useRef, useState } from 'react';
import {
  GIVE_UP_MS,
  POLL_MS,
  failureMessage,
  interpretStatus,
  isFinished,
  stepsFor,
} from './jobStatus.js';
import { clearPending, savePending } from './pendingJob.js';
import { UploadFailed } from './publishRunner.js';
import { apiErrorText, fill } from './studioText.js';
import { useStudio } from './StudioContext.jsx';

/**
 * The progress screen after Publish: Uploading -> Waiting -> Processing -> Live.
 *
 * It is used three ways:
 *   - a new update from the form: `run` uploads the photos and sends the
 *     publish request; then the page polls the job's status every 5 seconds;
 *   - hide / unhide / delete: the same, with no photos;
 *   - an update found in localStorage after the browser was closed: no `run`,
 *     it goes straight to polling.
 *
 * `job` = { jobId, action, name, id, hadFiles, items } (items = the photos
 * being uploaded, for the progress bars). When the update has a verdict the
 * saved record is cleared. A failed update says so and "Nothing on the
 * website was changed."; a refused form (422) goes back to the form with the
 * server's messages via onRefused.
 */
export default function JobScreen({ job, run, resumed, onBackToList, onBackToEdit, onRefused, onFinished }) {
  const { t, lang, api } = useStudio();
  const [phase, setPhase] = useState(run ? 'uploading' : 'polling'); // uploading | submitting | polling
  const [progress, setProgress] = useState({});
  const [status, setStatus] = useState(null);
  const [result, setResult] = useState(null); // { step: 'live' | 'failed', stale, localMessage }
  const [connection, setConnection] = useState(false);
  const started = useRef(false);
  const alive = useRef(true);
  const timer = useRef(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; clearTimeout(timer.current); };
  }, []);

  const finish = (outcome) => {
    clearPending(localStorage);
    clearTimeout(timer.current);
    if (!alive.current) return;
    setResult(outcome);
    onFinished?.(outcome);
  };

  // Poll until there is a verdict.
  const poll = () => {
    let missing = 0;
    const tick = async () => {
      if (!alive.current) return;
      try {
        const { status: doc } = await api.get('status', { jobId: job.jobId });
        if (!alive.current) return;
        missing = 0;
        setConnection(false);
        setStatus(doc);
        const verdict = interpretStatus(doc, Date.now());
        if (isFinished(verdict.step)) return finish({ step: verdict.step, stale: verdict.stale, status: doc });
      } catch (error) {
        if (!alive.current) return;
        if (error.code === 'not_found') {
          missing += 1;
          if (missing >= 6) return finish({ step: 'failed', lost: true });
        } else setConnection(true);
      }
      if (Date.now() - (job.startedAt || Date.now()) > GIVE_UP_MS) return finish({ step: 'failed', lost: true });
      timer.current = setTimeout(tick, POLL_MS);
    };
    tick();
  };

  // Start once. (React runs effects twice in development: the ref makes that harmless.)
  const begin = async () => {
    if (run) {
      try {
        await run({
          onPhase: (next) => alive.current && setPhase(next),
          onProgress: (key, state) => alive.current && setProgress((prev) => ({ ...prev, [key]: state })),
        });
      } catch (error) {
        if (!alive.current) return;
        if (error?.status === 422 && error.errors) return onRefused?.(error);
        return setResult({ step: 'failed', local: true, error });
      }
      savePending(localStorage, job);
      if (!alive.current) return;
    }
    setPhase('polling');
    poll();
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    begin();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the page while photos are still going up would lose the update.
  useEffect(() => {
    if (phase !== 'uploading' && phase !== 'submitting') return undefined;
    if (result) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = t.job.leaveWarning; return t.job.leaveWarning; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [phase, result, t]);

  const retry = () => {
    setResult(null);
    setProgress({});
    setPhase('uploading');
    started.current = true;
    begin();
  };

  // ---- what to show -----------------------------------------------------
  const steps = stepsFor(job.hadFiles);
  let current;
  if (result?.step === 'live') current = 'live';
  else if (phase === 'uploading' || phase === 'submitting') current = job.hadFiles ? 'uploading' : 'waiting';
  else {
    const verdict = status ? interpretStatus(status, Date.now()) : { step: 'waiting' };
    current = verdict.step === 'failed' ? 'processing' : verdict.step;
  }
  const currentIndex = Math.max(0, steps.indexOf(current));
  const failed = result?.step === 'failed';
  const live = result?.step === 'live';
  const titleKey = { create: 'titleCreate', update: 'titleUpdate', hide: 'titleHide', unhide: 'titleUnhide', delete: 'titleDelete' }[job.action];

  return (
    <section className="st-section st-job" aria-labelledby="st-job-title">
      <h1 id="st-job-title">{fill(t.job[titleKey], { name: job.name })}</h1>
      {resumed && !result && <p className="st-notice st-notice-info">{t.job.resumed}</p>}

      <ol className="st-steps" aria-label={t.job.stepsLabel}>
        {steps.map((step, i) => {
          const state = failed ? (i < currentIndex ? 'done' : i === currentIndex ? 'failed' : 'todo') : live || i < currentIndex ? 'done' : i === currentIndex ? 'current' : 'todo';
          return (
            <li key={step} className={`st-step is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="st-step-mark" aria-hidden="true">{state === 'done' ? '✓' : state === 'failed' ? '!' : i + 1}</span>
              <span className="st-step-label">{t.job.steps[step]}</span>
            </li>
          );
        })}
      </ol>

      {!result && (
        <p className="st-step-hint" role="status">
          {phase === 'submitting' ? t.job.submitting : t.job.stepHint[current]}
        </p>
      )}

      {(phase === 'uploading' || phase === 'submitting') && job.items?.length > 0 && !live && (
        <ul className="st-uploads" aria-label={t.job.steps.uploading}>
          {job.items.map((item) => (
            <UploadRow key={item.key} item={item} state={progress[item.key]} />
          ))}
        </ul>
      )}

      {connection && !result && <p className="st-notice st-notice-info" role="status">{t.job.connection}</p>}

      {live && (
        <div className="st-notice st-notice-success" role="status">
          <h2>{t.job.liveTitle}</h2>
          <p>{job.action === 'delete' ? t.job.liveDeleted : t.job.liveBody}</p>
        </div>
      )}

      {failed && (
        <div className="st-notice st-notice-error" role="alert">
          <h2>{t.job.failedTitle}</h2>
          <FailureText result={result} job={job} status={status} progress={progress} />
          <p><strong>{t.job.nothingChanged}</strong></p>
        </div>
      )}

      <div className="st-actions">
        {live && job.action !== 'delete' && (
          <a className="st-btn st-btn-primary" href={(result.status?.productUrl) || `/products/${job.id}`} target="_blank" rel="noopener">
            {t.job.viewProduct}
          </a>
        )}
        {failed && result.local && (
          <button type="button" className="st-btn st-btn-primary" onClick={retry}>{t.common.tryAgain}</button>
        )}
        {failed && onBackToEdit && (
          <button type="button" className="st-btn st-btn-quiet" onClick={onBackToEdit}>{t.job.backToEdit}</button>
        )}
        {(live || failed || phase === 'polling') && (
          <button type="button" className="st-btn st-btn-quiet" onClick={onBackToList}>{t.job.backToList}</button>
        )}
      </div>
    </section>
  );
}

/** One photo and its progress bar. */
function UploadRow({ item, state }) {
  const { t } = useStudio();
  const label = item.kind === 'render' ? fill(t.job.photoLabels.render, { n: item.number }) : t.job.photoLabels[item.kind];
  const phaseText = !state || state.phase === 'waiting' ? t.job.waitingFile
    : state.phase === 'preparing' ? t.job.preparing
    : state.phase === 'done' ? t.job.fileDone
    : state.phase === 'error' ? t.job.fileError
    : state.attempt > 1 ? `${t.job.retrying} ${fill(t.job.percent, { n: state.percent })}` : fill(t.job.percent, { n: state.percent });
  const value = state?.phase === 'done' ? 100 : state?.percent || 0;
  return (
    <li className={`st-upload${state?.phase === 'error' ? ' is-error' : ''}`}>
      <span className="st-upload-label">{label}</span>
      <progress className="st-progress" max="100" value={value} aria-label={label} />
      <span className="st-upload-state">{phaseText}</span>
    </li>
  );
}

/** The reason for a failure, from the most specific source: the workflow's message, the upload that failed, the API error. */
function FailureText({ result, job, status, progress }) {
  const { t, lang } = useStudio();
  if (result.local) {
    const error = result.error;
    if (error instanceof UploadFailed) {
      const item = job.items?.find((i) => i.key === error.key);
      const label = item
        ? (item.kind === 'render' ? fill(t.job.photoLabels.render, { n: item.number }) : t.job.photoLabels[item.kind])
        : error.key;
      return <p>{fill(t.job.uploadFailed, { label })}</p>;
    }
    return <p>{apiErrorText(t, error)}</p>;
  }
  if (result.lost) return <p>{t.job.lost}</p>;
  if (result.stale) return <p>{t.job.stale}</p>;
  const doc = result.status || status;
  const message = failureMessage(doc, lang, '');
  const lines = (message || t.job.genericFailure).split('\n').filter(Boolean);
  return <>{lines.map((line, i) => <p key={i}>{line}</p>)}</>;
}
