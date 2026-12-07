import { useEffect, useRef } from 'react';

/**
 * A modal box built on the browser's own <dialog>, which traps keyboard focus
 * inside it, closes on Escape and puts everything behind it out of reach for
 * screen readers. `onClose` runs on Escape (a dialog that must not be
 * dismissed, like "you have been signed out", passes dismissable={false}).
 *
 * Focus goes to the element marked autoFocus inside it, or the first button.
 */
export default function Dialog({ labelledBy, onClose, dismissable = true, children, tone = 'default' }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`st-dialog st-dialog-${tone}`}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        // Escape. Without this the browser closes the box and leaves React unaware of it.
        event.preventDefault();
        if (dismissable) onClose?.();
      }}
    >
      <div className="st-dialog-body">{children}</div>
    </dialog>
  );
}
