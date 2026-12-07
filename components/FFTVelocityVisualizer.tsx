"use client";

import { useEffect, useRef, type RefObject } from "react";

const VELOCITY_SCALE = 10;

type FFTVelocityVisualizerProps = {
  velocityRef: RefObject<Float32Array>;
  latchedRef: RefObject<Uint8Array>;
  threshold: number;
};

export default function FFTVelocityVisualizer({ velocityRef, latchedRef, threshold }: FFTVelocityVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let raf = 0;
    const draw = () => {
      const { width, height } = canvas;
      const rise = velocityRef.current;
      const latched = latchedRef.current;
      ctx.clearRect(0, 0, width, height);

      const barWidth = width / rise.length;
      for (let i = 0; i < rise.length; i++) {
        const barHeight = Math.min(1, rise[i] / VELOCITY_SCALE) * height;
        ctx.fillStyle = latched[i] ? "rgba(255, 140, 0, 1)" : "rgba(255, 255, 255, 0.6)";
        ctx.fillRect(i * barWidth + 1, height - barHeight, barWidth - 2, barHeight);
      }

      const thresholdY = height - Math.min(1, threshold / VELOCITY_SCALE) * height;
      ctx.strokeStyle = "rgba(255, 80, 80, 0.8)";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, thresholdY);
      ctx.lineTo(width, thresholdY);
      ctx.stroke();
      ctx.setLineDash([]);

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [velocityRef, latchedRef, threshold]);

  return <canvas ref={canvasRef} width={480} height={128} className="h-16 w-60" aria-label="FFT velocity visualizer" />;
}
