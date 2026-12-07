"use client";

import { useCallback, useRef, useState } from "react";
import Meyda, { type MeydaAudioFeature, type MeydaFeaturesObject } from "meyda";
import { useAudio, type AudioHandle } from "@/hooks/useAudio";

export const MEYDA_DEFAULT_FEATURES: MeydaAudioFeature[] = [
  "amplitudeSpectrum",
  "rms",
  "energy",
  "zcr",
  "spectralCentroid",
  "spectralFlatness",
  "spectralRolloff",
  "loudness",
];

export type MeydaFeatureStats = { latest: number; min: number; max: number };

export const MEYDA_HISTORY_LENGTH = 240;

export type MeydaSpectrum = { bins: Float32Array; binHz: number };

export type MeydaSnapshot = {
  features: Partial<MeydaFeaturesObject>;
  stats: Record<string, MeydaFeatureStats>;
  framesPerSec: number;
};

type MeydaOptions = {
  features?: MeydaAudioFeature[];
  bufferSize?: number;
};

// Loudness reports an object; its total is the scalar used for diagnostics.
function toScalar(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "total" in value && typeof value.total === "number") {
    return value.total;
  }
  return null;
}

// Pulls frames from a shared system-audio source and runs Meyda feature extraction on each one.
export function useMeyda({ features = MEYDA_DEFAULT_FEATURES, bufferSize = 1024 }: MeydaOptions = {}) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const snapshotRef = useRef<MeydaSnapshot | null>(null);
  const spectrumRef = useRef<MeydaSpectrum>({ bins: new Float32Array(0), binHz: 0 });
  const historyRef = useRef<Record<string, number[]>>({});
  const handleRef = useRef<AudioHandle | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef(0);
  const startingRef = useRef(false);
  const { acquire } = useAudio();

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    const handle = handleRef.current;
    const analyser = analyserRef.current;
    if (handle && analyser) handle.source.disconnect(analyser);
    analyserRef.current = null;
    handleRef.current = null;
    handle?.release();
    snapshotRef.current = null;
    spectrumRef.current = { bins: new Float32Array(0), binHz: 0 };
    historyRef.current = {};
    setActive(false);
  }, []);

  const start = useCallback(async () => {
    if (handleRef.current || startingRef.current) return;
    startingRef.current = true;
    setError(null);
    try {
      const handle = await acquire(stop);
      handleRef.current = handle;
      const { ctx } = handle;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = bufferSize;
      handle.source.connect(analyser);
      analyserRef.current = analyser;

      const signal = new Float32Array(bufferSize);
      const stats: Record<string, MeydaFeatureStats> = {};
      let frames = 0;
      let windowStart = performance.now();
      let framesPerSec = 0;

      const loop = () => {
        analyser.getFloatTimeDomainData(signal);
        Meyda.bufferSize = bufferSize;
        Meyda.sampleRate = ctx.sampleRate;
        const extracted = Meyda.extract(features, signal) ?? {};

        if (extracted.amplitudeSpectrum) {
          spectrumRef.current = { bins: extracted.amplitudeSpectrum, binHz: ctx.sampleRate / bufferSize };
        }

        const history = historyRef.current;
        for (const [key, value] of Object.entries(extracted)) {
          const scalar = toScalar(value);
          if (scalar === null || !Number.isFinite(scalar)) continue;
          const prev = stats[key];
          stats[key] = {
            latest: scalar,
            min: prev ? Math.min(prev.min, scalar) : scalar,
            max: prev ? Math.max(prev.max, scalar) : scalar,
          };
          const series = history[key] ?? (history[key] = []);
          series.push(scalar);
          if (series.length > MEYDA_HISTORY_LENGTH) series.shift();
        }

        frames++;
        const now = performance.now();
        if (now - windowStart >= 1000) {
          framesPerSec = (frames * 1000) / (now - windowStart);
          frames = 0;
          windowStart = now;
        }

        snapshotRef.current = { features: extracted, stats: { ...stats }, framesPerSec };
        rafRef.current = requestAnimationFrame(loop);
      };

      rafRef.current = requestAnimationFrame(loop);
      setActive(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      startingRef.current = false;
    }
  }, [acquire, stop, bufferSize, features]);

  return { active, error, start, stop, snapshotRef, spectrumRef, historyRef };
}
