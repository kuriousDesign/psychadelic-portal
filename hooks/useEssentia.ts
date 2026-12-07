"use client";

import { useCallback, useRef, useState } from "react";
import Essentia, { type EssentiaVector } from "essentia.js/dist/essentia.js-core.es.js";
import { useAudio, type AudioHandle } from "@/hooks/useAudio";

export const ESSENTIA_HISTORY_LENGTH = 240;
const BASS_BAND_HZ: [number, number] = [20, 250];
const PITCH_MIN_HZ = 40;
const PITCH_MAX_HZ = 2000;

export type EssentiaFeatures = {
  rms: number;
  zeroCrossingRate: number;
  crest: number;
  spectralCentroidHz: number;
  spectralFlatness: number;
  spectralFlux: number;
  bassEnergyRatio: number;
};

export type EssentiaSpectrum = { bins: Float32Array; binHz: number };

export type EssentiaSnapshot = {
  features: EssentiaFeatures;
  pitchHz: number;
  pitchConfidence: number;
  framesPerSec: number;
};

export type EssentiaHistory = Record<string, number[]>;

type EssentiaOptions = {
  bufferSize?: number;
};

// The browser WASM build fetches its .wasm relative to the page, so it is pointed at the copy served from public/essentia/.
let corePromise: Promise<Essentia> | null = null;
function loadCore(): Promise<Essentia> {
  corePromise ??= import("essentia.js/dist/essentia-wasm.web.js").then(async ({ default: factory }) => {
    const wasm = await factory({ locateFile: (path) => `/essentia/${path}` });
    return new Essentia(wasm);
  });
  return corePromise;
}

// Essentia's WASM vectors live on the heap and must be deleted, so every frame frees what it allocates.
function analyzeFrame(core: Essentia, signal: Float32Array, sampleRate: number, size: number) {
  const time: EssentiaVector = core.arrayToVector(signal);
  // Essentia's Crest rejects negative values, so it runs on the rectified frame.
  const magnitude: EssentiaVector = core.arrayToVector(signal.map(Math.abs));
  const windowed = core.Windowing(time, true, size, "hann").frame;
  try {
    const spectrumVec = core.Spectrum(windowed, size).spectrum;
    try {
      const features: EssentiaFeatures = {
        rms: core.RMS(time).rms,
        zeroCrossingRate: core.ZeroCrossingRate(time).zeroCrossingRate,
        crest: core.Crest(magnitude).crest,
        spectralCentroidHz: core.Centroid(spectrumVec, sampleRate / 2).centroid,
        spectralFlatness: core.Flatness(spectrumVec).flatness,
        spectralFlux: core.Flux(spectrumVec, true).flux,
        bassEnergyRatio: core.EnergyBandRatio(spectrumVec, sampleRate, ...BASS_BAND_HZ).energyBandRatio,
      };
      const { pitch, pitchConfidence } = core.PitchYin(time, size, true, PITCH_MAX_HZ, PITCH_MIN_HZ, sampleRate, 1);
      return { features, pitchHz: pitch, pitchConfidence, bins: core.vectorToArray(spectrumVec) };
    } finally {
      spectrumVec.delete();
    }
  } finally {
    windowed.delete();
    magnitude.delete();
    time.delete();
  }
}

// Runs Essentia.js frame-level algorithms on a shared system-audio analyser each frame and publishes features and spectrum.
export function useEssentia({ bufferSize = 2048 }: EssentiaOptions = {}) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const snapshotRef = useRef<EssentiaSnapshot | null>(null);
  const spectrumRef = useRef<EssentiaSpectrum>({ bins: new Float32Array(0), binHz: 0 });
  const historyRef = useRef<EssentiaHistory>({});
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
      const audioPromise = acquire(stop);
      const [handle, core] = await Promise.all([audioPromise, loadCore()]).catch((err: unknown) => {
        void audioPromise.then((h) => h.release(), () => undefined);
        throw err;
      });
      handleRef.current = handle;
      const { ctx } = handle;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = bufferSize;
      handle.source.connect(analyser);
      analyserRef.current = analyser;

      const signal = new Float32Array(bufferSize);
      const history = historyRef.current;
      let frames = 0;
      let windowStart = performance.now();
      let framesPerSec = 0;

      const loop = () => {
        analyser.getFloatTimeDomainData(signal);
        const { features, pitchHz, pitchConfidence, bins } = analyzeFrame(core, signal, ctx.sampleRate, bufferSize);
        spectrumRef.current = { bins, binHz: ctx.sampleRate / bufferSize };

        for (const [name, value] of Object.entries(features)) {
          if (!Number.isFinite(value)) continue;
          const series = history[name] ?? (history[name] = []);
          series.push(value);
          if (series.length > ESSENTIA_HISTORY_LENGTH) series.shift();
        }

        frames++;
        const now = performance.now();
        if (now - windowStart >= 1000) {
          framesPerSec = (frames * 1000) / (now - windowStart);
          frames = 0;
          windowStart = now;
        }

        snapshotRef.current = { features, pitchHz, pitchConfidence, framesPerSec };
        rafRef.current = requestAnimationFrame(loop);
      };

      rafRef.current = requestAnimationFrame(loop);
      setActive(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      startingRef.current = false;
    }
  }, [acquire, stop, bufferSize]);

  return { active, error, start, stop, snapshotRef, spectrumRef, historyRef };
}
