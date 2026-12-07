"use client";

import { useEffect, useRef, type RefObject } from "react";

type FFTVisualizerProps = {
  bandsRef: RefObject<Float32Array>;
  threshold?: number;
};

export default function FFTVisualizer({ bandsRef, threshold }: FFTVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let raf = 0;
    const draw = () => {
      const { width, height } = canvas;
      const bands = bandsRef.current;
      ctx.clearRect(0, 0, width, height);

      const barWidth = width / bands.length;
      for (let i = 0; i < bands.length; i++) {
        const level = bands[i];
        const barHeight = level * height;
        ctx.fillStyle = `rgba(255, 255, 255, ${0.35 + 0.65 * level})`;
        ctx.fillRect(i * barWidth + 1, height - barHeight, barWidth - 2, barHeight);
      }

      if (threshold !== undefined) {
        const y = height - threshold * height;
        ctx.strokeStyle = "rgba(255, 80, 80, 0.8)";
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [bandsRef, threshold]);

  return <canvas ref={canvasRef} width={480} height={128} className="h-16 w-60" aria-label="FFT visualizer" />;
}
