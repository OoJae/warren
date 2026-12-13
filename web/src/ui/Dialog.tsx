import { type ReactNode, useEffect, useId, useRef } from "react";

/**
 * A modal on the native <dialog>: it traps focus, closes on Esc, and gives
 * focus back to whatever opened it. Each dialog names itself by its own
 * heading (several stay mounted, so the id is per instance).
 */
export function Dialog(props: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const opener = useRef<Element | null>(null);
  const { open, onClose } = props;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
    } else if (!open && d.open) {
      d.close();
      if (opener.current instanceof HTMLElement) opener.current.focus();
    }
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const cancel = (e: Event): void => {
      e.preventDefault();
      onClose();
    };
    d.addEventListener("cancel", cancel);
    return () => { d.removeEventListener("cancel", cancel); };
  }, [onClose]);
  return (
    <dialog ref={ref} className={`dialog ${props.wide ? "dialog-wide" : ""}`} aria-labelledby={titleId}>
      <div className="dialog-frame">
        <header className="dialog-head">
          <h2 id={titleId}>{props.title}</h2>
          <button type="button" className="dialog-x" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        {open ? props.children : null}
      </div>
    </dialog>
  );
}
