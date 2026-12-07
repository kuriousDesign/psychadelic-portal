"use client";

import Link from "next/link";
import { useButterchurn } from "@/hooks/useButterchurn";

export default function ButterchurnPage() {
  const { canvasRef, active, error, presetNames, presetName, start, stop, selectPreset, randomPreset } =
    useButterchurn();

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-black">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      <div className="absolute left-4 top-4 z-10 flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-3 rounded-2xl bg-black/60 p-3 text-sm text-white backdrop-blur">
        <Link href="/" className="rounded-full border border-white/30 px-3 py-1.5 hover:bg-white/10">
          Home
        </Link>
        <button
          type="button"
          onClick={active ? stop : start}
          className="rounded-full bg-white px-4 py-1.5 font-medium text-black hover:bg-white/80"
        >
          {active ? "Stop" : "Start"}
        </button>
        <select
          aria-label="Preset"
          value={presetName}
          onChange={(event) => selectPreset(event.target.value)}
          disabled={presetNames.length === 0}
          className="max-w-xs truncate rounded-full bg-white/10 px-3 py-1.5"
        >
          {presetNames.map((name) => (
            <option key={name} value={name} className="text-black">
              {name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={randomPreset}
          disabled={presetNames.length === 0}
          className="rounded-full border border-white/30 px-3 py-1.5 hover:bg-white/10 disabled:opacity-40"
        >
          Random
        </button>
        {error && <p className="w-full text-red-300">{error}</p>}
      </div>
    </main>
  );
}
