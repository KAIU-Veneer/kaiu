import { useMemo, useState } from 'react';
import { PROJECTS } from '../data.js';
import { cardSwatch } from '../imageSrc.js';
import { COLLECTIONS, collectionLabel } from '../productSchema.js';
import { fill, pluralKey } from './studioText.js';
import { useStudio } from './StudioContext.jsx';
import Dialog from './Dialog.jsx';

/** How many rows show before "Show more": the catalogue is over 200 veneers. */
const PAGE = 40;

/** The project (from the site's own data) that names this veneer, which blocks a delete. */
export const projectUsing = (id) => PROJECTS.find((project) => (project.veneers || []).includes(id)) || null;

/**
 * The list of every veneer, hidden ones too: search by name, filter by
 * collection, badges for what each has, and the actions that need no form
 * (hide, unhide, delete, which ask first).
 *
 *   catalogue   { status, products, photos, error } from Studio.jsx
 *   pending     the update that is still running, if any
 */
export default function ProductList({ catalogue, onReload, onAdd, onEdit, onRunSimple, pending, onViewPending }) {
  const { t } = useStudio();
  const [query, setQuery] = useState('');
  const [collection, setCollection] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [confirm, setConfirm] = useState(null); // { kind: 'hide' | 'unhide' | 'delete', product }

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (catalogue.products || []).filter(
      (p) => (!collection || p.collection === collection) && (!needle || p.name.toLowerCase().includes(needle))
    );
  }, [catalogue.products, query, collection]);

  const total = catalogue.products?.length || 0;

  return (
    <section className="st-section" aria-labelledby="st-list-title">
      {pending && (
        <div className="st-notice st-notice-info st-pending" role="status">
          <div>
            <strong>{t.list.pendingTitle}</strong>
            <p>{fill(t.list.pendingBody, { name: pending.name, action: t.list.actionsLabel[pending.action] || '' })}</p>
          </div>
          <button type="button" className="st-btn st-btn-quiet" onClick={onViewPending}>{t.list.pendingView}</button>
        </div>
      )}

      <div className="st-pagehead">
        <h1 id="st-list-title">{t.list.heading}</h1>
        <button type="button" className="st-btn st-btn-primary" onClick={onAdd}>
          <span aria-hidden="true">+</span> {t.list.add}
        </button>
      </div>

      <div className="st-toolbar">
        <div className="st-field st-field-grow">
          <label htmlFor="st-search">{t.list.searchLabel}</label>
          <input
            id="st-search"
            type="search"
            value={query}
            placeholder={t.list.searchPlaceholder}
            autoComplete="off"
            onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }}
          />
        </div>
        <div className="st-field">
          <label htmlFor="st-collection">{t.list.collectionLabel}</label>
          <select id="st-collection" value={collection} onChange={(e) => { setCollection(e.target.value); setShown(PAGE); }}>
            <option value="">{t.list.allCollections}</option>
            {COLLECTIONS.map((c) => <option key={c} value={c}>{collectionLabel(c)}</option>)}
          </select>
        </div>
      </div>

      {catalogue.status === 'loading' && <p className="st-muted" role="status">{t.list.loading}</p>}

      {catalogue.status === 'error' && (
        <div className="st-notice st-notice-error" role="alert">
          <p>{t.list.loadError} {catalogue.errorText}</p>
          <button type="button" className="st-btn st-btn-quiet" onClick={onReload}>{t.list.retry}</button>
        </div>
      )}

      {catalogue.status === 'ready' && (
        <>
          <p className="st-count" aria-live="polite">
            {fill(t.list[pluralKey('count', rows.length)], { n: rows.length })}
            {rows.length !== total && ` / ${total}`}
            <button type="button" className="st-link" onClick={onReload}>{t.list.refresh}</button>
          </p>

          {rows.length === 0 ? (
            <div className="st-empty">
              <p>{t.list.empty}</p>
              <button type="button" className="st-btn st-btn-quiet" onClick={() => { setQuery(''); setCollection(''); }}>{t.list.clear}</button>
            </div>
          ) : (
            <ul className="st-rows">
              {rows.slice(0, shown).map((product) => (
                <Row
                  key={product.id}
                  product={product}
                  photos={catalogue.photos?.[product.id]}
                  onEdit={() => onEdit(product)}
                  onConfirm={(kind) => setConfirm({ kind, product })}
                />
              ))}
            </ul>
          )}

          {rows.length > shown && (
            <div className="st-more">
              <p className="st-muted">{fill(t.list.shown, { shown, total: rows.length })}</p>
              <button type="button" className="st-btn st-btn-quiet" onClick={() => setShown((n) => n + PAGE)}>{t.list.showMore}</button>
            </div>
          )}
        </>
      )}

      {confirm && (
        <ConfirmAction
          kind={confirm.kind}
          product={confirm.product}
          onClose={() => setConfirm(null)}
          onGo={(kind) => { const { product } = confirm; setConfirm(null); onRunSimple(kind, product); }}
          onSwitchToHide={() => setConfirm({ kind: 'hide', product: confirm.product })}
        />
      )}
    </section>
  );
}

