import { createContext, useEffect, useState, type RefObject } from "react";

/**
 * Tells elements in a long scrolling list when they come within reach of the screen and
 * go out of it again, so their photos can start loading, and they can be drawn, a screen
 * or so ahead. The recipe grid skips drawing cards that are off screen, and on its own
 * the browser wouldn't draw one, or start its photo for `loading="lazy"`, until it was
 * already showing, which is too late.
 */
export interface NearScreen {
  watch(el: Element, onChange: (near: boolean) => void): () => void;
  stop(): void;
}

/** `getRoot` is asked for the scrolling element the first time something is watched. */
export function nearScreen(getRoot: () => Element | null, margin = "150% 0px"): NearScreen {
  let observer: IntersectionObserver | null = null;
  const watching = new Map<Element, (near: boolean) => void>();
  return {
    watch(el, onChange) {
      observer ??= new IntersectionObserver(
        (entries) => {
          for (const entry of entries) watching.get(entry.target)?.(entry.isIntersecting);
        },
        { root: getRoot(), rootMargin: margin },
      );
      watching.set(el, onChange);
      observer.observe(el);
      return () => {
        watching.delete(el);
        observer?.unobserve(el);
      };
    },
    stop() {
      observer?.disconnect();
      observer = null;
      watching.clear();
    },
  };
}

/** The nearest ancestor that scrolls up and down, which is what "near the screen" is measured against. */
export function scrollParent(el: Element | null): Element | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/**
 * Whether the element has come near the screen yet; once it has, it stays true. While
 * it's near, it's also marked `data-near`, without a render, for styles to draw it ahead.
 */
export function useNearScreen(near: NearScreen, ref: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return near.watch(el, (isNear) => {
      el.toggleAttribute("data-near", isNear);
      if (isNear) setSeen(true);
    });
  }, [near, ref]);
  return seen;
}

/**
 * Whether photos inside should load yet. A list that watches what's near the screen sets
 * it; elsewhere it's null and the browser decides.
 */
export const LoadPhotos = createContext<boolean | null>(null);
