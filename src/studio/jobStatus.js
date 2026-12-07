/**
 * Turns the status.json the publish workflow writes into what the page shows.
 *
 * The file (documented at the top of .github/workflows/publish-product.yml):
 *   state        'queued' | 'processing' | 'success' | 'failed'
 *   productUrl   '/products/<id>', or null (after a delete)
 *   messageEn / messageId   plain-language text, one problem per line
 *   errors       [{ field, en, id }]
 *   updatedAt    ISO time of the last write
 *
 * A run that dies before it can write anything leaves the file at 'queued' or
 * 'processing' for ever, so age counts: 'processing' for more than 40 minutes
 * (a run times out after 30) or 'queued' for more than 3 hours (runs wait
 * their turn, but not that long) is treated as failed.
 */

export const STALE_PROCESSING_MS = 40 * 60 * 1000;
export const STALE_QUEUED_MS = 3 * 60 * 60 * 1000;

/** How often the page asks for the status. */
export const POLL_MS = 5000;

/** After this long with no verdict the page stops polling and treats the job as lost (a day). */
export const GIVE_UP_MS = 24 * 60 * 60 * 1000;

/**
 * { step, stale } for a status document.
 *
 *   step 'waiting'     the workflow has been asked but has not started
 *        'processing'  it is working
 *        'live'        done: the change is saved
 *        'failed'      nothing was changed
 *   stale              true when 'failed' is only because the file stopped changing
 */
export function interpretStatus(status, now = Date.now()) {
  const state = status?.state;
  if (state === 'success') return { step: 'live', stale: false };
  if (state === 'failed') return { step: 'failed', stale: false };

  const updated = Date.parse(status?.updatedAt);
  const age = Number.isNaN(updated) ? 0 : Math.max(0, now - updated);
  if (state === 'processing') {
    return age > STALE_PROCESSING_MS ? { step: 'failed', stale: true } : { step: 'processing', stale: false };
  }
  if (state === 'queued') {
    return age > STALE_QUEUED_MS ? { step: 'failed', stale: true } : { step: 'waiting', stale: false };
  }
  // A state this page does not know: do not guess "done".
  return { step: 'waiting', stale: false };
}

/** The ordered steps the status screen shows. A job with no photos has no "uploading" step. */
export const stepsFor = (hadFiles) => (hadFiles ? ['uploading', 'waiting', 'processing', 'live'] : ['waiting', 'processing', 'live']);

/** Which step is current while the photos are still going up (before the server has any status). */
export const PRE_STATUS_STEP = 'uploading';

/** True once the job has a verdict, so polling can stop. */
export const isFinished = (step) => step === 'live' || step === 'failed';

/**
 * The failure text for the current language: the workflow's own message if it
 * wrote one, otherwise a standard one. `texts` is { en, id } of the fallback.
 */
export function failureMessage(status, lang, fallback) {
  const own = lang === 'id' ? status?.messageId : status?.messageEn;
  return (typeof own === 'string' && own.trim()) || fallback;
}
