import { createContext, useCallback, useEffect, useState, useSyncExternalStore, type RefObject } from "react";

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
 * Lets the photos in a long list load a few at a time, in list order, after the ones near
 * the screen, so they're in before they're scrolled to. Each photo arriving costs the
 * page some drawing, and arriving mid-scroll it made the scroll fall behind, so the sweep
 * holds off while `busy` says the list is moving.
 */
export interface PhotoSweep {
  /** Whether the photo at this place in the list may load yet. */
  use(index: number): boolean;
  /** Sweeps through a list this long, until stopped; it picks up where it left off. */
  start(total: number, busy: () => boolean): () => void;
}

export function photoSweep(batch = 8, every = 80): PhotoSweep {
  let upTo = 0;
  // Keyed by list index so advancing `upTo` only wakes the newly eligible batch
  // instead of running snapshot checks across every mounted slot.
  const listeners = new Map<number, Set<() => void>>();
  return {
    use(index) {
      const subscribe = useCallback(
        (fn: () => void) => {
          if (index < upTo) return () => {};
          let bucket = listeners.get(index);
          if (!bucket) listeners.set(index, (bucket = new Set()));
          bucket.add(fn);
          return () => {
            bucket.delete(fn);
            if (bucket.size === 0) listeners.delete(index);
          };
        },
        [index],
      );
      return useSyncExternalStore(subscribe, () => index < upTo);
    },
    start(total, busy) {
      const timer = window.setInterval(() => {
        if (upTo >= total) return window.clearInterval(timer);
        if (busy()) return;
        const prev = upTo;
        upTo += batch;
        for (let i = prev; i < upTo; i++) {
          const bucket = listeners.get(i);
          if (!bucket) continue;
          listeners.delete(i);
          for (const fn of bucket) fn();
        }
      }, every);
      return () => window.clearInterval(timer);
    },
  };
}

/**
 * Whether photos inside should load yet. A list that watches what's near the screen sets
 * it; elsewhere it's null and the browser decides.
 */
export const LoadPhotos = createContext<boolean | null>(null);
