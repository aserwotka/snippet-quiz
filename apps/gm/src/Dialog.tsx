import { useEffect, useRef, type ReactNode } from "react";

export function Dialog({ title, wide = false, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={wide ? "wide" : ""} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}><h2>{title}</h2>{children}</dialog>;
}

interface ConfirmProps { title: string; text: string; confirm: string; cancel?: string; onConfirm: () => void; onCancel: () => void }

export function Confirm({ title, text, confirm, cancel = "Anuluj", onConfirm, onCancel }: ConfirmProps) {
  return (
    <Dialog title={title} onClose={onCancel}>
      <p>{text}</p>
      <div className="dialog-buttons">
        <button autoFocus onClick={onCancel}>{cancel}</button>
        <button className="bad" onClick={onConfirm}>{confirm}</button>
      </div>
    </Dialog>
  );
}
