import { useEffect, useRef } from "react";

/**
 * A form opened from a button far down a list appears at the top of the page:
 * scroll it into view when it opens, and put the cursor in its first field.
 */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), select, textarea")?.focus({ preventScroll: true });
  }, []);
  return ref;
}
