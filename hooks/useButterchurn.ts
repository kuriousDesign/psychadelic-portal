"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAudio, type AudioHandle } from "@/hooks/useAudio";
import type { ButterchurnVisualizer } from "butterchurn";

export const BUTTERCHURN_BLEND_SECONDS = 2;

type PresetMap = Record<string, unknown>;

// Presets are a large static bundle, so they are loaded once on first use and shared across mounts.
let presetsPromise: Promise<PresetMap> | null = null;
function loadPresets(): Promise<PresetMap> {
  presetsPromise ??= import("butterchurn-presets").then((m) => m.default.getPresets());
  return presetsPromise;
}

// Renders a Butterchurn (Milkdrop) visualizer driven by the shared system-audio stream, on the canvas the caller attaches.
export function useButterchurn() {
  const { acquire } = useAudio();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [presetNames, setPresetNames] = useState<string[]>([]);
  const [presetName, setPresetNameState] = useState("");
  const presetsRef = useRef<PresetMap>({});
  const presetNameRef = useRef("");
  const visualizerRef = useRef<ButterchurnVisualizer | null>(null);
  const handleRef = useRef<AudioHandle | null>(null);
  const rafRef = useRef(0);
  const startingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadPresets()
      .then((presets) => {
        if (cancelled) return;
        const names = Object.keys(presets).sort();
        presetsRef.current = presets;
        presetNameRef.current = names[0] ?? "";
        setPresetNames(names);
        setPresetNameState(names[0] ?? "");
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(`Failed to load presets: ${err instanceof Error ? err.message : String(err)}`);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    const handle = handleRef.current;
    const visualizer = visualizerRef.current;
    if (visualizer && handle) visualizer.disconnectAudio(handle.source);
    handleRef.current = null;
    visualizerRef.current = null;
    handle?.release();
    setActive(false);
  }, []);

  const start = useCallback(async () => {
    if (handleRef.current || startingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    startingRef.current = true;
    setError(null);
    try {
      // acquire() runs before the first await so the screen-share picker still belongs to the click.
      const audioPromise = acquire(stop);
      const [handle, butterchurn] = await Promise.all([
        audioPromise,
        import("butterchurn").then((m) => m.default),
      ]).catch((err: unknown) => {
        void audioPromise.then((h) => h.release(), () => undefined);
        throw err;
      });
      let visualizer: ButterchurnVisualizer;
      try {
        visualizer = butterchurn.createVisualizer(handle.ctx, canvas, {
          width: window.innerWidth,
          height: window.innerHeight,
        });
      } catch (err) {
        handle.release();
        throw new Error(`Butterchurn needs WebGL 2: ${err instanceof Error ? err.message : String(err)}`);
      }
      visualizer.connectAudio(handle.source);
      const preset = presetsRef.current[presetNameRef.current];
      if (preset) visualizer.loadPreset(preset, 0);

      handleRef.current = handle;
      visualizerRef.current = visualizer;
      setActive(true);

      const frame = () => {
        visualizer.render();
        rafRef.current = requestAnimationFrame(frame);
      };
      frame();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      startingRef.current = false;
    }
  }, [acquire, stop]);

  const selectPreset = useCallback((name: string) => {
    presetNameRef.current = name;
    setPresetNameState(name);
    const visualizer = visualizerRef.current;
    const preset = presetsRef.current[name];
    if (visualizer && preset) visualizer.loadPreset(preset, BUTTERCHURN_BLEND_SECONDS);
  }, []);

  const randomPreset = useCallback(() => {
    if (presetNames.length === 0) return;
    const name = presetNames[Math.floor(Math.random() * presetNames.length)];
    selectPreset(name);
  }, [presetNames, selectPreset]);

  useEffect(() => {
    const onResize = () => visualizerRef.current?.setRendererSize(window.innerWidth, window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => stop, [stop]);

  return { canvasRef, active, error, presetNames, presetName, start, stop, selectPreset, randomPreset };
}
