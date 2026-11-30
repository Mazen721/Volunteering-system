import { useEffect, type RefObject } from 'react';

/**
 * Dismiss a popup on any pointer interaction outside it.
 *
 * This replaces the old "transparent full-screen backdrop button" pattern,
 * which silently broke for popups rendered inside the header: the header
 * carries `backdrop-filter` (.glass-nav), and a filtered element becomes
 * the containing block for its fixed-position descendants — so a
 * `fixed inset-0` backdrop inside the header only ever covered the header
 * strip itself, and clicks on the page content below never reached it.
 * A document-level listener is immune to containing-block quirks: the
 * popup closes whenever the press lands outside BOTH its trigger and its
 * panel (both live under `ref`'s root), while presses inside — including
 * on the trigger, whose own click toggles — are left alone.
 */
export function useOutsideDismiss(
  rootRef: RefObject<HTMLElement | null>,
  active: boolean,
  onDismiss: () => void,
) {
  useEffect(() => {
    if (!active) return;
    function handlePointerDown(event: PointerEvent) {
      const root = rootRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) {
        onDismiss();
      }
    }
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [rootRef, active, onDismiss]);
}
