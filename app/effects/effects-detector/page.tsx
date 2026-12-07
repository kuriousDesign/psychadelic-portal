"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useAudio } from "@/hooks/useAudio";
import { useTremolo, type TremoloSnapshot } from "@/hooks/useTremelo";
import { useTremeloV2, type TremoloV2Snapshot } from "@/hooks/useTremeloV2";
import { useMeyda, type MeydaSnapshot, type MeydaSpectrum } from "@/hooks/useMeyda";
import { usePitchy, PITCHY_CLARITY_THRESHOLD, type PitchySnapshot, type PitchyHistory } from "@/hooks/usePitchy";
import { useEssentia, type EssentiaSnapshot, type EssentiaSpectrum, type EssentiaHistory } from "@/hooks/useEssentia";

type Readout = { label: string; value: string };

type OutputPanelProps<T> = {
  title: string;
  description: string;
  snapshotRef: RefObject<T>;
  rawRef: RefObject<number[]>;
  outputRef: RefObject<number[]>;
  outputLabel: string;
  controls?: ReactNode;
  light: (snapshot: T) => number;
  describe: (snapshot: T) => Readout[];
};

const POLL_MS = 100;

type TraceProps = {
  label: string;
  source: RefObject<number[]>;
  range: "bipolar" | "unit";
  color: string;
};

// Draws the buffer each frame: bipolar traces auto-scale to their recent peak; unit traces are fixed to 0..1.
function SignalTrace({ label, source, range, color }: TraceProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    let peak = 0.01;

    const draw = () => {
      const { width, height } = canvas;
      const points = source.current;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = "rgba(161, 161, 170, 0.4)";
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();

      if (points.length > 1) {
        let scale = 1;
        if (range === "bipolar") {
          let max = 0;
          for (const v of points) max = Math.max(max, Math.abs(v));
          peak = Math.max(max, peak * 0.98, 0.01);
          scale = peak;
        }
        const mid = height / 2;
        ctx.strokeStyle = color;
        ctx.beginPath();
        points.forEach((v, i) => {
          const x = (i / (points.length - 1)) * width;
          const norm = range === "bipolar" ? v / scale : v;
          const level = range === "bipolar" ? 0 : Math.min(1, Math.max(0, norm));
          const y = range === "bipolar" ? mid - norm * mid : height - level * height;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        });
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [source, range, color]);

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-zinc-500">{label}</span>
      <canvas
        ref={canvasRef}
        width={600}
        height={100}
        className="h-24 w-full rounded-lg border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900"
      />
    </div>
  );
}

function fmtDb(db: number) {
  return Number.isFinite(db) ? `${db.toFixed(1)} dB` : "-∞ dB";
}

function fmt(n: number) {
  return n.toFixed(3);
}

function describeV1(s: TremoloSnapshot): Readout[] {
  return [
    { label: "Tremolo pulse", value: fmt(s.tremoloPulse) },
    { label: "Envelope level", value: fmt(s.envelopeLevel) },
    { label: "Note loudness", value: fmt(s.noteLoudness) },
    { label: "Raw pulse", value: fmt(s.rawPulse) },
    { label: "Fast", value: fmtDb(s.fastDb) },
    { label: "Slow", value: fmtDb(s.slowDb) },
    { label: "Tremolo rate", value: `${s.tremoloRateHz.toFixed(2)} Hz` },
    { label: "Tremolo depth", value: fmt(s.tremoloDepth) },
    { label: "Pitch", value: `${s.pitchHz.toFixed(1)} Hz` },
  ];
}

function describeV2(s: TremoloV2Snapshot): Readout[] {
  return [
    { label: "Envelope", value: fmt(s.envelope) },
    { label: "Level", value: fmt(s.level) },
    { label: "Brightness", value: fmt(s.brightness) },
  ];
}

const lightV1 = (s: TremoloSnapshot) => s.envelopeLevel;
const lightV2 = (s: TremoloV2Snapshot) => s.brightness;

const MEYDA_UNITS: Record<string, string> = {
  spectralCentroid: "Hz",
  spectralRolloff: "Hz",
};

const SPECTRUM_MAX_HZ = 8000;
const SPECTRUM_RANGE_DB = 60;

