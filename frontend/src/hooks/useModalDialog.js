import { useEffect, useId, useRef } from "react";

const focusableSelector = "a[href], button, input:not([type=hidden]), select, textarea, [tabindex]";

export function useModalDialog(open, onClose) {
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return undefined;

    const previousFocus = document.activeElement;
    titleRef.current?.focus({ preventScroll: true });

    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event) => {
      const dialog = dialogRef.current;
      if (!dialog || event.defaultPrevented || event.isComposing) return;

      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;

      const tabbable = Array.from(dialog.querySelectorAll(focusableSelector)).filter(
        (element) => element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[hidden], [inert]"),
      );
      const active = document.activeElement;
      const first = tabbable[0];
      const last = tabbable.at(-1);
      if (!tabbable.includes(active) || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault();
        const next = event.shiftKey ? last : first;
        (next ?? titleRef.current)?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  return {
    dialogProps: { ref: dialogRef, role: "dialog", "aria-modal": true, "aria-labelledby": titleId },
    titleProps: { ref: titleRef, id: titleId, tabIndex: -1 },
  };
}
