"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/effects/tremelo", label: "Tremolo" },
  { href: "/effects/fractal", label: "Fractal" },
  { href: "/effects/sacred", label: "Sacred" },
  { href: "/effects/dmt-jewels", label: "DMT Jewels" },
  { href: "/effects/fibonacci-ring", label: "Fibonacci Ring" },
  { href: "/effects/fractal-3d-wah", label: "3D Fractal Wah" },
  { href: "/effects/ink-bubble-tremelo", label: "Ink Bubble Tremelo" },
  { href: "/effects/liquid-light-show", label: "Liquid Light Show" },
  { href: "/effects/ink-monster", label: "Ink Monster" },
  { href: "/effects/tornado", label: "Tornado" },
  { href: "/effects/warp-tunnel", label: "Warp Tunnel" },
];

export default function MenuButton() {
  const [open, setOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const sync = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen();
    }
  };

  return (
    <nav className="fixed left-0 top-0 z-50 flex">
      <div>
        <button
          type="button"
          aria-label="Menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="h-12 w-12 cursor-pointer bg-transparent"
        />
        {open && (
          <ul className="flex flex-col gap-1 bg-black/70 p-2 text-sm text-white backdrop-blur">
            {LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className="block rounded px-3 py-1 hover:bg-white/20"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button
        type="button"
        aria-label={fullscreen ? "Exit full screen" : "Full screen"}
        title={fullscreen ? "Exit full screen" : "Full screen"}
        onClick={toggleFullscreen}
        className="h-12 w-12 cursor-pointer bg-transparent text-white/70 hover:text-white"
      >
        <svg
          viewBox="0 0 24 24"
          className="mx-auto h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {fullscreen ? (
            <path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3" />
          ) : (
            <path d="M3 9V5a2 2 0 0 1 2-2h4M15 3h4a2 2 0 0 1 2 2v4M21 15v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4" />
          )}
        </svg>
      </button>
    </nav>
  );
}
