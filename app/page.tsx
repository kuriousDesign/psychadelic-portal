import Link from "next/link";
import TremoloMonitor from "@/components/TremoloMonitor";

const EFFECTS = [
  { href: "/effects/tremelo", label: "Tremolo" },
  { href: "/effects/effects-detector", label: "Effects Detector" },
  { href: "/effects/fractal", label: "Fractal" },
  { href: "/effects/sacred", label: "Sacred" },
  { href: "/effects/dmt-jewels", label: "DMT Jewels" },
  { href: "/effects/fibonacci-ring", label: "Fibonacci Ring" },
  { href: "/effects/fractal-3d-wah", label: "3D Fractal" },
  { href: "/effects/warp-tunnel", label: "Warp Tunnel" },
  { href: "/effects/butterchurn", label: "Butterchurn" },
  { href: "/effects/ink-bubble-tremelo", label: "Ink Bubble Tremelo" },
  { href: "/effects/spinal-cord", label: "Spinal Cord" },
  { href: "/effects/lightning-storm", label: "Lightning Storm" },
  { href: "/effects/jellyfish", label: "Jellyfish" },
  { href: "/effects/ufo", label: "UFO" },
];

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center gap-10 bg-zinc-50 px-4 pb-16 pt-20 font-sans dark:bg-black">
      <header className="text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          Psychadelic Portal
        </h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          Live audio-reactive visuals driven by your instrument
        </p>
      </header>

      <section className="w-full max-w-3xl" aria-labelledby="monitor-heading">
        <h2
          id="monitor-heading"
          className="mb-3 text-sm font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
        >
          Signal monitor
        </h2>
        <TremoloMonitor />
      </section>

      <section className="w-full max-w-3xl" aria-labelledby="effects-heading">
        <h2
          id="effects-heading"
          className="mb-3 text-sm font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
        >
          Effects
        </h2>
        <nav className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {EFFECTS.map((effect) => (
            <Link
              key={effect.href}
              href={effect.href}
              className="flex h-12 items-center justify-center rounded-full bg-foreground px-5 text-center text-sm text-background transition-colors hover:bg-[#383838] dark:hover:bg-[#ccc]"
            >
              {effect.label}
            </Link>
          ))}
        </nav>
      </section>
    </main>
  );
}
