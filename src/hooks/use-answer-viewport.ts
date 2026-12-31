"use client";

import { useEffect, type RefObject } from "react";

// Layout viewport units alone don't account for the iOS keyboard or a panned viewport.
export function useAnswerViewport(inputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement.style;
    let frame = 0;
    let active = false;

    function reset() {
      cancelAnimationFrame(frame);
      if (!active) return;
      active = false;
      root.removeProperty("--answer-viewport-top");
      root.removeProperty("--answer-viewport-height");
      root.removeProperty("--answer-options-height");
      root.removeProperty("--answer-header-position");
    }

    function measure() {
      const input = inputRef.current;
      if (!input || document.activeElement !== input) return reset();
      const height = viewport?.height ?? window.innerHeight;
      const top = viewport?.offsetTop ?? 0;
      if (window.innerWidth > 767 && height > 500 && !window.matchMedia("(pointer: coarse)").matches) {
        return reset();
      }
      active = true;
      root.setProperty("--answer-viewport-top", top + "px");
      root.setProperty("--answer-viewport-height", height + "px");
      const compact = height < 320;
      root.setProperty("--answer-header-position", compact ? "static" : "sticky");
      // Reserve the submit row, the sticky header, and a gap below the input.
      const bounds = input.getBoundingClientRect();
      const header = compact ? 8 : 80;
      const space = height - header - bounds.height - 88;
      const options = Math.max(44, Math.min(224, Math.floor(space)));
      root.setProperty("--answer-options-height", options + "px");
      if (input.closest('[role="dialog"], dialog')) {
        if (bounds.top < top || bounds.bottom > top + height) input.scrollIntoView({ block: "nearest" });
        return;
      }
      const below = top + height - bounds.bottom;
      if (bounds.top < top + header || below < options + 80) {
        window.scrollBy({ top: bounds.top - top - header, behavior: "instant" });
      }
    }

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }
    function focus(event: FocusEvent) {
      if (event.target === inputRef.current) schedule();
    }

    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", focus);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    if (document.activeElement === inputRef.current) schedule();
    return () => {
      reset();
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", focus);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [inputRef]);
}
