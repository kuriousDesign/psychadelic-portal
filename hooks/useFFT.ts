"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAudio, type AudioHandle } from "@/hooks/useAudio";

type FFTOptions = {
  bands: number;
  minHz?: number;
  maxHz?: number;
  fftSize?: number;
  smoothing?: number;
};

// Captures system audio via screen-share and writes log-spaced band levels (0..1) into bandsRef.
export function useFFT({
  bands,
  minHz = 20,
  maxHz = 20000,
  fftSize = 2048,
  smoothing = 0.6,
}: FFTOptions) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bandsRef = useRef(new Float32Array(bands));
  const handleRef = useRef<AudioHandle | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const startingRef = useRef(false);
  const { acquire } = useAudio();
  const rafRef = useRef(0);
  const velocityRef = useRef(new Float32Array(bands));
  const prevRef = useRef(new Float32Array(bands));
  const lastRef = useRef(0);

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    const handle = handleRef.current;
    const analyser = analyserRef.current;
    if (handle && analyser) handle.source.disconnect(analyser);
    analyserRef.current = null;
    handleRef.current = null;
    handle?.release();
    bandsRef.current.fill(0);
    velocityRef.current.fill(0);
    setActive(false);
  }, []);

  const start = useCallback(async () => {
    if (handleRef.current || startingRef.current) return;
    startingRef.current = true;
    setError(null);
    try {
      const handle = await acquire(stop);
      handleRef.current = handle;
      const ctx = handle.ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = fftSize;
      analyser.smoothingTimeConstant = smoothing;
      handle.source.connect(analyser);
      analyserRef.current = analyser;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const binHz = ctx.sampleRate / 2 / data.length;
      const ranges = Array.from({ length: bands }, (_, i) => {
        const lo = Math.floor((minHz * Math.pow(maxHz / minHz, i / bands)) / binHz);
        const hi = Math.ceil((minHz * Math.pow(maxHz / minHz, (i + 1) / bands)) / binHz);
        return [lo, Math.min(data.length, Math.max(lo + 1, hi))] as const;
      });

      let last = performance.now();
      const loop = () => {
        analyser.getByteFrequencyData(data);
        const out = bandsRef.current;
        const velocity = velocityRef.current;
        const prev = prevRef.current;
        const now = performance.now();
        const dt = Math.max((now - last) / 1000, 1e-3);
        last = now;
        for (let i = 0; i < bands; i++) {
          const [lo, hi] = ranges[i];
          let peak = 0;
          for (let k = lo; k < hi; k++) peak = Math.max(peak, data[k]);
          out[i] = peak / 255;
          velocity[i] = Math.max(0, (out[i] - prev[i]) / dt);
          prev[i] = out[i];
        }
        rafRef.current = requestAnimationFrame(loop);
      };

      lastRef.current = performance.now();
      setActive(true);
      loop();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio capture failed");
      stop();
    } finally {
      startingRef.current = false;
    }
  }, [bands, minHz, maxHz, fftSize, smoothing, stop, acquire]);

  useEffect(() => stop, [stop]);

  return { active, error, start, stop, bandsRef, velocityRef };
}
