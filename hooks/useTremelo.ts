"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadWorklet, useAudio, type AudioHandle } from "@/hooks/useAudio";

export type TremoloSnapshot = {
  tremoloPulse: number;
  noteLoudness: number;
  envelopeLevel: number;
  rawPulse: number;
  fastDb: number;
  slowDb: number;
  tremoloRateHz: number;
  tremoloDepth: number;
  pitchHz: number;
};

const EMPTY_SNAPSHOT: TremoloSnapshot = {
  tremoloPulse: 0,
  noteLoudness: 0,
  envelopeLevel: 0,
  rawPulse: 0,
  fastDb: -Infinity,
  slowDb: -Infinity,
  tremoloRateHz: 0,
  tremoloDepth: 0,
  pitchHz: 0,
};

export type TremoloOptions = {
  fastCutoffHz?: number;
  slowCutoffHz?: number;
  pulseMin?: number;
  pulseMax?: number;
  dbFloor?: number;
  dbCeil?: number;
  epsilon?: number;
  updateHz?: number;
};

export const FAST_CUTOFF_HZ = 25;

// Keeps roughly the last second of the fast low-pass output (one point every WAVE_STRIDE samples).
const WAVE_STRIDE = 8;
const WAVEFORM_CAPACITY = 6000;

// Runs per-sample one-pole envelope followers and posts a TremoloSnapshot at updateHz.
// Each message also carries the decimated linear fast envelope (the low-pass waveform).
const WORKLET_SOURCE = `
const WAVE_STRIDE = ${WAVE_STRIDE};
const clamp01 = (v) => Math.min(1, Math.max(0, v));

class TremoloEnvelopeProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super();
    this.alphaFast = 1 - Math.exp((-2 * Math.PI * o.fastCutoffHz) / sampleRate);
    this.alphaSlow = 1 - Math.exp((-2 * Math.PI * o.slowCutoffHz) / sampleRate);
    this.pulseMin = o.pulseMin;
    this.pulseMax = o.pulseMax;
    this.dbFloor = o.dbFloor;
    this.dbCeil = o.dbCeil;
    this.epsilon = o.epsilon;
    this.blockSize = Math.max(1, Math.round(sampleRate / o.updateHz));
    this.eFast = 0;
    this.eSlow = 0;
    this.count = 0;
    this.waveBuf = [];
    this.rawBuf = [];
    this.outBuf = [];

    this.sampleIndex = 0;
    this.prevSample = 0;
    this.lastPitchRise = -Infinity;
    this.pitchHz = 0;
    this.lastPulseRise = -Infinity;
    this.tremoloRateHz = 0;
    this.tremoloDepth = 0;
    this.pulseHigh = false;
    this.cycleHi = 0;
    this.cycleLo = 1;
    this.tremoloPulse = 0;
    this.rawPulse = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      const x = channel[i];
      const n = this.sampleIndex++;
      this.eFast += this.alphaFast * (Math.abs(x) - this.eFast);
      this.eSlow += this.alphaSlow * (Math.abs(x) - this.eSlow);
      if (n % WAVE_STRIDE === 0) this.waveBuf.push(this.eFast);

      // Rough pitch: period between rising zero-crossings while the note is audible.
      if (this.prevSample < 0 && x >= 0 && this.eFast > this.epsilon) {
        const hz = sampleRate / (n - this.lastPitchRise);
        if (hz >= 40 && hz <= 1500) this.pitchHz = hz;
        this.lastPitchRise = n;
      }
      this.prevSample = x;

      // Tremolo rate and depth: cycles of the normalized pulse, with hysteresis between 0.4 and 0.6.
      this.rawPulse = this.eFast / (this.eSlow + this.epsilon);
      this.tremoloPulse =
        this.eSlow < this.epsilon
          ? 0
          : clamp01((this.rawPulse - this.pulseMin) / (this.pulseMax - this.pulseMin));

      if (!this.pulseHigh && this.tremoloPulse > 0.6) {
        this.pulseHigh = true;
        const hz = sampleRate / (n - this.lastPulseRise);
        if (hz >= 0.5 && hz <= 10) {
          this.tremoloRateHz = hz;
          this.tremoloDepth = this.cycleHi - this.cycleLo;
        }
        this.lastPulseRise = n;
        this.cycleHi = this.tremoloPulse;
        this.cycleLo = this.tremoloPulse;
      } else if (this.pulseHigh && this.tremoloPulse < 0.4) {
        this.pulseHigh = false;
      }
      this.cycleHi = Math.max(this.cycleHi, this.tremoloPulse);
      this.cycleLo = Math.min(this.cycleLo, this.tremoloPulse);
      if (n % WAVE_STRIDE === 0) {
        this.rawBuf.push(x);
        this.outBuf.push(this.tremoloPulse);
      }
    }

    this.count += channel.length;
    if (this.count < this.blockSize) return true;
    this.count = 0;

    const now = this.sampleIndex;
    const db = 20 * Math.log10(Math.max(this.eSlow, 1e-6));
    const noteLoudness = clamp01((db - this.dbFloor) / (this.dbCeil - this.dbFloor));
    const stale = (last, seconds) => now - last > seconds * sampleRate;

    const fastDb = 20 * Math.log10(Math.max(this.eFast, 1e-6));
    const waveform = Float32Array.from(this.waveBuf);
    this.waveBuf = [];
    const rawWaveform = Float32Array.from(this.rawBuf);
    const outputWaveform = Float32Array.from(this.outBuf);
    this.rawBuf = [];
    this.outBuf = [];
    this.port.postMessage({
      waveform,
      rawWaveform,
      outputWaveform,
      tremoloPulse: this.tremoloPulse,
      noteLoudness,
      envelopeLevel: clamp01((fastDb - this.dbFloor) / (this.dbCeil - this.dbFloor)),
      rawPulse: this.rawPulse,
      fastDb,
      slowDb: db,
      tremoloRateHz: stale(this.lastPulseRise, 3) ? 0 : this.tremoloRateHz,
      tremoloDepth: stale(this.lastPulseRise, 3) ? 0 : this.tremoloDepth,
      pitchHz: stale(this.lastPitchRise, 0.5) ? 0 : this.pitchHz,
    });
    return true;
  }
}

registerProcessor("tremolo-envelope", TremoloEnvelopeProcessor);
`;

