"use client";

import { useEffect, useRef, type RefObject } from "react";

export type MouseState = {
  /** Pixel position relative to the viewport. */
  x: number;
  y: number;
  /** Position normalized to 0..1 across the viewport. */
  nx: number;
  ny: number;
  /** False once the pointer leaves the window. */
  inside: boolean;
};

/**
 * Tracks the mouse across the whole display. The state lives in a ref rather
 * than React state so that high-frequency updates don't trigger re-renders;
 * read `ref.current` from an animation loop instead.
 */
export function useMouse(): RefObject<MouseState> {
  const state = useRef<MouseState>({
    x: 0,
    y: 0,
    nx: 0.5,
    ny: 0.5,
    inside: false,
  });

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const s = state.current;
      s.x = event.clientX;
      s.y = event.clientY;
      s.nx = event.clientX / window.innerWidth;
      s.ny = event.clientY / window.innerHeight;
      s.inside = true;
    };

    const onPointerLeave = () => {
      state.current.inside = false;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerLeave);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener(
        "pointerleave",
        onPointerLeave,
      );
    };
  }, []);

  return state;
}