// Spectrum shown in dB relative to the loudest bin of the current frame, so the shape stays visible at any volume.
function SpectrumBars({ source }: { source: RefObject<MeydaSpectrum> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    const draw = () => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const { bins, binHz } = source.current;
      if (bins.length > 0 && binHz > 0) {
        const count = Math.min(bins.length, Math.floor(SPECTRUM_MAX_HZ / binHz));
        let peak = 1e-12;
        for (let i = 0; i < count; i++) peak = Math.max(peak, bins[i]);
        const peakDb = 20 * Math.log10(peak);
        const barWidth = width / count;
        ctx.fillStyle = "#34d399";
        for (let i = 0; i < count; i++) {
          const db = 20 * Math.log10(Math.max(bins[i], 1e-12));
          const level = Math.min(1, Math.max(0, (db - (peakDb - SPECTRUM_RANGE_DB)) / SPECTRUM_RANGE_DB));
          const barHeight = height * level;
          ctx.fillRect(i * barWidth, height - barHeight, Math.max(barWidth - 0.5, 0.5), barHeight);
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [source]);

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-zinc-500">Amplitude spectrum · 0–8 kHz · {SPECTRUM_RANGE_DB} dB range</span>
      <canvas
        ref={canvasRef}
        width={600}
        height={140}
        className="h-36 w-full rounded-lg bg-zinc-100 dark:bg-zinc-900"
      />
    </div>
  );
}

// Tiny trace of a feature's recent history, auto-scaled to its own min and max.
function Sparkline({ source, name }: { source: RefObject<Record<string, number[]>>; name: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    const draw = () => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const values = source.current[name] ?? [];
      if (values.length > 1) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of values) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
        const span = hi - lo || 1;
        ctx.strokeStyle = "#60a5fa";
        ctx.beginPath();
        values.forEach((v, i) => {
          const x = (i / (values.length - 1)) * width;
          const y = height - ((v - lo) / span) * height;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [source, name]);

  return <canvas ref={canvasRef} width={160} height={28} className="h-7 w-40" />;
}

// Diagnostics for Meyda features: spectrum, plus latest/min/max and a sparkline history per scalar feature.
function MeydaPanel({
  snapshotRef,
  spectrumRef,
  historyRef,
}: {
  snapshotRef: RefObject<MeydaSnapshot | null>;
  spectrumRef: RefObject<MeydaSpectrum>;
  historyRef: RefObject<Record<string, number[]>>;
}) {
  const [snapshot, setSnapshot] = useState<MeydaSnapshot | null>(null);

  useEffect(() => {
    const poll = () => setSnapshot(snapshotRef.current);
    poll();
    const id = window.setInterval(poll, POLL_MS);
    return () => window.clearInterval(id);
  }, [snapshotRef]);

  const rows = snapshot ? Object.entries(snapshot.stats) : [];

  return (
    <section className="flex w-full max-w-5xl flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">Meyda features</h2>
          <p className="text-sm text-zinc-500">Feature diagnostics on the shared audio</p>
        </div>
        <span className="font-mono text-sm text-zinc-500">
          {snapshot ? `${snapshot.framesPerSec.toFixed(1)} extractions/s` : "Idle"}
        </span>
      </div>
      <SpectrumBars source={spectrumRef} />
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-500">No feature frames yet.</p>
      ) : (
        <table className="w-full font-mono text-sm">
          <thead className="text-left text-zinc-500">
            <tr>
              <th className="py-1 font-normal">Feature</th>
              <th className="py-1 font-normal">History</th>
              <th className="py-1 text-right font-normal">Latest</th>
              <th className="py-1 text-right font-normal">Min</th>
              <th className="py-1 text-right font-normal">Max</th>
            </tr>
          </thead>
          <tbody className="text-zinc-900 dark:text-zinc-100">
            {rows.map(([name, s]) => {
              const unit = MEYDA_UNITS[name] ?? "";
              return (
                <tr key={name} className="border-t border-zinc-200 dark:border-zinc-800">
                  <td className="py-1">{name}</td>
                  <td className="py-1">
                    <Sparkline source={historyRef} name={name} />
                  </td>
                  <td className="py-1 text-right">{`${s.latest.toFixed(4)}${unit ? ` ${unit}` : ""}`}</td>
                  <td className="py-1 text-right">{s.min.toFixed(4)}</td>
                  <td className="py-1 text-right">{s.max.toFixed(4)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

// Pitch trace over time in MIDI note units; unvoiced frames are gaps. Range auto-fits the recent notes, at least one octave.
function PitchTrace({ source }: { source: RefObject<PitchyHistory> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    const draw = () => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const { midi } = source.current;
      let lo = Infinity;
      let hi = -Infinity;
      for (const m of midi) {
        if (!Number.isFinite(m)) continue;
        lo = Math.min(lo, m);
        hi = Math.max(hi, m);
      }
      if (lo <= hi) {
        const span = Math.max(hi - lo, 12);
        const base = (lo + hi) / 2 - span / 2;
        const y = (m: number) => height - ((m - base) / span) * height;
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 2;
        ctx.beginPath();
        let pen = false;
        midi.forEach((m, i) => {
          if (!Number.isFinite(m)) {
            pen = false;
            return;
          }
          const x = (i / (midi.length - 1)) * width;
          if (pen) ctx.lineTo(x, y(m));
          else ctx.moveTo(x, y(m));
          pen = true;
        });
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [source]);

  return <canvas ref={canvasRef} width={600} height={100} className="h-24 w-full rounded-lg bg-zinc-100 dark:bg-zinc-900" />;
}

// Clarity over time on a 0..1 scale, with the voicing threshold drawn as a dashed line.
function ClarityTrace({ source }: { source: RefObject<PitchyHistory> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    const draw = () => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const { clarity } = source.current;
      const thresholdY = height - PITCHY_CLARITY_THRESHOLD * height;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "#71717a";
      ctx.beginPath();
      ctx.moveTo(0, thresholdY);
      ctx.lineTo(width, thresholdY);
      ctx.stroke();
      ctx.setLineDash([]);
      if (clarity.length > 1) {
        ctx.strokeStyle = "#34d399";
        ctx.beginPath();
        clarity.forEach((c, i) => {
          const x = (i / (clarity.length - 1)) * width;
          const y = height - Math.min(1, Math.max(0, c)) * height;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [source]);

  return <canvas ref={canvasRef} width={600} height={100} className="h-24 w-full rounded-lg bg-zinc-100 dark:bg-zinc-900" />;
}

function Meter({ label, value, display }: { label: string; value: number; display: string }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between font-mono text-xs text-zinc-500">
        <span>{label}</span>
        <span className="text-zinc-900 dark:text-zinc-100">{display}</span>
      </div>
      <div className="h-2 w-full rounded bg-zinc-200 dark:bg-zinc-800">
        <div
          className="h-2 rounded bg-emerald-500"
          style={{ width: `${Math.min(1, Math.max(0, value)) * 100}%` }}
        />
      </div>
    </div>
  );
}

const ESSENTIA_UNITS: Record<string, string> = {
  spectralCentroidHz: "Hz",
};

// Essentia.js diagnostics: shared spectrum, bass-band and flatness meters, and a sparkline history per feature.
function EssentiaPanel({
  snapshotRef,
  spectrumRef,
  historyRef,
}: {
  snapshotRef: RefObject<EssentiaSnapshot | null>;
  spectrumRef: RefObject<EssentiaSpectrum>;
  historyRef: RefObject<EssentiaHistory>;
}) {
  const [snapshot, setSnapshot] = useState<EssentiaSnapshot | null>(null);

  useEffect(() => {
    const poll = () => setSnapshot(snapshotRef.current);
    poll();
    const id = window.setInterval(poll, POLL_MS);
    return () => window.clearInterval(id);
  }, [snapshotRef]);

  const features = snapshot?.features;

  return (
    <section className="flex w-full max-w-5xl flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">Essentia.js features</h2>
          <p className="text-sm text-zinc-500">Frame-level algorithms on the shared audio</p>
        </div>
        <span className="font-mono text-sm text-zinc-500">
          {snapshot ? `${snapshot.framesPerSec.toFixed(1)} frames/s` : "Idle"}
        </span>
      </div>
      <SpectrumBars source={spectrumRef} />
      <div className="grid gap-4 md:grid-cols-2">
        <Meter
          label="Bass energy ratio (20–250 Hz)"
          value={features?.bassEnergyRatio ?? 0}
          display={features ? features.bassEnergyRatio.toFixed(3) : "—"}
        />
        <Meter
          label="Spectral flatness"
          value={features?.spectralFlatness ?? 0}
          display={features ? features.spectralFlatness.toFixed(3) : "—"}
        />
      </div>
      {!features ? (
        <p className="text-sm text-zinc-500">No feature frames yet.</p>
      ) : (
        <table className="w-full font-mono text-sm">
          <thead className="text-left text-zinc-500">
            <tr>
              <th className="py-1 font-normal">Feature</th>
              <th className="py-1 font-normal">History</th>
              <th className="py-1 text-right font-normal">Latest</th>
            </tr>
          </thead>
          <tbody className="text-zinc-900 dark:text-zinc-100">
            {Object.entries(features).map(([name, value]) => (
              <tr key={name} className="border-t border-zinc-200 dark:border-zinc-800">
                <td className="py-1">{name}</td>
                <td className="py-1">
                  <Sparkline source={historyRef} name={name} />
                </td>
                <td className="py-1 text-right">{`${value.toFixed(4)}${ESSENTIA_UNITS[name] ? ` ${ESSENTIA_UNITS[name]}` : ""}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// Pitchy readouts: note name with a cents gauge, clarity and volume meters, and pitch and clarity traces over time.
function PitchyPanel({
  snapshotRef,
  historyRef,
}: {
  snapshotRef: RefObject<PitchySnapshot | null>;
  historyRef: RefObject<PitchyHistory>;
}) {
  const [snapshot, setSnapshot] = useState<PitchySnapshot | null>(null);

  useEffect(() => {
    const poll = () => setSnapshot(snapshotRef.current);
    poll();
    const id = window.setInterval(poll, POLL_MS);
    return () => window.clearInterval(id);
  }, [snapshotRef]);

  const voiced = snapshot?.voiced ?? false;
  const cents = snapshot?.cents ?? 0;

  return (
    <section className="flex w-full max-w-5xl flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">Pitchy pitch detection</h2>
          <p className="text-sm text-zinc-500">McLeod pitch method on the shared audio</p>
        </div>
        <span className="font-mono text-sm text-zinc-500">
          {snapshot ? `${snapshot.framesPerSec.toFixed(1)} extractions/s` : "Idle"}
        </span>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <div className="flex items-baseline gap-4">
            <span className="font-mono text-5xl font-semibold text-zinc-900 dark:text-zinc-50">
              {voiced ? snapshot?.note : "—"}
            </span>
            <span className="font-mono text-lg text-zinc-500">
              {voiced ? `${snapshot?.pitchHz.toFixed(1)} Hz` : "unvoiced"}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex justify-between font-mono text-xs text-zinc-500">
              <span>−50¢</span>
              <span className="text-zinc-900 dark:text-zinc-100">{voiced ? `${cents > 0 ? "+" : ""}${cents}¢` : "0¢"}</span>
              <span>+50¢</span>
            </div>
            <div className="relative h-2 w-full rounded bg-zinc-200 dark:bg-zinc-800">
              <div className="absolute left-1/2 top-0 h-2 w-px bg-zinc-500" />
              {voiced && (
                <div
                  className="absolute top-0 h-2 w-1 rounded bg-emerald-500"
                  style={{ left: `calc(${((Math.min(50, Math.max(-50, cents)) + 50) / 100) * 100}% - 2px)` }}
                />
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-col justify-center gap-4">
          <Meter
            label="Clarity"
            value={snapshot?.clarity ?? 0}
            display={(snapshot?.clarity ?? 0).toFixed(3)}
          />
          <Meter
            label="Volume"
            value={((snapshot?.volumeDb ?? -60) + 60) / 60}
            display={`${(snapshot?.volumeDb ?? -60).toFixed(1)} dB`}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-zinc-500">Pitch over time · MIDI note</span>
        <PitchTrace source={historyRef} />
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-zinc-500">
          Clarity over time · dashed line = voiced threshold ({PITCHY_CLARITY_THRESHOLD})
        </span>
        <ClarityTrace source={historyRef} />
      </div>
    </section>
  );
}

function OutputPanel<T>({
  title,
  description,
  snapshotRef,
  rawRef,
  outputRef,
  outputLabel,
  controls,
  light,
  describe,
}: OutputPanelProps<T>) {
  const [snapshot, setSnapshot] = useState<T | null>(null);

  useEffect(() => {
    const poll = () => setSnapshot(snapshotRef.current);
    poll();
    const id = window.setInterval(poll, POLL_MS);
    return () => window.clearInterval(id);
  }, [snapshotRef]);

  const level = snapshot === null ? 0 : Math.min(1, Math.max(0, light(snapshot)));
  const channel = Math.round(level * 255);

  return (
    <section className="flex w-full flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">{title}</h2>
        <p className="text-sm text-zinc-500">{description}</p>
      </div>
      <div
        className="h-32 w-full rounded-xl border border-zinc-300 dark:border-zinc-700"
        style={{ backgroundColor: `rgb(${channel}, 0, 0)` }}
        aria-label={`${title} light preview`}
      />
      <SignalTrace label="Raw audio" source={rawRef} range="bipolar" color="#60a5fa" />
      <SignalTrace label={outputLabel} source={outputRef} range="unit" color="#f87171" />
      {controls}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 font-mono text-sm">
        {snapshot !== null &&
          describe(snapshot).map((r) => (
            <div key={r.label} className="flex justify-between gap-2">
              <dt className="text-zinc-500">{r.label}</dt>
              <dd className="text-zinc-900 dark:text-zinc-100">{r.value}</dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

export default function EffectsDetectorPage() {
  const v1 = useTremolo();
  const [v2Gain, setV2Gain] = useState(1);
  const v2 = useTremeloV2({ gain: v2Gain });
  const meyda = useMeyda();
  const pitchy = usePitchy();
  const essentia = useEssentia();
  const audio = useAudio();
  const active = v1.active || v2.active || meyda.active || pitchy.active || essentia.active;
  const error = v1.error ?? v2.error ?? meyda.error ?? pitchy.error ?? essentia.error;

  const toggle = () => {
    if (active) {
      v1.stop();
      v2.stop();
      meyda.stop();
      pitchy.stop();
      essentia.stop();
    } else {
      void v1.start();
      void v2.start();
      void meyda.start();
      void pitchy.start();
      void essentia.start();
    }
  };

  return (
    <main className="flex flex-1 flex-col items-center gap-8 bg-zinc-50 px-4 pb-16 pt-20 font-sans dark:bg-black">
      <header className="flex flex-col items-center gap-3 text-center">
        <Link href="/" className="text-sm text-zinc-500 hover:underline">
          ← Home
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          Effects Detector
        </h1>
        <p className="max-w-xl text-zinc-600 dark:text-zinc-400">
          Compares the tremolo v1 (dynamic normalization) and v2 (fixed gain + noise floor) outputs, plus Meyda, Pitchy, and Essentia.js diagnostics, on the same shared audio.
        </p>
        <button
          type="button"
          onClick={toggle}
          className="mt-2 rounded-full bg-zinc-900 px-6 py-2 text-sm font-medium text-white dark:bg-zinc-50 dark:text-zinc-900"
        >
          {active ? "Stop" : "Start system audio"}
        </button>
        <p className="text-xs text-zinc-500">
          {audio.active ? `Capturing · ${audio.sharers} consumer(s)` : "Idle"}
        </p>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </header>

      <div className="grid w-full max-w-5xl gap-6 md:grid-cols-2">
        <OutputPanel
          title="Tremolo v1"
          description="Dynamic normalization"
          snapshotRef={v1.snapshotRef}
          rawRef={v1.rawWaveformRef}
          outputRef={v1.outputWaveformRef}
          outputLabel="Final output: tremolo pulse"
          light={lightV1}
          describe={describeV1}
        />
        <OutputPanel
          title="Tremolo v2"
          description="Fixed gain, noise floor, gamma"
          snapshotRef={v2.snapshotRef}
          rawRef={v2.rawWaveformRef}
          outputRef={v2.outputWaveformRef}
          outputLabel="Final output: brightness"
          controls={
            <label className="flex flex-col gap-1 text-sm">
              <span className="flex justify-between text-zinc-500">
                <span>Output gain</span>
                <span className="font-mono text-zinc-900 dark:text-zinc-100">{v2Gain.toFixed(2)}×</span>
              </span>
              <input
                type="range"
                min={0.1}
                max={5}
                step={0.05}
                value={v2Gain}
                onChange={(e) => setV2Gain(Number(e.target.value))}
                className="w-full accent-red-500"
              />
            </label>
          }
          light={lightV2}
          describe={describeV2}
        />
      </div>
      <MeydaPanel
        snapshotRef={meyda.snapshotRef}
        spectrumRef={meyda.spectrumRef}
        historyRef={meyda.historyRef}
      />
      <PitchyPanel snapshotRef={pitchy.snapshotRef} historyRef={pitchy.historyRef} />
      <EssentiaPanel
        snapshotRef={essentia.snapshotRef}
        spectrumRef={essentia.spectrumRef}
        historyRef={essentia.historyRef}
      />
    </main>
  );
}
