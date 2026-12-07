import { useRef, useState } from 'react';
import { LIMITS, MAX_RENDERS } from '../uploadLimits.js';
import { fallBackTo, webSheetUrl } from '../hiRes.js';
import { cardSwatch } from '../imageSrc.js';
import { ROOM_VIEW_SIZE } from '../uploadLimits.js';
import { ACCEPT, formatBytes } from './imageChecks.js';
import { fill, pluralKey } from './studioText.js';
import { useStudio } from './StudioContext.jsx';

/**
 * The three photo boxes of the product form.
 *
 *   SwatchZone / HiResZone   one photo each, with a thumbnail, its pixel size and file size
 *   RenderZone               several photos: numbered, drag to reorder, buttons to reorder, remove
 *
 * Every zone is a real button plus a hidden file input, so it works with the
 * keyboard and screen readers; dragging a file onto it is the extra, not the
 * only way. Choosing files does not check them here: the form does (it owns
 * the list), and hands back `problems` to show under the zone.
 */

/** True while files (not an internal reorder) are being dragged over. */
const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');

function DropArea({ id, label, multiple, disabled, onFiles, children, describedBy }) {
  const { t } = useStudio();
  const input = useRef(null);
  const [over, setOver] = useState(false);

  const take = (list) => {
    const files = Array.from(list || []);
    if (files.length) onFiles(files);
  };

  return (
    <div
      className={`st-drop${over ? ' is-over' : ''}${disabled ? ' is-disabled' : ''}`}
      onDragOver={(e) => { if (!disabled && hasFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(false);
        if (!disabled) take(multiple ? e.dataTransfer.files : [e.dataTransfer.files[0]]);
      }}
    >
      {children}
      {!disabled && (
        <div className="st-drop-actions">
          <input
            ref={input}
            id={id}
            className="st-file-input"
            type="file"
            accept={ACCEPT}
            multiple={multiple}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => { take(e.target.files); e.target.value = ''; }}
          />
          <button type="button" className="st-btn st-btn-quiet" aria-describedby={describedBy} onClick={() => input.current?.click()}>
            {label}
          </button>
          <span className="st-drop-or" aria-hidden="true">{multiple ? t.images.dropManyHere : t.images.dropHere}</span>
        </div>
      )}
    </div>
  );
}

/** The problems found with the files just chosen, listed under the zone. */
function Problems({ problems, id }) {
  const { t } = useStudio();
  if (!problems?.length) return null;
  return (
    <ul className="st-problems" id={id} role="alert">
      {problems.map((p, i) => (
        <li key={`${p.file}-${i}`}>
          <strong>{fill(t.images.notAdded, { file: p.file })}</strong> {p.text}
        </li>
      ))}
    </ul>
  );
}

function ZoneShell({ title, help, status, children, error, errorId, titleId }) {
  return (
    <fieldset className="st-zone" aria-describedby={error ? errorId : undefined}>
      <legend id={titleId}>{title}</legend>
      <p className="st-help">{help} {status}</p>
      {children}
      {error && <p className="st-error" id={errorId} role="alert">{error}</p>}
    </fieldset>
  );
}

/** Thumbnail plus facts about a chosen photo. */
function Chosen({ entry, onRemove, label }) {
  const { t } = useStudio();
  return (
    <div className="st-chosen">
      <img className="st-chosen-thumb" src={entry.url} alt="" />
      <div className="st-chosen-info">
        <p className="st-badge st-badge-new">{t.images.newPhoto}</p>
        <p className="st-filename">{entry.file.name}</p>
        <p className="st-muted">{fill(t.images.fileInfo, { w: entry.info.width, h: entry.info.height, size: formatBytes(entry.info.size) })}</p>
        <button type="button" className="st-btn st-btn-quiet" onClick={onRemove}>{fill(t.images.removePhoto, { label })}</button>
      </div>
    </div>
  );
}

