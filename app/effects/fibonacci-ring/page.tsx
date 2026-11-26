"use client";

import { useEffect, useRef } from "react";
import { useMouse } from "@/hooks/useMouse";

const TARGET_FPS = 60;
const FRAME_MS = 1000 / TARGET_FPS;

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// Radial dashes on rings. Each ring is offset by the golden angle, so the
// spokes spiral the way phyllotaxis does. A hash per (ring, spoke) cell sets
// each dash's length and brightness, which gives the grainy look. The mouse
// twists (x) and sets the spoke count (y); the wheel shifts the palette.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform vec2 u_mouse;
uniform float u_shift;
const float TAU = 6.2831853;
const float GOLDEN_ANGLE = 2.3999632;
const float RING_COUNT = 22.0;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y * 2.0;
  float r = length(uv);
  float a = atan(uv.y, uv.x);

  float ring = floor(r * RING_COUNT);
  float ringFrac = fract(r * RING_COUNT);
  float spokes = mix(60.0, 220.0, u_mouse.y);
  float twist = (u_mouse.x - 0.5) * TAU + ring * GOLDEN_ANGLE;

  float q = (a + twist) / TAU * spokes;
  float spoke = floor(q);
  float spokeFrac = fract(q);

  float h = hash(vec2(ring, spoke));
  float dashLength = 0.35 + 0.65 * h;
  float radial = 1.0 - smoothstep(dashLength - 0.12, dashLength, ringFrac);
  float angular = 1.0 - smoothstep(0.25, 0.45, abs(spokeFrac - 0.5));
  float dash = radial * angular * (0.45 + 0.55 * h);

  float fade = 1.0 - smoothstep(0.9, 1.25, r);
  float intensity = dash * fade * smoothstep(0.05, 0.12, r);

  vec3 palette = 0.5 + 0.5 * cos(TAU * (vec3(0.0, 0.1, 0.18) + u_shift));
  vec3 col = intensity * palette * vec3(1.0, 0.45, 0.15)
    + pow(intensity, 3.0) * vec3(1.0, 0.85, 0.4);

  gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error(gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (!vertex || !fragment) return null;

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

export default function FibonacciRingPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mouse = useMouse();
  const shift = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl");
    if (!canvas || !gl) return;

    const program = createProgram(gl);
    if (!program) return;
    gl.useProgram(program);

    // One oversized triangle covers the whole clip space.
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    const positionLoc = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(positionLoc);
    gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);

    const resolutionLoc = gl.getUniformLocation(program, "u_resolution");
    const mouseLoc = gl.getUniformLocation(program, "u_mouse");
    const shiftLoc = gl.getUniformLocation(program, "u_shift");

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const onWheel = (event: WheelEvent) => {
      // Wrap to one palette cycle so the phase never grows large enough to lose precision.
      shift.current = (((shift.current + event.deltaY * 0.001) % 1) + 1) % 1;
    };
    window.addEventListener("wheel", onWheel, { passive: true });

    let last = -Infinity;
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      // Skip frames on higher-refresh displays so drawing runs at ~60Hz.
      if (now - last < FRAME_MS - 1) return;
      last = now;

      const m = mouse.current;
      // Y is flipped so the mouse's up direction matches the shader's up.
      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform2f(mouseLoc, m.nx, 1 - m.ny);
      gl.uniform1f(shiftLoc, shift.current);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("wheel", onWheel);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, [mouse]);

  return (
    <div className="fixed inset-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        aria-label="Fibonacci ring"
      />
    </div>
  );
}
