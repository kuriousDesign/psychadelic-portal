"use client";

import { useEffect, useRef, useState } from "react";
import { FAST_CUTOFF_HZ, useTremolo, type TremoloSnapshot } from "@/hooks/useTremelo";

const POLL_MS = 100;
const LIGHT_HUE = 0; // red, in degrees
const WAVE_MIN_PEAK = 0.01;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function describePitch(hz: number) {
  if (hz <= 0) return null;
  const midi = 69 + 12 * Math.log2(hz / 440);
  const nearest = Math.round(midi);
  return {
    name: `${NOTE_NAMES[((nearest % 12) + 12) % 12]}${Math.floor(nearest / 12) - 1}`,
    cents: Math.round((midi - nearest) * 100),
  };
}

function hsvToCss(h: number, s: number, v: number) {
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `rgb(${Math.round(f(5) * 255)}, ${Math.round(f(3) * 255)}, ${Math.round(f(1) * 255)})`;
}

const formatDb = (db: number) => (Number.isFinite(db) ? `${db.toFixed(1)} dB` : "—");
const formatPercent = (v: number) => `${Math.round(v * 100)}%`;

function Meter({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs uppercase tracking-wide text-white/70">
        <span>{label}</span>
        <span>{formatPercent(value)}</span>
      </div>
      <div className="h-3 w-full overflow-hidden rounded bg-white/10">
        <div className="h-full" style={{ width: formatPercent(value), background: color }} />
      </div>
    </div>
  );
}

function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded bg-white/5 px-3 py-2">
      <div className="text-xs uppercase tracking-wide text-white/50">{label}</div>
      <div className="font-mono text-lg text-white">{value}</div>
    </div>
  );
}

export default function TremoloMonitor() {
  const { active, error, start, stop, snapshotRef, waveformRef } = useTremolo();
  const [snapshot, setSnapshot] = useState<TremoloSnapshot | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setSnapshot(snapshotRef.current), POLL_MS);
    return () => {
      clearInterval(id);
      setSnapshot(null);
    };
  }, [active, snapshotRef]);

  const lightRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);

  // Redraws the low-pass waveform and updates the light every frame so both run at display rate.
  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const lightEl = lightRef.current;
    const glowEl = glowRef.current;
    let frame = 0;
    let peak = WAVE_MIN_PEAK;
    const draw = () => {
      if (lightEl || glowEl) {
        const level = snapshotRef.current.envelopeLevel;
        if (lightEl) lightEl.style.background = hsvToCss(LIGHT_HUE / 360, 1, level);
        if (glowEl) {
          glowEl.style.opacity = String(level);
          glowEl.style.transform = `scale(${1.2 + level * 0.8})`;
        }
      }
      const points = waveformRef.current;
      const { width, height } = canvas;
      let max = 0;
      for (const v of points) if (v > max) max = v;
      // Auto-scale to the recent peak, decaying slowly so quiet passages still fill the view.
      peak = Math.max(max, peak * 0.98, WAVE_MIN_PEAK);

      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.forEach((v, i) => {
        const x = (i / Math.max(1, points.length - 1)) * width;
        const y = height - (v / peak) * height;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
      ctx.font = "11px sans-serif";
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      ctx.fillText(`Fast envelope (${FAST_CUTOFF_HZ} Hz low-pass)`, 6, 4);
      ctx.textAlign = "right";
      ctx.fillText(`peak ${peak.toFixed(3)}`, width - 6, 4);
      ctx.textBaseline = "bottom";
      ctx.textAlign = "left";
      ctx.fillText("~1 s ago", 6, height - 4);
      ctx.textAlign = "right";
      ctx.fillText("now", width - 6, height - 4);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (lightEl) lightEl.style.background = "rgb(0, 0, 0)";
      if (glowEl) glowEl.style.opacity = "0";
    };
  }, [active, waveformRef, snapshotRef]);

  const pitch = describePitch(snapshot?.pitchHz ?? 0);
  const lightColor = hsvToCss(LIGHT_HUE / 360, 1, 1);

  return (
    <section className="space-y-4 rounded-lg bg-black/70 p-4 font-sans text-white">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={active ? stop : start}
          className="rounded bg-white/15 px-4 py-2 text-sm hover:bg-white/25"
        >
          {active ? "Stop" : "Start"}
        </button>
        <span className="text-sm text-white/60">{active ? "Listening" : "Idle"}</span>
        {error && <span className="text-sm text-red-400">{error}</span>}
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
        <div className="space-y-3">
          <Meter
            label="Tremolo pulse"
            value={snapshot?.tremoloPulse ?? 0}
            color="rgb(255, 255, 255)"
          />
          <Meter
            label="Light brightness (envelope)"
            value={snapshot?.envelopeLevel ?? 0}
            color={lightColor}
          />
          <canvas
            ref={canvasRef}
            width={500}
            height={100}
            className="h-24 w-full rounded bg-white/5"
            aria-label="Low-pass filtered signal waveform"
          />
        </div>

        <div className="flex flex-col items-center gap-2">
          <div className="relative h-24 w-24">
            <div
              ref={glowRef}
              className="absolute inset-0 rounded-full opacity-0 blur-2xl"
              style={{ background: lightColor }}
              aria-hidden="true"
            />
            <div
              ref={lightRef}
              className="relative h-24 w-24 rounded-full border border-white/20"
              style={{ background: "rgb(0, 0, 0)" }}
              aria-label="Light preview"
            />
          </div>
          <span className="text-xs text-white/50">Light preview</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        <Readout
          label="Tremolo rate"
          value={snapshot && snapshot.tremoloRateHz > 0 ? `${snapshot.tremoloRateHz.toFixed(2)} Hz` : "—"}
        />
        <Readout
          label="Tremolo depth"
          value={snapshot && snapshot.tremoloDepth > 0 ? formatPercent(snapshot.tremoloDepth) : "—"}
        />
        <Readout
          label="Pitch (approx.)"
          value={
            snapshot && pitch
              ? `${snapshot.pitchHz.toFixed(1)} Hz · ${pitch.name} ${pitch.cents >= 0 ? "+" : ""}${pitch.cents}¢`
              : "—"
          }
        />
        <Readout label="Fast envelope" value={formatDb(snapshot?.fastDb ?? -Infinity)} />
        <Readout label="Slow envelope" value={formatDb(snapshot?.slowDb ?? -Infinity)} />
        <Readout label="Raw pulse ratio" value={snapshot ? snapshot.rawPulse.toFixed(3) : "—"} />
      </div>
    </section>
  );
}