function SinglePhotoZone({ kind, title, help, status, entry, current, onFiles, onRemove, problems, blocked, error, idPrefix }) {
  const { t } = useStudio();
  const describedBy = `${idPrefix}-help`;
  const chooseText = entry ? t.images.chooseAnother : t.images.choose;
  return (
    <ZoneShell title={title} titleId={`${idPrefix}-title`} help={<span id={describedBy}>{help}</span>} status={status} error={error} errorId={`${idPrefix}-error`}>
      {blocked ? (
        <p className="st-notice st-notice-info">{blocked}</p>
      ) : (
        <DropArea id={`${idPrefix}-input`} label={chooseText} disabled={false} onFiles={(files) => onFiles(kind, files)} describedBy={describedBy}>
          {entry ? (
            <Chosen entry={entry} onRemove={onRemove} label={title} />
          ) : current ? (
            <div className="st-chosen">
              {current.img}
              <div className="st-chosen-info">
                <p className="st-badge">{t.images.currentPhoto}</p>
              </div>
            </div>
          ) : (
            <p className="st-muted st-drop-empty">{t.images.noPhoto}</p>
          )}
        </DropArea>
      )}
      <Problems problems={problems} id={`${idPrefix}-problems`} />
    </ZoneShell>
  );
}

export function SwatchZone({ mode, product, entry, onFiles, onRemove, problems, blocked, error }) {
  const { t } = useStudio();
  const l = LIMITS.swatch;
  const help = fill(t.images.swatchHelp, { minWidth: l.minWidth, minHeight: l.minHeight, max: formatBytes(l.maxBytes) });
  const current = mode === 'update' && product?.image
    ? {
        img: (
          <img
            className="st-chosen-thumb"
            {...cardSwatch(product.image)}
            sizes="160px"
            alt=""
            onError={(e) => { if (!e.currentTarget.dataset.fallback) { e.currentTarget.dataset.fallback = '1'; e.currentTarget.removeAttribute('srcset'); e.currentTarget.src = product.image; } }}
          />
        ),
      }
    : null;
  return (
    <SinglePhotoZone
      kind="swatch"
      title={t.images.swatchTitle}
      help={help}
      status={mode === 'create' ? t.images.swatchRequired : t.images.swatchKeep}
      entry={entry}
      current={current}
      onFiles={onFiles}
      onRemove={onRemove}
      problems={problems}
      blocked={blocked}
      error={error}
      idPrefix="st-swatch"
    />
  );
}

export function HiResZone({ product, hasSheet, entry, onFiles, onRemove, problems, blocked, error }) {
  const { t } = useStudio();
  const l = LIMITS.hires;
  const help = fill(t.images.hiresHelp, { minLong: l.minLongSide, minShort: l.minShortSide, max: formatBytes(l.maxBytes) });
  const current = hasSheet && product?.hiResImage
    ? {
        img: <img className="st-chosen-thumb st-chosen-wide" src={webSheetUrl(product.hiResImage)} onError={fallBackTo(product.hiResImage)} alt="" />,
      }
    : null;
  return (
    <SinglePhotoZone
      kind="hires"
      title={t.images.hiresTitle}
      help={help}
      status={t.images.hiresOptional}
      entry={entry}
      current={current}
      onFiles={onFiles}
      onRemove={onRemove}
      problems={problems}
      blocked={blocked}
      error={error}
      idPrefix="st-hires"
    />
  );
}

/**
 * The room renders: a numbered list in viewing order. Moving works by
 * dragging a card or with the earlier / later buttons (keyboard and touch);
 * either way the change is announced to screen readers.
 */
