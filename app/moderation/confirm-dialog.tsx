import { useEffect, useRef, type ReactNode, type Ref, type RefObject } from "react";

import { trapFocusKeyDown } from "../../lib/focus-trap";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { DANGER_OUTLINE_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from "../ui-classes";

export type ConfirmDialogProps = {
  title: string;
  /** What will happen, in full: read out as the description of the dialog. */
  children: ReactNode;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  dialogRef?: Ref<HTMLDivElement>;
  /** "Vazgeç" takes focus when the dialog opens: Enter pressed too early changes nothing. */
  cancelRef?: Ref<HTMLButtonElement>;
  cancelId?: string;
};

/**
 * Asks before an action that cannot be undone: a dialog in the middle of the
 * screen, a bottom sheet on phones. Going back is the filled button, the action
 * is outlined in the error colour. Hook-free: call it as a function so tests can
 * walk its elements; `useConfirmDialog` adds the keyboard.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
  dialogRef,
  cancelRef,
  cancelId,
}: ConfirmDialogProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onCancel}
        className={`fixed inset-0 cursor-default bg-black/50 ${TOUCH_TARGET_CLASS}`}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-text"
        className="relative z-10 max-h-full w-full overflow-y-auto rounded-t-[24px] bg-paper px-5 pb-5 pt-3.5 text-ink max-sm:border-t max-sm:border-line sm:max-w-[560px] sm:rounded-[24px] sm:border sm:border-line sm:p-9"
      >
        <div aria-hidden="true" className="mx-auto mb-6 h-[5px] w-10 rounded-full bg-line sm:hidden" />
        <h2
          id="confirm-dialog-title"
          className="break-words text-[29px] font-extrabold leading-[1.17] tracking-[-0.03em] sm:text-[33px]"
        >
          {title}
        </h2>
        <div
          id="confirm-dialog-text"
          className="mt-4 flex flex-col gap-3 text-[17px] leading-[1.45] text-quiet sm:leading-[1.5] sm:mt-3 sm:text-[16px]"
        >
          {children}
        </div>
        <div className="mt-[92px] flex flex-col-reverse gap-3 sm:flex-row sm:gap-4">
          <button
            type="button"
            id={cancelId}
            ref={cancelRef}
            onClick={onCancel}
            className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[17px] sm:h-[52px] sm:w-auto sm:min-w-[130px] sm:text-[16px]`}
          >
            Vazgeç
          </button>
          <button
            type="button"
            aria-disabled={busy}
            onClick={onConfirm}
            className={`${DANGER_OUTLINE_BUTTON_CLASS} h-[60px] w-full text-[17px] sm:h-[52px] sm:w-auto sm:min-w-[210px] sm:text-[16px]`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

type DialogKeyEvent = Parameters<typeof trapFocusKeyDown>[0];

/** Escape goes back without sending anything; Tab stays inside the dialog. */
export function handleDialogKeyDown(
  event: DialogKeyEvent,
  container: HTMLElement | null,
  onCancel: () => void,
): void {
  if (event.key === "Escape") {
    event.preventDefault();
    onCancel();
    return;
  }
  trapFocusKeyDown(event, container);
}

/** The keyboard of an open `ConfirmDialog`. Returns the ref for its `dialogRef`. */
export function useConfirmDialog(open: boolean, onCancel: () => void): RefObject<HTMLDivElement | null> {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) =>
      handleDialogKeyDown(event, dialogRef.current, onCancel);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  return dialogRef;
}
