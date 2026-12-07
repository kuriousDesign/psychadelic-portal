"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadWorklet, useAudio, type AudioHandle } from "@/hooks/useAudio";

export type TremoloV2Snapshot = {
  envelope: number;
  level: number;
  brightness: number;
};

const EMPTY_SNAPSHOT: TremoloV2Snapshot = { envelope: 0, level: 0, brightness: 0 };

export type TremoloV2Options = {
  lowPassHz?: number;
  noiseFloor?: number;
  maxStrumPeak?: number;
  gamma?: number;
  updateHz?: number;
  gain?: number;
};

export const TREMOLO_V2_LOW_PASS_HZ = 15;

// Keeps roughly the last second of the envelope (one point every WAVE_STRIDE samples).
const WAVE_STRIDE = 8;
const WAVEFORM_CAPACITY = 6000;

// Full-wave rectify, smooth with a one-pole low-pass, then emit the level once per block (updateHz).
// level = clamp((envelope - noiseFloor) / (maxStrumPeak - noiseFloor), 0, 1); brightness = level^gamma.
const WORKLET_SOURCE = `
const WAVE_STRIDE = ${WAVE_STRIDE};
const clamp01 = (v) => Math.min(1, Math.max(0, v));

class TremoloEnvelopeV2Processor extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super();
    this.alpha = 1 - Math.exp((-2 * Math.PI * o.lowPassHz) / sampleRate);
    this.noiseFloor = o.noiseFloor;
    this.span = Math.max(1e-9, o.maxStrumPeak - o.noiseFloor);
    this.gamma = o.gamma;
    this.gain = o.gain;
    this.port.onmessage = (event) => {
      if (typeof event.data?.gain === "number") this.gain = event.data.gain;
    };
    this.blockSize = Math.max(1, Math.round(sampleRate / o.updateHz));
    this.envelope = 0;
    this.sampleIndex = 0;
    this.count = 0;
    this.waveBuf = [];
    this.rawBuf = [];
    this.outBuf = [];
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      this.envelope += this.alpha * (Math.abs(channel[i]) - this.envelope);
      if (this.sampleIndex++ % WAVE_STRIDE === 0) {
        this.waveBuf.push(this.envelope);
        this.rawBuf.push(channel[i]);
        this.outBuf.push(Math.pow(clamp01(((this.envelope - this.noiseFloor) / this.span) * this.gain), this.gamma));
      }
    }

    this.count += channel.length;
    if (this.count < this.blockSize) return true;
    this.count = 0;

    const level = clamp01(((this.envelope - this.noiseFloor) / this.span) * this.gain);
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
      envelope: this.envelope,
      level,
      brightness: Math.pow(level, this.gamma),
    });
    return true;
  }
}

registerProcessor("tremolo-envelope-v2", TremoloEnvelopeV2Processor);
`;

// Captures system audio via screen-share and writes a 0..1 brightness into brightnessRef.
// levelRef holds the pre-gamma level, and snapshotRef holds the latest full snapshot.
export function useTremeloV2({
  lowPassHz = TREMOLO_V2_LOW_PASS_HZ,
  noiseFloor = 0.005,
  maxStrumPeak = 0.5,
  gamma = 1.7,
  updateHz = 60,
  gain = 1,
}: TremoloV2Options = {}) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const brightnessRef = useRef(0);
  const levelRef = useRef(0);
  const snapshotRef = useRef<TremoloV2Snapshot>(EMPTY_SNAPSHOT);
  const waveformRef = useRef<number[]>([]);
  const rawWaveformRef = useRef<number[]>([]);
  const outputWaveformRef = useRef<number[]>([]);
  const handleRef = useRef<AudioHandle | null>(null);
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const sinkRef = useRef<GainNode | null>(null);
  const startingRef = useRef(false);
  const gainRef = useRef(gain);
  const { acquire } = useAudio();

  useEffect(() => {
    gainRef.current = gain;
    nodeRef.current?.port.postMessage({ gain });
  }, [gain]);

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
    brightnessRef.current = 0;
    levelRef.current = 0;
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
      await loadWorklet(handle.ctx, "tremolo-envelope-v2", WORKLET_SOURCE);

      const node = new AudioWorkletNode(handle.ctx, "tremolo-envelope-v2", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        processorOptions: { lowPassHz, noiseFloor, maxStrumPeak, gamma, updateHz, gain: gainRef.current },
      });
      node.port.onmessage = (event: MessageEvent<TremoloV2Snapshot & { waveform: Float32Array; rawWaveform: Float32Array; outputWaveform: Float32Array }>) => {
        const { waveform, rawWaveform, outputWaveform, ...snapshot } = event.data;
        snapshotRef.current = snapshot;
        brightnessRef.current = snapshot.brightness;
        levelRef.current = snapshot.level;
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
  }, [lowPassHz, noiseFloor, maxStrumPeak, gamma, updateHz, stop, acquire]);

  useEffect(() => stop, [stop]);

  return {
    active,
    error,
    start,
    stop,
    brightnessRef,
    levelRef,
    snapshotRef,
    waveformRef,
    rawWaveformRef,
    outputWaveformRef,
  };
}
