"use client";

import { useCallback, useRef, useState } from "react";
import { PitchDetector } from "pitchy";
import { useAudio, type AudioHandle } from "@/hooks/useAudio";

export const PITCHY_HISTORY_LENGTH = 240;
export const PITCHY_CLARITY_THRESHOLD = 0.9;
const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

export type PitchySnapshot = {
  pitchHz: number;
  clarity: number;
  voiced: boolean;
  volumeDb: number;
  note: string;
  cents: number;
  framesPerSec: number;
};

export type PitchyHistory = {
  // MIDI note number per frame; NaN when unvoiced so traces show gaps.
  midi: number[];
  clarity: number[];
};

type PitchyOptions = {
  bufferSize?: number;
  clarityThreshold?: number;
  minVolumeDb?: number;
};

export function midiFromHz(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

export function noteFromHz(hz: number): { note: string; cents: number } {
  const midi = midiFromHz(hz);
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return { note: `${name}${octave}`, cents: Math.round((midi - rounded) * 100) };
}

// Runs Pitchy (MPM pitch detection) on a shared system-audio analyser each frame and publishes pitch, clarity, and volume.
export function usePitchy({
  bufferSize = 2048,
  clarityThreshold = PITCHY_CLARITY_THRESHOLD,
  minVolumeDb = -50,
}: PitchyOptions = {}) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const snapshotRef = useRef<PitchySnapshot | null>(null);
  const historyRef = useRef<PitchyHistory>({ midi: [], clarity: [] });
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
    historyRef.current = { midi: [], clarity: [] };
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

      const detector = PitchDetector.forFloat32Array(bufferSize);
      detector.clarityThreshold = clarityThreshold;
      detector.minVolumeDecibels = minVolumeDb;
      const signal = new Float32Array(bufferSize);
      let frames = 0;
      let windowStart = performance.now();
      let framesPerSec = 0;

      const loop = () => {
        analyser.getFloatTimeDomainData(signal);
        const [pitchHz, clarity] = detector.findPitch(signal, ctx.sampleRate);
        let sum = 0;
        for (let i = 0; i < signal.length; i++) sum += signal[i] * signal[i];
        const volumeDb = 10 * Math.log10(Math.max(sum / signal.length, 1e-12));
        const voiced = clarity >= clarityThreshold && Number.isFinite(pitchHz);
        const { note, cents } = voiced ? noteFromHz(pitchHz) : { note: "—", cents: 0 };

        const history = historyRef.current;
        history.midi.push(voiced ? midiFromHz(pitchHz) : NaN);
        history.clarity.push(clarity);
        if (history.midi.length > PITCHY_HISTORY_LENGTH) {
          history.midi.shift();
          history.clarity.shift();
        }

        frames++;
        const now = performance.now();
        if (now - windowStart >= 1000) {
          framesPerSec = (frames * 1000) / (now - windowStart);
          frames = 0;
          windowStart = now;
        }

        snapshotRef.current = {
          pitchHz: voiced ? pitchHz : 0,
          clarity,
          voiced,
          volumeDb,
          note,
          cents,
          framesPerSec,
        };
        rafRef.current = requestAnimationFrame(loop);
      };

      rafRef.current = requestAnimationFrame(loop);
      setActive(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      startingRef.current = false;
    }
  }, [acquire, stop, bufferSize, clarityThreshold, minVolumeDb]);

  return { active, error, start, stop, snapshotRef, historyRef };
}