// Captures system audio via screen-share and writes two 0..1 control signals into refs:
// tremoloPulseRef follows the tremolo wave (volume-normalized), noteLoudnessRef follows the macro note level.
export function useTremolo({
  fastCutoffHz = FAST_CUTOFF_HZ,
  slowCutoffHz = 0.5,
  pulseMin = 0.2,
  pulseMax = 1.8,
  dbFloor = -80,
  dbCeil = -6,
  epsilon = 0.005,
  updateHz = 60,
}: TremoloOptions = {}) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tremoloPulseRef = useRef(0);
  const noteLoudnessRef = useRef(0);
  const snapshotRef = useRef<TremoloSnapshot>(EMPTY_SNAPSHOT);
  const waveformRef = useRef<number[]>([]);
  const rawWaveformRef = useRef<number[]>([]);
  const outputWaveformRef = useRef<number[]>([]);
  const handleRef = useRef<AudioHandle | null>(null);
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const sinkRef = useRef<GainNode | null>(null);
  const startingRef = useRef(false);
  const { acquire } = useAudio();

  const stop = useCallback(() => {
    const node = nodeRef.current;
    const handle = handleRef.current;
    nodeRef.current = null;
    sinkRef.current?.disconnect();
    sinkRef.current = null;
    if (node) {
      node.port.onmessage = null;
      handle?.source.disconnect(node);
      node.disconnect();
    }
    handleRef.current = null;
    handle?.release();
    tremoloPulseRef.current = 0;
    noteLoudnessRef.current = 0;
    snapshotRef.current = EMPTY_SNAPSHOT;
    waveformRef.current = [];
    rawWaveformRef.current = [];
    outputWaveformRef.current = [];
    setActive(false);
  }, []);

  const start = useCallback(async () => {
    if (handleRef.current || startingRef.current) return;
    startingRef.current = true;
    setError(null);
    try {
      const handle = await acquire(stop);
      handleRef.current = handle;
      await loadWorklet(handle.ctx, "tremolo-envelope", WORKLET_SOURCE);

      const node = new AudioWorkletNode(handle.ctx, "tremolo-envelope", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        processorOptions: {
          fastCutoffHz,
          slowCutoffHz,
          pulseMin,
          pulseMax,
          dbFloor,
          dbCeil,
          epsilon,
          updateHz,
        },
      });
      node.port.onmessage = (event: MessageEvent<TremoloSnapshot & { waveform: Float32Array; rawWaveform: Float32Array; outputWaveform: Float32Array }>) => {
        const { waveform, rawWaveform, outputWaveform, ...snapshot } = event.data;
        snapshotRef.current = snapshot;
        tremoloPulseRef.current = snapshot.tremoloPulse;
        noteLoudnessRef.current = snapshot.noteLoudness;
        const buffer = waveformRef.current;
        for (const v of waveform) buffer.push(v);
        if (buffer.length > WAVEFORM_CAPACITY) buffer.splice(0, buffer.length - WAVEFORM_CAPACITY);
        const raw = rawWaveformRef.current;
        for (const v of rawWaveform) raw.push(v);
        if (raw.length > WAVEFORM_CAPACITY) raw.splice(0, raw.length - WAVEFORM_CAPACITY);
        const output = outputWaveformRef.current;
        for (const v of outputWaveform) output.push(v);
        if (output.length > WAVEFORM_CAPACITY) output.splice(0, output.length - WAVEFORM_CAPACITY);
      };

      // Silent sink: keeps the worklet pulled by the graph without routing the instrument to the speakers.
      const silentSink = handle.ctx.createGain();
      silentSink.gain.value = 0;
      handle.source.connect(node).connect(silentSink).connect(handle.ctx.destination);
      nodeRef.current = node;
      sinkRef.current = silentSink;
      setActive(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio capture failed");
      stop();
    } finally {
      startingRef.current = false;
    }
  }, [fastCutoffHz, slowCutoffHz, pulseMin, pulseMax, dbFloor, dbCeil, epsilon, updateHz, stop, acquire]);

  useEffect(() => stop, [stop]);

  return {
    active,
    error,
    start,
    stop,
    tremoloPulseRef,
    noteLoudnessRef,
    snapshotRef,
    waveformRef,
    rawWaveformRef,
    outputWaveformRef,
  };
}
