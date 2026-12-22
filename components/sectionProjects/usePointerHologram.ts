import { RefObject, useEffect } from "react";
import { hasFinePointer, prefersReducedMotion } from "../../lib/mediaPreferences";

/**
 * Cards opt into pointer tracking through this attribute rather than a CSS
 * module class, so the hook never depends on a hashed class name.
 */
const CARD_SELECTOR = "[data-hologram-card]";

/** Set on the grid while the page scrolls; the stylesheets switch hover effects off under it. */
const SCROLLING_ATTRIBUTE = "data-scrolling";

/** Quiet time after the last scroll event before the effects come back. */
export const SCROLL_SETTLE_MS = 150;

const TRACKED_PROPERTIES = ["--mx", "--my", "--tilt-x", "--tilt-y"] as const;

/**
 * Drives the holographic treatment of the projects grid: writes the pointer
 * position (`--mx`, `--my`, in %) and the normalised offset from the card
 * centre (`--tilt-x`, `--tilt-y`, in -0.5..0.5) onto the hovered card, where
 * the stylesheet turns them into a spotlight and a capped 3D tilt.
 *
 * Four constraints shape the implementation:
 *
 *  - **One listener, not one per card.** The `pointermove` handler is delegated
 *    on the grid container and resolves the hovered card with `closest()`.
 *  - **One write per frame.** Moves only record their coordinates; a single
 *    `requestAnimationFrame` flushes them, so a fast pointer never queues
 *    redundant style work.
 *  - **Quiet while scrolling.** Cards sliding under a still pointer would each
 *    light up, tilt and repaint in turn, which made the scroll stutter. The grid
 *    carries `data-scrolling` until the page settles, then the card under the
 *    pointer picks the effect up again.
 *  - **Never bound where it does not belong.** Nothing is attached under
 *    `prefers-reduced-motion: reduce`, nor on coarse pointers, where a tilt
 *    would only leave cards stuck in a hovered state after a tap.
 */
export function usePointerHologram(gridRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || prefersReducedMotion() || !hasFinePointer()) {
      return;
    }

    let frame: number | null = null;
    let pending: { card: HTMLElement; clientX: number; clientY: number } | null = null;
    let activeCard: HTMLElement | null = null;
    let lastPointer: { clientX: number; clientY: number } | null = null;
    let settleTimer: number | null = null;

    const reset = (card: HTMLElement) => {
      TRACKED_PROPERTIES.forEach((property) => card.style.removeProperty(property));
    };

    const flush = () => {
      frame = null;
      const next = pending;
      pending = null;
      if (!next) {
        return;
      }

      const { card, clientX, clientY } = next;
      const rect = card.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return;
      }

      const x = (clientX - rect.left) / rect.width;
      const y = (clientY - rect.top) / rect.height;

      card.style.setProperty("--mx", `${(x * 100).toFixed(2)}%`);
      card.style.setProperty("--my", `${(y * 100).toFixed(2)}%`);
      card.style.setProperty("--tilt-x", (x - 0.5).toFixed(4));
      card.style.setProperty("--tilt-y", (y - 0.5).toFixed(4));
    };

    const track = (target: Element | null, clientX: number, clientY: number) => {
      const card = target?.closest<HTMLElement>(CARD_SELECTOR) ?? null;

      if (card !== activeCard) {
        if (activeCard) {
          reset(activeCard);
        }
        activeCard = card;
      }

      if (!card) {
        pending = null;
        return;
      }

      pending = { card, clientX, clientY };
      if (frame === null) {
        frame = requestAnimationFrame(flush);
      }
    };

    const release = () => {
      pending = null;
      if (activeCard) {
        reset(activeCard);
        activeCard = null;
      }
    };

    const handleMove = (event: PointerEvent) => {
      // Hybrid machines report a fine pointer yet still emit touch events; a tap
      // must not leave a card tilted with no way to un-hover it.
      if (event.pointerType === "touch") {
        return;
      }

      lastPointer = { clientX: event.clientX, clientY: event.clientY };
      if (settleTimer !== null) {
        return;
      }

      const target = event.target instanceof Element ? event.target : null;
      track(target, event.clientX, event.clientY);
    };

    const handleLeave = () => {
      lastPointer = null;
      release();
    };

    const settle = () => {
      settleTimer = null;
      grid.removeAttribute(SCROLLING_ATTRIBUTE);
      if (!lastPointer) {
        return;
      }

      // The page moved under the pointer: look up the card that is there now.
      const { clientX, clientY } = lastPointer;
      const target = document.elementFromPoint(clientX, clientY);
      if (target && grid.contains(target)) {
        track(target, clientX, clientY);
      }
    };

    const handleScroll = () => {
      if (settleTimer === null) {
        grid.setAttribute(SCROLLING_ATTRIBUTE, "");
        release();
      } else {
        window.clearTimeout(settleTimer);
      }
      settleTimer = window.setTimeout(settle, SCROLL_SETTLE_MS);
    };

    grid.addEventListener("pointermove", handleMove, { passive: true });
    grid.addEventListener("pointerleave", handleLeave);
    // The OS or an input device can take the gesture over mid-move; without
    // this the card would stay tilted until the next pointermove.
    grid.addEventListener("pointercancel", handleLeave);
    window.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      grid.removeEventListener("pointermove", handleMove);
      grid.removeEventListener("pointerleave", handleLeave);
      grid.removeEventListener("pointercancel", handleLeave);
      window.removeEventListener("scroll", handleScroll);
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
      grid.removeAttribute(SCROLLING_ATTRIBUTE);
      if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
      handleLeave();
    };
  }, [gridRef]);
}