export function RenderZone({ mode, renders, existingCount, removeAll, onToggleRemoveAll, onFiles, onRemove, onMove, onReorder, problems, error, notice }) {
  const { t, announce } = useStudio();
  const dragFrom = useRef(null);
  const [dropOn, setDropOn] = useState(null);
  const l = LIMITS.render;
  const [w, h] = ROOM_VIEW_SIZE;
  const help = fill(t.images.rendersHelp, { shape: `${w} × ${h}`, minWidth: l.minWidth, minHeight: l.minHeight, max: formatBytes(l.maxBytes), count: MAX_RENDERS });
  const full = renders.length >= MAX_RENDERS;
  const labelFor = (n) => fill(t.images.roomNumber, { n });
  const existing = mode === 'update' ? existingCount : 0;

  const move = (i, delta) => {
    const to = i + delta;
    if (to < 0 || to >= renders.length) return;
    onMove(i, delta);
    announce(fill(t.images.moved, { label: labelFor(i + 1), n: to + 1, total: renders.length }));
  };

  return (
    <ZoneShell title={t.images.rendersTitle} titleId="st-renders-title" help={<span id="st-renders-help">{help}</span>} status={t.images.rendersOptional} error={error} errorId="st-renders-error">
      {existing > 0 && (
        <div className="st-notice st-notice-info">
          <p>{fill(t.images[pluralKey('existingRooms', existing)], { n: existing })}</p>
          {renders.length === 0 && (
            <button type="button" className="st-btn st-btn-quiet" aria-pressed={removeAll} onClick={onToggleRemoveAll}>
              {removeAll ? t.images.keepRooms : t.images.removeAllRooms}
            </button>
          )}
          {renders.length === 0 && removeAll && (
            <p role="status"><strong>{fill(t.images[pluralKey('roomsWillGo', existing)], { n: existing })}</strong></p>
          )}
        </div>
      )}
      {notice && <p className="st-notice st-notice-info">{notice}</p>}

      <DropArea id="st-renders-input" label={renders.length ? t.images.addMore : t.images.chooseMany} multiple disabled={full} onFiles={(files) => onFiles('render', files)} describedBy="st-renders-help">
        {renders.length > 0 && <p className="st-help">{t.images.dragHelp}</p>}
        {renders.length > 0 && (
          <ol className="st-renders">
            {renders.map((entry, i) => {
              const label = labelFor(i + 1);
              return (
                <li
                  key={entry.id}
                  className={`st-render${dropOn === i ? ' is-drop-target' : ''}`}
                  draggable
                  onDragStart={(e) => { dragFrom.current = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'render'); }}
                  onDragOver={(e) => { if (dragFrom.current !== null) { e.preventDefault(); setDropOn(i); } }}
                  onDragLeave={() => setDropOn((v) => (v === i ? null : v))}
                  onDrop={(e) => {
                    if (dragFrom.current === null) return;
                    e.preventDefault();
                    const from = dragFrom.current;
                    dragFrom.current = null;
                    setDropOn(null);
                    if (from !== i) { onReorder(from, i); announce(fill(t.images.moved, { label: labelFor(from + 1), n: i + 1, total: renders.length })); }
                  }}
                  onDragEnd={() => { dragFrom.current = null; setDropOn(null); }}
                >
                  <span className="st-render-number" aria-hidden="true">{i + 1}</span>
                  <img className="st-render-thumb" src={entry.url} alt="" draggable={false} />
                  <p className="st-render-name">
                    <span className="st-sr-only">{fill(t.images.positionOf, { n: i + 1, total: renders.length })}. </span>
                    {entry.file.name}
                  </p>
                  <p className="st-muted st-render-facts">{fill(t.images.fileInfo, { w: entry.info.width, h: entry.info.height, size: formatBytes(entry.info.size) })}</p>
                  <div className="st-render-actions">
                    <button type="button" className="st-iconbtn" aria-disabled={i === 0} aria-label={fill(t.images.moveEarlier, { label })} onClick={() => move(i, -1)}>←</button>
                    <button type="button" className="st-iconbtn" aria-disabled={i === renders.length - 1} aria-label={fill(t.images.moveLater, { label })} onClick={() => move(i, 1)}>→</button>
                    <button type="button" className="st-iconbtn st-iconbtn-danger" aria-label={fill(t.images.removePhoto, { label })} onClick={() => onRemove(i)}>✕</button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {renders.length === 0 && !existing && <p className="st-muted st-drop-empty">{t.images.noPhoto}</p>}
      </DropArea>
      <Problems problems={problems} id="st-renders-problems" />
    </ZoneShell>
  );
}
