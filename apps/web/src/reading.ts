import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject, UIEvent } from "react";
import { scrollBehavior } from "./motion";

/**
 * Whether the bottom is followed after a scroll the view did not make itself: at the bottom
 * it is; away from it only the reader stops following, never a scroll that came from the view
 * or what is in it changing size.
 */
export const leavesOrFollows = (
  following: boolean,
  below: number,
  reader: boolean,
) => (below < 4 ? true : reader ? false : following);

/**
 * How far what is read was pushed on the screen by what changed size around it, since it was
 * marked: where it is now against where its own scroll alone would have it. `top` is how far
 * below the top of the view it starts, `at` where the view is scrolled to.
 */
export const pushed = (
  marked: { top: number; at: number },
  now: { top: number; at: number },
) => now.top - marked.top - (marked.at - now.at);

/** How far above the bottom, in pixels, a reader who left it is away from the latest items. */
const AWAY = 64;

/** How long after the reader last moved the view, in milliseconds, it counts as left alone. */
const LEFT_ALONE = 200;

/** How many screens from the top of the list its own space is no longer used: the top is near. */
const NEAR_TOP = 3;

/** How many screens a change may push what is read and still go to the list's own space. */
const SMALL = 2;

/**
 * A reader's place in a scrolled list, kept as everything in it changes size: at the bottom it
 * follows what comes; anywhere else the first item that starts in view stays where it is,
 * whatever grows or shrinks above or below it. The view keeps it itself, the same in every browser, so the
 * browser's own anchoring is turned off where it is used (`[overflow-anchor:none]`).
 * With `earlier`, the items before the first come by themselves as the reader nears the top.
 */
