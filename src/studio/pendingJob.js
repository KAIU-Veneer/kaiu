/**
 * Remembers the update that is being published, in the browser's localStorage,
 * so closing the tab (or the laptop) does not lose track of it: opening
 * /studio again goes back to its progress screen.
 *
 * Saved when the server has accepted the job, cleared as soon as the page has
 * seen its verdict (Live or failed). Only the job's id and a few words about
 * it are kept: no email, no photographs. A record older than a day, or one
 * that does not look right, is ignored.
 *
 * The storage is passed in so the tests can use a plain object.
 */

export const PENDING_KEY = 'kaiu-studio-job';
export const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACTIONS = ['create', 'update', 'hide', 'unhide', 'delete'];

/** What is stored: { jobId, action, name, id, hadFiles, at }. */
export function savePending(storage, job, now = Date.now()) {
  try {
    storage.setItem(PENDING_KEY, JSON.stringify({
      jobId: job.jobId,
      action: job.action,
      name: String(job.name || '').slice(0, 100),
      id: String(job.id || '').slice(0, 100),
      hadFiles: Boolean(job.hadFiles),
      at: now,
    }));
  } catch {
    // Private browsing or a full disk: the page still works, it just cannot resume.
  }
}

/** The saved job, or null when there is none, it is too old or it is malformed. */
export function loadPending(storage, now = Date.now()) {
  let raw;
  try {
    raw = storage.getItem(PENDING_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const job = JSON.parse(raw);
    const fine =
      job && typeof job === 'object' &&
      typeof job.jobId === 'string' && JOB_ID.test(job.jobId) &&
      ACTIONS.includes(job.action) &&
      typeof job.at === 'number' && now - job.at >= -60_000 && now - job.at < PENDING_MAX_AGE_MS;
    if (!fine) {
      clearPending(storage);
      return null;
    }
    return {
      jobId: job.jobId,
      action: job.action,
      name: typeof job.name === 'string' ? job.name : '',
      id: typeof job.id === 'string' ? job.id : '',
      hadFiles: Boolean(job.hadFiles),
      at: job.at,
    };
  } catch {
    clearPending(storage);
    return null;
  }
}

export function clearPending(storage) {
  try {
    storage.removeItem(PENDING_KEY);
  } catch {
    // Nothing to do.
  }
}

/* ---- the half-typed form, kept across a sign-in --------------------------- */

export const DRAFT_KEY = 'kaiu-studio-draft';
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/**
 * What was typed in the product form (text only: photos cannot be kept), saved
 * when the session ends so signing in again does not cost the person their
 * work. `key` is 'new' or the product's id.
 */
export function saveDraft(storage, key, form, now = Date.now()) {
  try {
    storage.setItem(DRAFT_KEY, JSON.stringify({ key, form, at: now }));
  } catch {
    // Not fatal.
  }
}

export function loadDraft(storage, key, now = Date.now()) {
  try {
    const draft = JSON.parse(storage.getItem(DRAFT_KEY) || 'null');
    if (!draft || draft.key !== key || typeof draft.form !== 'object' || !draft.form) return null;
    if (typeof draft.at !== 'number' || now - draft.at > DRAFT_MAX_AGE_MS) return null;
    return draft.form;
  } catch {
    return null;
  }
}

export function clearDraft(storage) {
  try {
    storage.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to do.
  }
}
