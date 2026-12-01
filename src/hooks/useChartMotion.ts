"use client";

import { useEffect, useRef, useState } from "react";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Flips to true the first time the element scrolls into view, then stays true. */
export function useInViewOnce<T extends HTMLElement>(threshold = 0.35) {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setInView(true);
        obs.disconnect();
      },
      { threshold }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [threshold]);

  return [ref, inView] as const;
}

/**
 * Walks through steps 0..durations.length-1, holding each for the given ms, then loops.
 * Does nothing until `active`. With reduced motion it rests on the final step.
 */
export function useStepLoop(active: boolean, durations: number[]) {
  const [step, setStep] = useState(0);
  const key = durations.join(",");

  useEffect(() => {
    if (!active) return;
    const list = key.split(",").map(Number);
    if (prefersReducedMotion()) {
      setStep(list.length - 1);
      return;
    }
    let i = 0;
    let timer = 0;
    const tick = () => {
      setStep(i);
      timer = window.setTimeout(() => {
        i = (i + 1) % list.length;
        tick();
      }, list[i]);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [active, key]);

  return step;
}
