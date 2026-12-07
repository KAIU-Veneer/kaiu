import { useEffect, useMemo, useRef, useState } from 'react';
import { upload } from '@vercel/blob/client';
import { DEFAULT_DIMENSION } from '../data.js';
import { cardSwatch } from '../imageSrc.js';
import { COLLECTIONS, TONES, cleanText, collectionLabel, nameToId } from '../productSchema.js';
import { shortProductName } from '../siteMeta.js';
import { MAX_RENDERS } from '../uploadLimits.js';
import '../pages/Products.css';
import Dialog from './Dialog.jsx';
import JobScreen from './JobScreen.jsx';
import { HiResZone, RenderZone, SwatchZone } from './PhotoZones.jsx';
import {
  TEXT_PAIRS,
  addressFor,
  emptyForm,
  emptyPhotos,
  fieldMax,
  formFromProduct,
  hasNothingToPublish,
  nameLooksOff,
  photoErrors,
  photoRules,
  productFromForm,
  summarizeChanges,
  validateForm,
} from './formModel.js';
import { IMAGE_TYPES, inspectImage, problemText } from './imageChecks.js';
import { clearDraft, loadDraft, saveDraft } from './pendingJob.js';
import { newJobId, planUploads, runPublish } from './publishRunner.js';
import { shrinkRender } from './shrinkRender.js';
import { fill, pairText, pluralKey } from './studioText.js';
import { useStudio } from './StudioContext.jsx';

let nextEntryId = 1;
const sameFile = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** The room views the veneer will have after this update: the new ones, none (removed) or the existing ones. */
const roomCountAfter = (photos, existing) => (photos.renders.length || (photos.removeRenders ? 0 : existing?.roomViews || 0));

/**
 * Add or edit one veneer: the form, then a preview with a summary of what will
 * change, then the progress screen. All three live in this one component so
 * that going back from a failure finds the form exactly as it was left.
 *
 *   mode      'create' | 'update'
 *   product   the stored veneer (update only)
 *   catalogue every veneer, from the server, for the duplicate-name check
 */