export function useReadingPlace<List extends HTMLElement = HTMLDivElement>(
  following = true,
  earlier?: {
    /** There are items before the first. */
    more: boolean;
    /** Reads the page before; done when it is in. */
    load: () => Promise<unknown>;
  },
) {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<List>(null);
  const follows = useRef(following);
  // Reading above the latest items, no longer following them: a button brings the reader back
  // down, and they are followed again.
  const [away, setAway] = useState(false);
  // The first item that starts in view (or the one that fills it), how far below the top of
  // the view it starts, and where the view was scrolled to when that was looked at.
  const anchor = useRef<{ item: Element; top: number; at: number }>(undefined);
  // Where the view last moved itself: a scroll to anywhere else is not its own.
  const placed = useRef<number>(undefined);
  // When the reader last moved the view themselves, and whether they hold it still: a wheel,
  // a touch, a key, the scrollbar. Only they leave the bottom: the view or what is in it
  // changing size scrolls it too, and that is nobody's choice.
  const acted = useRef(-Infinity);
  const held = useRef(false);
  // While the reader moves the view, what changes size above them is taken up by a space of
  // the list's own above it (more of it, or less), not by the scroll: a scroll written while
  // a wheel turns loses that turn of the wheel, and reading upwards falters. Left alone, the
  // space goes into the scroll in one step, which nobody sees.
  const space = useRef(0);
  // The space the list has above it by its style, which this one is added to.
  const styled = useRef(0);
  // When the view was last scrolled by anything but itself, and the wait for it to be left alone.
  const moved = useRef(-Infinity);
  const welding = useRef<ReturnType<typeof setTimeout>>(undefined);

  // `shift`: how far everything is about to go up, by a space of the list's not yet set.
  const mark = useCallback((shift = 0) => {
    const view = scroller.current;
    const items = list.current?.children;
    if (!view || !items?.length) return;
    const top = view.getBoundingClientRect().top + shift;
    // The items are in order: the first whose bottom is below the top of the view.
    let low = 0;
    let high = items.length - 1;
    let found: Element | undefined;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const item = items[middle]!;
      if (item.getBoundingClientRect().bottom > top) {
        found = item;
        high = middle - 1;
      } else low = middle + 1;
    }
    // One that starts above the view is read at its end, which moves as it changes size:
    // then the next one, where it starts in the view, is the one that stays.
    const next = found && items[low + 1];
    const read =
      next &&
      found!.getBoundingClientRect().top < top &&
      next.getBoundingClientRect().top < top + view.clientHeight
        ? next
        : found;
    anchor.current = read && {
      item: read,
      top: read.getBoundingClientRect().top - top,
      at: view.scrollTop,
    };
  }, []);

  const place = (view: HTMLDivElement, to: number) => {
    view.scrollTop = to;
    placed.current = view.scrollTop;
  };

  /** The list's own space goes into the scroll: everything stays where it is on the screen. */
  const weld = (view: HTMLDivElement) => {
    clearTimeout(welding.current);
    welding.current = undefined;
    const by = space.current;
    if (!by || !list.current) return;
    space.current = 0;
    list.current.style.marginTop = "";
    place(view, view.scrollTop - by);
    // The view moved its own scroll, not the reader: what they read was marked before it.
    if (anchor.current) anchor.current.at -= by;
  };

  /** Asked once the reader has left the view alone, and not before. */
  const weldLater = (view: HTMLDivElement) => {
    clearTimeout(welding.current);
    welding.current = setTimeout(() => {
      const still =
        LEFT_ALONE -
        (performance.now() - Math.max(acted.current, moved.current));
      if (held.current || still > 0) weldLater(view);
      else {
        weld(view);
        mark();
      }
    }, LEFT_ALONE);
  };

  /**
   * The item read is put back where it was, by as much as what changed size pushed it: not
   * by what the reader scrolled meanwhile, which is theirs. It is asked wherever the item is
   * about to be marked again, a scroll included: a scroll is heard of before what changed
   * size in the same frame is, and marking there first would take the push for a scroll.
   * Says how far the list's own space is still to take everything up: it is set once the
   * item read is marked, so that where things are is read once, not again after it.
   */
  const steady = (view: HTMLDivElement) => {
    const kept = anchor.current;
    if (!kept?.item.isConnected) return 0;
    const by = pushed(kept, {
      top:
        kept.item.getBoundingClientRect().top -
        view.getBoundingClientRect().top,
      at: view.scrollTop,
    });
    if (Math.abs(by) < 1) return 0;
    const moving =
      performance.now() - Math.max(acted.current, moved.current) < LEFT_ALONE;
    // Near the top the space would show, or hide the beginning: there the scroll takes it.
    // A whole page read above is too much to keep out of the scroll.
    if (
      moving &&
      list.current &&
      Math.abs(by) < SMALL * view.clientHeight &&
      view.scrollTop - Math.max(space.current, 0) > NEAR_TOP * view.clientHeight
    ) {
      if (!space.current)
        styled.current =
          parseFloat(getComputedStyle(list.current).marginTop) || 0;
      space.current -= by;
      weldLater(view);
      return by;
    }
    weld(view);
    place(view, view.scrollTop + by);
    return 0;
  };

  /** The list's own space as it is to be now. */
  const spaced = () => {
    if (list.current)
      list.current.style.marginTop = `${styled.current + space.current}px`;
  };

  /** After anything changed: the bottom stays in view, or the item read stays in place. */
  const settle = useCallback(() => {
    const view = scroller.current;
    if (!view) return;
    let by = 0;
    if (follows.current) {
      // While the reader holds the view, as to select what streams, nothing pulls it.
      if (!held.current) place(view, view.scrollHeight);
    } else by = steady(view);
    mark(by);
    if (by) spaced();
  }, [mark]);

  // Content that changes size once shown (a diagram, highlighted code, a file's card), and the
  // view itself changing size (a strip of open threads, a taller draft). Observed for as long
  // as each element is shown, so one put in place of another (a panel opening beside the view)
  // is observed in its turn.
  const refs = useMemo(() => {
    const kept =
      <E extends Element>(into: RefObject<E | null>) =>
      (element: E | null) => {
        into.current = element;
        if (!element) return;
        const observer = new ResizeObserver(settle);
        observer.observe(element);
        return () => {
          observer.disconnect();
          into.current = null;
        };
      };
    const watched = kept(scroller);
    const listed = kept(list);
    return {
      scroller: (element: HTMLDivElement | null) => {
        const unwatch = watched(element);
        if (!element) return;
        const act = () => {
          acted.current = performance.now();
        };
        const hold = () => {
          held.current = true;
          act();
        };
        // Wherever it is let go: only a hold of the view itself counts.
        const release = () => {
          if (!held.current) return;
          held.current = false;
          act();
        };
        // Going up is leaving the bottom, at once: what streams there must not pull the view
        // back in the moment before its scroll is heard of.
        const up = () => {
          // With nothing above to go to, the bottom is still where the reader is.
          if (element.scrollTop > 0) follows.current = false;
        };
        const wheel = (event: WheelEvent) => {
          act();
          if (event.deltaY < 0) up();
        };
        const key = (event: KeyboardEvent) => {
          act();
          if (["ArrowUp", "PageUp", "Home"].includes(event.key)) up();
        };
        const releases = ["pointerup", "pointercancel", "touchend"] as const;
        element.addEventListener("wheel", wheel, { passive: true });
        element.addEventListener("keydown", key, { passive: true });
        element.addEventListener("touchmove", act, { passive: true });
        element.addEventListener("pointerdown", hold, { passive: true });
        element.addEventListener("touchstart", hold, { passive: true });
        for (const type of releases) window.addEventListener(type, release);
        return () => {
          unwatch?.();
          element.removeEventListener("wheel", wheel);
          element.removeEventListener("keydown", key);
          element.removeEventListener("touchmove", act);
          element.removeEventListener("pointerdown", hold);
          element.removeEventListener("touchstart", hold);
          for (const type of releases)
            window.removeEventListener(type, release);
        };
      },
      list: (element: List | null) => {
        const unwatch = listed(element);
        if (!element) return;
        return () => {
          unwatch?.();
          // The space was that list's own: it goes with it.
          clearTimeout(welding.current);
          welding.current = undefined;
          space.current = 0;
        };
      },
    };
  }, [settle]);

  // A page before is read once the top is within a screen and a half, one page at a time,
  // and again while it still is, as after a short page.
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const before = useRef(earlier);
  before.current = earlier;
  // Observing the top again says at once whether it is near.
  const look = useRef<() => void>(undefined);
  const top = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    let loading = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const wanted = before.current;
        if (!entry?.isIntersecting || !wanted?.more || loading) return;
        loading = true;
        setLoadingEarlier(true);
        const done = () => {
          loading = false;
          setLoadingEarlier(false);
        };
        wanted.load().then(
          () => {
            done();
            look.current?.();
          },
          // Not now: tried again as the reader comes back near the top.
          done,
        );
      },
      { root: element.parentElement, rootMargin: "150% 0px 0px 0px" },
    );
    look.current = () => {
      observer.unobserve(element);
      observer.observe(element);
    };
    observer.observe(element);
    return () => {
      look.current = undefined;
      observer.disconnect();
    };
  }, []);
  // There are earlier items now, as once the first page is in: the top may be near already.
  const more = !!earlier?.more;
  useEffect(() => {
    if (more) look.current?.();
  }, [more]);

  const onScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      const view = event.currentTarget;
      // The view moving itself is not the reader moving.
      const own =
        placed.current !== undefined &&
        Math.abs(view.scrollTop - placed.current) < 1;
      placed.current = undefined;
      const below = view.scrollHeight - view.scrollTop - view.clientHeight;
      if (!own) moved.current = performance.now();
      // Its own space must not show at the top of the list, nor hide its beginning: as the
      // reader nears either, it goes into the scroll.
      if (
        space.current &&
        view.scrollTop - Math.max(space.current, 0) < view.clientHeight
      )
        weld(view);
      if (!own) {
        const reader = held.current || performance.now() - acted.current < 1500;
        follows.current = leavesOrFollows(follows.current, below, reader);
        // Moved by what changed size while following: the bottom comes back into view.
        if (follows.current && below >= 4) place(view, view.scrollHeight);
      }
      setAway(!follows.current && below > AWAY);
      const by = follows.current ? 0 : steady(view);
      mark(by);
      if (by) spaced();
    },
    [mark],
  );

  return {
    ...refs,
    /** The scrolled view, to find what is in it. */
    view: scroller,
    /** Where the scrolled view starts, before the list: earlier items come as it nears. */
    top,
    /** A page before is being read. */
    loadingEarlier,
    away,
    settle,
    onScroll,
    /** From now on the bottom is followed, as after sending. */
    follow: () => {
      follows.current = true;
    },
    /** Stops following, as when the view opens at a point of its own. */
    stay: () => {
      follows.current = false;
    },
    /** The reader goes elsewhere in it, by something outside the view: as if they scrolled. */
    leave: () => {
      follows.current = false;
      acted.current = performance.now();
    },
    /** Back to the latest items, and following them. */
    toLatest: () => {
      follows.current = true;
      scroller.current?.scrollTo({
        top: scroller.current.scrollHeight,
        behavior: scrollBehavior(),
      });
    },
  };
}