function Row({ product, photos, onEdit, onConfirm }) {
  const { t } = useStudio();
  const hidden = Boolean(product.hidden);
  return (
    <li className={`st-row${hidden ? ' is-hidden' : ''}`}>
      <img
        className="st-thumb"
        {...cardSwatch(product.image)}
        sizes="64px"
        alt=""
        loading="lazy"
        decoding="async"
        onError={(e) => { if (!e.currentTarget.dataset.fallback) { e.currentTarget.dataset.fallback = '1'; e.currentTarget.removeAttribute('srcset'); e.currentTarget.src = product.image; } }}
      />
      <div className="st-row-main">
        <h2 className="st-row-name">{product.name}</h2>
        <p className="st-row-meta">{product.collectionLabel}</p>
        <ul className="st-badges">
          {hidden && <li className="st-badge st-badge-hidden">{t.list.badgeHidden}</li>}
          {photos?.hiRes && <li className="st-badge">{t.list.badgeHiRes}</li>}
          {photos?.roomViews > 0 && <li className="st-badge">{t.list.badgeRooms}</li>}
        </ul>
      </div>
      <div className="st-row-actions" role="group" aria-label={fill(t.list.rowActions, { name: product.name })}>
        <button type="button" className="st-btn st-btn-quiet" onClick={onEdit}>{t.list.edit}</button>
        <button type="button" className="st-btn st-btn-quiet" onClick={() => onConfirm(hidden ? 'unhide' : 'hide')}>
          {hidden ? t.list.unhide : t.list.hide}
        </button>
        <button type="button" className="st-btn st-btn-quiet st-btn-danger" onClick={() => onConfirm('delete')}>{t.list.delete}</button>
      </div>
    </li>
  );
}

/**
 * The "are you sure" for hide, unhide and delete. Hide and unhide are one
 * click and a confirm. Delete asks for the veneer's name to be typed and
 * suggests hiding first; a veneer a project uses cannot be deleted at all
 * (the publish run refuses it too: this just says so before anything is sent).
 */
function ConfirmAction({ kind, product, onClose, onGo, onSwitchToHide }) {
  const { t } = useStudio();
  const [typed, setTyped] = useState('');
  const titleId = 'st-confirm-title';
  const name = product.name;

  if (kind === 'delete') {
    const used = projectUsing(product.id);
    const matches = typed.trim().toLowerCase() === name.toLowerCase();
    return (
      <Dialog labelledBy={titleId} onClose={onClose} tone="danger">
        <h2 id={titleId}>{fill(t.confirm.deleteTitle, { name })}</h2>
        <p>{t.confirm.deleteBody}</p>
        <p className="st-notice st-notice-info">{t.confirm.deleteHideInstead}</p>
        {used ? (
          <p className="st-notice st-notice-error" role="alert">{fill(t.confirm.deleteUsed, { project: used.title })}</p>
        ) : (
          <div className="st-field">
            <label htmlFor="st-confirm-name">{fill(t.confirm.deleteType, { name })}</label>
            <input id="st-confirm-name" value={typed} autoComplete="off" autoFocus onChange={(e) => setTyped(e.target.value)} />
          </div>
        )}
        <div className="st-dialog-actions">
          <button type="button" className="st-btn st-btn-quiet" onClick={onClose}>{t.confirm.cancel}</button>
          <button type="button" className="st-btn st-btn-quiet" onClick={onSwitchToHide}>{t.confirm.deleteHideButton}</button>
          <button type="button" className="st-btn st-btn-danger-solid" disabled={Boolean(used) || !matches} onClick={() => onGo('delete')}>
            {t.confirm.deleteButton}
          </button>
        </div>
      </Dialog>
    );
  }

  const copy = kind === 'hide'
    ? { title: t.confirm.hideTitle, body: t.confirm.hideBody, button: t.confirm.hideButton }
    : { title: t.confirm.unhideTitle, body: t.confirm.unhideBody, button: t.confirm.unhideButton };
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId}>{fill(copy.title, { name })}</h2>
      <p>{copy.body}</p>
      <div className="st-dialog-actions">
        <button type="button" className="st-btn st-btn-quiet" onClick={onClose}>{t.confirm.cancel}</button>
        <button type="button" className="st-btn st-btn-primary" autoFocus onClick={() => onGo(kind)}>{copy.button}</button>
      </div>
    </Dialog>
  );
}