export default function ProductForm({ mode, product, catalogue, onBackToList, onFinished }) {
  const { t, lang, announce, api } = useStudio();
  const apiRef = useRef(api);
  apiRef.current = api;
  const existing = catalogue.products || [];
  const existingPhotos = product ? catalogue.photos?.[product.id] : null;
  const draftKey = mode === 'update' ? product.id : 'new';

  const initialForm = useMemo(() => (mode === 'update' ? formFromProduct(product) : emptyForm()), [mode, product]);
  const [restored, setRestored] = useState(false);
  const [form, setForm] = useState(() => {
    const draft = loadDraft(sessionStorage, draftKey);
    if (draft) return { ...initialForm, ...draft, tones: Array.isArray(draft.tones) ? draft.tones : initialForm.tones };
    return initialForm;
  });
  useEffect(() => {
    // Only for the message: a draft was found when the form first opened.
    if (loadDraft(sessionStorage, draftKey)) setRestored(true);
  }, [draftKey]);

  const [photos, setPhotos] = useState(emptyPhotos);
  const [problems, setProblems] = useState({ swatch: [], hires: [], render: [] });
  const [touched, setTouched] = useState({});
  const [showAll, setShowAll] = useState(false);
  const [serverErrors, setServerErrors] = useState({});
  const [step, setStep] = useState('edit'); // edit | preview | job
  const [job, setJob] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const heading = useRef(null);

  // Everything a blob: preview URL points at is released when the form goes away.
  const urls = useRef(new Set());
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const makeUrl = (file) => { const u = URL.createObjectURL(file); urls.current.add(u); return u; };
  const freeUrl = (entry) => { if (entry) { URL.revokeObjectURL(entry.url); urls.current.delete(entry.url); } };

  // Move the screen reader to the new step's heading.
  useEffect(() => { heading.current?.focus(); window.scrollTo?.({ top: 0 }); }, [step]);

  // What was typed is kept for the length of the browser tab, so signing in again or a reload does not lose it.
  const dirtyText = JSON.stringify(form) !== JSON.stringify(initialForm);
  useEffect(() => {
    if (!dirtyText) return undefined;
    const timer = setTimeout(() => saveDraft(sessionStorage, draftKey, form), 400);
    return () => clearTimeout(timer);
  }, [form, dirtyText, draftKey]);
  const dirty = dirtyText || Boolean(photos.swatch || photos.hires || photos.renders.length || photos.removeRenders);

  // ---- checks --------------------------------------------------------------
  const rules = useMemo(() => photoRules(mode === 'update' ? product : null, existing), [mode, product, existing]);
  const errors = useMemo(
    () => ({
      ...validateForm(form, { mode, original: product, existing }),
      ...photoErrors({ mode, photos, original: product, allProducts: existing }),
    }),
    [form, mode, product, existing, photos]
  );
  const shownError = (field) => {
    const server = serverErrors[field];
    if (server) return pairText(server, lang);
    if ((showAll || touched[field]) && errors[field]) return pairText(errors[field], lang);
    return '';
  };

  const setField = (field, value) => {
    setForm((f) => ({ ...f, [field]: value }));
    if (serverErrors[field]) setServerErrors((e) => { const { [field]: _gone, ...rest } = e; return rest; });
  };
  const touch = (field) => setTouched((s) => (s[field] ? s : { ...s, [field]: true }));

  // ---- photos --------------------------------------------------------------
  async function addFiles(kind, files) {
    setChecking(true);
    const found = [];
    const accepted = [];
    const current = kind === 'render' ? [...photos.renders] : [];
    let room = MAX_RENDERS - current.length;
    let skipped = 0;
    try {
      for (const file of files) {
        if (kind === 'render' && current.concat(accepted).some((e) => sameFile(e.file, file))) continue;
        if (kind === 'render' && room <= 0) { skipped += 1; continue; }
        const { info, problem } = await inspectImage(kind, file);
        if (problem) { found.push({ file: file.name, problem }); continue; }
        accepted.push({ id: nextEntryId++, file, info, url: makeUrl(file) });
        room -= 1;
        if (kind !== 'render') break;
      }
    } finally {
      setChecking(false);
    }
    if (skipped) found.push({ file: '…', tooMany: skipped });
    setProblems((p) => ({ ...p, [kind]: found }));
    if (!accepted.length) {
      if (found.length) announce(t.form.fixErrors);
      return;
    }
    setPhotos((prev) => {
      if (kind === 'render') return { ...prev, renders: [...prev.renders, ...accepted], removeRenders: false };
      freeUrl(prev[kind === 'swatch' ? 'swatch' : 'hires']);
      return { ...prev, [kind === 'swatch' ? 'swatch' : 'hires']: accepted[0] };
    });
    setServerErrors((e) => { const next = { ...e }; delete next[kind === 'render' ? 'renders' : kind === 'swatch' ? 'swatch' : 'hires']; delete next.files; return next; });
  }
  const removeSingle = (kind) => { freeUrl(photos[kind]); setPhotos((p) => ({ ...p, [kind]: null })); setProblems((p) => ({ ...p, [kind]: [] })); };
  const removeRender = (i) => { freeUrl(photos.renders[i]); setPhotos((p) => ({ ...p, renders: p.renders.filter((_, n) => n !== i) })); };
  const moveRender = (i, delta) => setPhotos((p) => {
    const next = [...p.renders];
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    return { ...p, renders: next };
  });
  const reorderRender = (from, to) => setPhotos((p) => {
    const next = [...p.renders];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return { ...p, renders: next };
  });

  const problemList = (kind) =>
    problems[kind].map((p) => ({
      file: p.file,
      text: p.tooMany ? fill(t.images.tooMany, { count: MAX_RENDERS, extra: p.tooMany }) : problemText(p.problem, t.problems),
      tooMany: p.tooMany,
    }));
  // "N could not be added" has no file name to put in front of it.
  const zoneProblems = (kind) => problemList(kind).map((p) => (p.tooMany ? { file: '', text: p.text } : p));

  // ---- continue to the preview ---------------------------------------------
  const summary = useMemo(
    () => summarizeChanges({ mode, original: product, form, photos, existingPhotos }),
    [mode, product, form, photos, existingPhotos]
  );
  const errorFields = Object.keys(errors);

  function goPreview() {
    setShowAll(true);
    if (errorFields.length) {
      announce(t.form.fixErrors);
      // After React has drawn the messages, take the person to the first one.
      requestAnimationFrame(() => {
        const first = document.querySelector('.st-form [aria-invalid="true"], .st-form .st-error:not(:empty)');
        const control = first?.matches?.('input, select, textarea') ? first : first?.closest?.('.st-field, fieldset')?.querySelector?.('input, select, textarea, button');
        control?.focus?.();
        control?.scrollIntoView?.({ block: 'center' });
      });
      return;
    }
    setStep('preview');
  }

  // ---- publish -------------------------------------------------------------
  function publish() {
    const jobId = newJobId();
    const items = planUploads(photos);
    const body = productFromForm(form, { mode, original: product });
    const cache = {};
    const plan = { jobId, action: mode, product: body, items, removeRenders: photos.removeRenders, cache };
    const prepare = async (item) => {
      const { file, info } = item.entry;
      if (item.kind === 'render') return shrinkRender(file, info);
      return { file, mime: IMAGE_TYPES[info.type] };
    };
    setJob({
      job: {
        jobId,
        action: mode,
        name: mode === 'create' ? cleanText(form.name) : product.name,
        id: mode === 'create' ? nameToId(form.name) : product.id,
        hadFiles: items.length > 0,
        items: items.map(({ key, kind, number }) => ({ key, kind, number })),
        startedAt: Date.now(),
      },
      run: (callbacks) => runPublish({ api: apiRef.current, plan, upload, prepare, ...callbacks }),
    });
    setStep('job');
  }

  const leave = () => { clearDraft(sessionStorage); onBackToList(); };
  const tryLeave = () => (dirty ? setLeaving(true) : leave());

  // ---- screens -------------------------------------------------------------
  if (step === 'job' && job) {
    return (
      <JobScreen
        key={job.job.jobId}
        job={job.job}
        run={job.run}
        onBackToList={() => { clearDraft(sessionStorage); onBackToList(); }}
        onBackToEdit={() => setStep('edit')}
        onRefused={(error) => { setServerErrors(error.errors || {}); setShowAll(true); setStep('edit'); announce(t.apiErrors.validation_failed); }}
        onFinished={(outcome) => { if (outcome.step === 'live') clearDraft(sessionStorage); onFinished(outcome); }}
      />
    );
  }

  if (step === 'preview') {
    return (
      <PreviewStep
        mode={mode}
        product={product}
        form={form}
        photos={photos}
        existingPhotos={existingPhotos}
        summary={summary}
        headingRef={heading}
        onBack={() => setStep('edit')}
        onPublish={publish}
      />
    );
  }

  const title = mode === 'create' ? t.form.titleNew : fill(t.form.titleEdit, { name: product.name });
  const collection = form.collection;
  const nameError = shownError('name');
  const blockedSwatch = rules.swatchTakenBy ? fill(t.images.blockedSwatch, { owner: rules.swatchTakenBy }) : '';
  const blockedHires = rules.hiresTakenBy ? fill(t.images.blockedHires, { owner: rules.hiresTakenBy }) : '';
  const needSheet = mode === 'update' && rules.rendersNeedOwnSheet && !photos.hires ? fill(t.images.needOwnSheet, { sheet: rules.sheetOwnerBase }) : '';
  const summaryErrors = (showAll || Object.keys(serverErrors).length) ? Array.from(new Set([...errorFields.filter(() => showAll), ...Object.keys(serverErrors)])) : [];

  return (
    <section className="st-section st-form" aria-labelledby="st-form-title">
      <button type="button" className="st-link st-back" onClick={tryLeave}>← {t.form.backToList}</button>
      <h1 id="st-form-title" ref={heading} tabIndex={-1}>{title}</h1>

      {restored && (
        <p className="st-notice st-notice-info" role="status">
          {t.form.restored}{' '}
          <button type="button" className="st-link" onClick={() => { clearDraft(sessionStorage); setForm(initialForm); setRestored(false); }}>{t.form.discardDraft}</button>
        </p>
      )}

      {summaryErrors.length > 0 && (
        <div className="st-notice st-notice-error" role="alert">
          <p><strong>{t.form.fixErrors}</strong></p>
          <ul>
            {summaryErrors.map((field) => {
              const text = serverErrors[field] ? pairText(serverErrors[field], lang) : errors[field] ? pairText(errors[field], lang) : '';
              return text ? <li key={field}>{text}</li> : null;
            })}
          </ul>
        </div>
      )}
      {hasNothingToPublish(summary) && mode === 'update' && showAll && (
        <p className="st-notice st-notice-info" role="status">{t.form.nothingToPublish}</p>
      )}

      <form onSubmit={(e) => { e.preventDefault(); goPreview(); }} noValidate>
        {/* ---------------- the veneer ---------------- */}
        <fieldset className="st-card">
          <legend>{t.form.sectionDetails}</legend>

          <div className="st-field">
            <label htmlFor="st-f-name">{t.form.name} <Req t={t} /></label>
            <input
              id="st-f-name"
              value={form.name}
              readOnly={mode === 'update'}
              aria-readonly={mode === 'update'}
              maxLength={fieldMax('name') + 20}
              autoComplete="off"
              aria-invalid={Boolean(nameError)}
              aria-describedby="st-f-name-help st-f-name-error"
              className={mode === 'update' ? 'is-readonly' : ''}
              onChange={(e) => setField('name', e.target.value)}
              onBlur={() => touch('name')}
            />
            <p className="st-help" id="st-f-name-help">
              {mode === 'update' ? t.form.nameLocked : t.form.nameHelp}
            </p>
            {mode === 'create' && form.name.trim() && (
              <p className="st-help">{t.form.address}: <code>{addressFor(form.name) || '—'}</code></p>
            )}
            {mode === 'create' && nameLooksOff(form.name, collection) && !nameError && (
              <p className="st-hint">{fill(t.form.nameOff, { collection: collectionLabel(collection) })}</p>
            )}
            <Count t={t} value={form.name} max={fieldMax('name')} />
            <p className="st-error" id="st-f-name-error" aria-live="polite">{nameError}</p>
          </div>

          <div className="st-field">
            <label htmlFor="st-f-collection">{t.form.collection} <Req t={t} /></label>
            <select
              id="st-f-collection"
              value={form.collection}
              aria-invalid={Boolean(shownError('collection'))}
              aria-describedby="st-f-collection-error"
              onChange={(e) => setField('collection', e.target.value)}
              onBlur={() => touch('collection')}
            >
              <option value="">{t.form.collectionPick}</option>
              {COLLECTIONS.map((c) => <option key={c} value={c}>{collectionLabel(c)}</option>)}
            </select>
            <p className="st-error" id="st-f-collection-error" aria-live="polite">{shownError('collection')}</p>
          </div>

          <fieldset className="st-field st-tones" aria-describedby="st-f-tones-help st-f-tones-error">
            <legend>{t.form.tones} <Req t={t} /></legend>
            <p className="st-help" id="st-f-tones-help">{t.form.tonesHelp}</p>
            <div className="st-checks">
              {TONES.map((tone) => (
                <label key={tone} className="st-check">
                  <input
                    type="checkbox"
                    checked={form.tones.includes(tone)}
                    onChange={(e) => {
                      touch('tones');
                      setField('tones', e.target.checked ? [...form.tones, tone] : form.tones.filter((x) => x !== tone));
                    }}
                  />
                  <span>{t.form.toneNames[tone]}</span>
                </label>
              ))}
            </div>
            <p className="st-error" id="st-f-tones-error" aria-live="polite">{shownError('tones')}</p>
          </fieldset>
        </fieldset>

        {/* ---------------- the words ---------------- */}
        <fieldset className="st-card">
          <legend>{t.form.sectionTexts}</legend>
          {TEXT_PAIRS.map(({ key, en: enField, id: idField, rows }) => (
            <fieldset className="st-pair" key={key}>
              <legend>{t.form[key]}</legend>
              <div className="st-pair-cols">
                {[[enField, 'en', t.form.english], [idField, 'id', t.form.indonesian]].map(([field, code, label]) => {
                  const error = shownError(field);
                  const required = field === 'species' || field === 'idSpecies' || field === 'longDesc' || field === 'idLongDesc';
                  return (
                    <div className="st-field" key={field}>
                      <label htmlFor={`st-f-${field}`}>{label} {required ? <Req t={t} /> : <span className="st-opt">({t.common.optional})</span>}</label>
                      {rows > 1 ? (
                        <textarea
                          id={`st-f-${field}`}
                          lang={code}
                          rows={rows}
                          value={form[field]}
                          aria-invalid={Boolean(error)}
                          aria-describedby={`st-f-${field}-count st-f-${field}-error`}
                          onChange={(e) => setField(field, e.target.value)}
                          onBlur={() => touch(field)}
                        />
                      ) : (
                        <input
                          id={`st-f-${field}`}
                          lang={code}
                          value={form[field]}
                          autoComplete="off"
                          aria-invalid={Boolean(error)}
                          aria-describedby={`st-f-${field}-count st-f-${field}-error`}
                          onChange={(e) => setField(field, e.target.value)}
                          onBlur={() => touch(field)}
                        />
                      )}
                      <Count t={t} id={`st-f-${field}-count`} value={form[field]} max={fieldMax(field)} />
                      <p className="st-error" id={`st-f-${field}-error`} aria-live="polite">{error}</p>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}

          <div className="st-field st-field-narrow">
            <label htmlFor="st-f-dimension">{t.form.sheetSize}</label>
            <input
              id="st-f-dimension"
              value={form.dimension}
              placeholder={DEFAULT_DIMENSION}
              autoComplete="off"
              aria-invalid={Boolean(shownError('dimension'))}
              aria-describedby="st-f-dimension-help st-f-dimension-count st-f-dimension-error"
              onChange={(e) => setField('dimension', e.target.value)}
              onBlur={() => touch('dimension')}
            />
            <p className="st-help" id="st-f-dimension-help">{t.form.sheetSizeHelp}</p>
            <Count t={t} id="st-f-dimension-count" value={form.dimension} max={fieldMax('dimension')} />
            <p className="st-error" id="st-f-dimension-error" aria-live="polite">{shownError('dimension')}</p>
          </div>
        </fieldset>

        {/* ---------------- the photos ---------------- */}
        <fieldset className="st-card">
          <legend>{t.form.sectionPhotos}</legend>
          <p className="st-help">{t.form.photosHelp}</p>
          {checking && <p className="st-muted" role="status">{t.images.reading}</p>}

          <SwatchZone
            mode={mode}
            product={product}
            entry={photos.swatch}
            onFiles={addFiles}
            onRemove={() => removeSingle('swatch')}
            problems={zoneProblems('swatch')}
            blocked={blockedSwatch}
            error={shownError('swatch') || shownError('files')}
          />
          <HiResZone
            product={product}
            hasSheet={Boolean(existingPhotos?.hiRes || product?.hiResImage)}
            entry={photos.hires}
            onFiles={addFiles}
            onRemove={() => removeSingle('hires')}
            problems={zoneProblems('hires')}
            blocked={blockedHires}
            error={shownError('hires')}
          />
          <RenderZone
            mode={mode}
            renders={photos.renders}
            existingCount={existingPhotos?.roomViews || 0}
            removeAll={photos.removeRenders}
            onToggleRemoveAll={() => setPhotos((p) => ({ ...p, removeRenders: !p.removeRenders }))}
            onFiles={addFiles}
            onRemove={removeRender}
            onMove={moveRender}
            onReorder={reorderRender}
            problems={zoneProblems('render')}
            error={shownError('renders')}
            notice={needSheet}
          />
        </fieldset>

        <div className="st-actions st-actions-sticky">
          <button type="button" className="st-btn st-btn-quiet" onClick={tryLeave}>{t.common.cancel}</button>
          <button type="submit" className="st-btn st-btn-primary" disabled={checking}>{t.form.toPreview}</button>
        </div>
      </form>

      {leaving && (
        <Dialog labelledBy="st-leave-title" onClose={() => setLeaving(false)}>
          <h2 id="st-leave-title">{t.form.leaveTitle}</h2>
          <p>{t.form.leaveBody}</p>
          <div className="st-dialog-actions">
            <button type="button" className="st-btn st-btn-primary" autoFocus onClick={() => setLeaving(false)}>{t.form.leaveStay}</button>
            <button type="button" className="st-btn st-btn-quiet" onClick={leave}>{t.form.leaveGo}</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

const Req = ({ t }) => <span className="st-req">({t.common.required})</span>;

/** "123 of 1000", turning into a warning as the limit is passed. Not announced on every key. */
function Count({ t, id, value, max }) {
  if (!max) return null;
  const n = value.length;
  const over = cleanText(value).length > max;
  return (
    <p className={`st-count-chars${over ? ' is-over' : n > max * 0.9 ? ' is-near' : ''}`} id={id}>
      {fill(over ? t.form.counterOver : t.form.counter, { n: cleanText(value).length, max })}
    </p>
  );
}

/**
 * Before publishing: how the veneer will look in the list (using the site's
 * own card styling and swatch sizes) and what will change.
 */
function PreviewStep({ mode, product, form, photos, existingPhotos, summary, headingRef, onBack, onPublish }) {
  const { t } = useStudio();
  const name = mode === 'update' ? product.name : cleanText(form.name);
  const label = collectionLabel(form.collection || product?.collection || 'athens');
  const shortName = shortProductName({ name, collectionLabel: label });
  const dimension = cleanText(form.dimension) || DEFAULT_DIMENSION;
  const swatch = photos.swatch
    ? { src: photos.swatch.url }
    : product?.image ? cardSwatch(product.image) : null;
  const hasHiRes = Boolean(photos.hires || existingPhotos?.hiRes);
  const rooms = roomCountAfter(photos, existingPhotos);

  const line = (item) => {
    const { key } = item;
    if (key === 'newProduct') return fill(t.summary.newProduct, { name });
    if (key === 'detailsChanged') return fill(t.summary.detailsChanged, { fields: item.fields.map((f) => t.summary.fieldNames[f] || f).join(', ') });
    if (key === 'replacingRenders') return fill(t.summary[pluralKey('replacingRenders', item.old)], item);
    if (key === 'addingRenders') return fill(t.summary[pluralKey('addingRenders', item.count)], item);
    if (key === 'removingRenders') return fill(t.summary[pluralKey('removingRenders', item.count)], item);
    return t.summary[key];
  };

  return (
    <section className="st-section st-preview" aria-labelledby="st-preview-title">
      <h1 id="st-preview-title" ref={headingRef} tabIndex={-1}>{t.preview.title}</h1>
      <div className="st-preview-grid">
        <div>
          <h2>{t.preview.cardHeading}</h2>
          <div className="product-card st-preview-card">
            {swatch ? <img className="swatch" {...swatch} alt="" /> : <div className="swatch" />}
            <h3 className="product-card-name">{shortName}</h3>
            <span className="product-collection-label">{label.toUpperCase()} · {dimension.split(' x ').slice(0, 2).join(' × ')}</span>
          </div>
          <ul className="st-preview-facts">
            {hasHiRes && <li>{t.preview.withHiRes}</li>}
            {rooms > 0 && <li>{fill(t.preview[pluralKey('withRooms', rooms)], { n: rooms })}</li>}
          </ul>
          {photos.swatch && <p className="st-muted">{t.preview.swatchWillShow}</p>}
        </div>
        <div>
          <h2>{t.preview.changesHeading}</h2>
          <ul className="st-summary">
            {summary.map((item) => <li key={item.key}>{line(item)}</li>)}
          </ul>
          <p className="st-help">{t.preview.publishNote}</p>
          <div className="st-actions">
            <button type="button" className="st-btn st-btn-quiet" onClick={onBack}>{t.preview.backToEdit}</button>
            <button type="button" className="st-btn st-btn-primary st-btn-large" onClick={onPublish}>{t.preview.publish}</button>
          </div>
        </div>
      </div>
    </section>
  );
}
