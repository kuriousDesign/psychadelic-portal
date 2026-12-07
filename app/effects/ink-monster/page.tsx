"use client";

import { useEffect, useRef, useState } from "react";

const MAX_BURSTS = 8;
const FLARE_LIFETIME = 3;
const TAU = Math.PI * 2;

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_spikePhase;
uniform float u_spikeAmount;
uniform vec4 u_bursts[${MAX_BURSTS}];
const float PI = 3.14159265;

vec2 gradient(vec2 p) {
  float angle = fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453) * 2.0 * PI;
  return vec2(cos(angle), sin(angle));
}

float perlin(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(gradient(i), f);
  float b = dot(gradient(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(gradient(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(gradient(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return 0.5 + 0.5 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * perlin(p);
    p = p * 2.03 + vec2(4.1, 7.7);
    amplitude *= 0.5;
  }
  return value;
}

float flares(float a) {
  float total = 0.0;
  for (int i = 0; i < ${MAX_BURSTS}; i++) {
    vec4 burst = u_bursts[i];
    float age = u_time - burst.y;
    if (burst.z <= 0.0 || age < 0.0 || age > ${FLARE_LIFETIME}.0) continue;
    float offset = atan(sin(a - burst.x), cos(a - burst.x));
    float envelope = smoothstep(0.0, 0.06, age) * exp(-age * 1.7);
    total += burst.z * envelope * exp(-pow(offset / 0.2, 2.0));
  }
  return total;
}

float layerBase(int i) {
  if (i == 0) return 0.42;
  if (i == 1) return 0.33;
  return 0.25;
}

vec2 layerSeed(int i) {
  return vec2(float(i) * 17.3, float(i) * 9.1);
}

float inkRadius(float a, float base, vec2 seed) {
  vec2 dir = vec2(cos(a), sin(a));
  float lobes = fbm(dir * 1.3 + seed + vec2(u_time * 0.03, 0.0));
  float tendrilNoise = perlin(dir * 7.0 + seed * 1.7 + vec2(0.0, u_time * 0.2));
  float tendril = pow(1.0 - abs(2.0 * tendrilNoise - 1.0), 4.0);
  float pulse = pow(0.5 + 0.5 * cos(u_spikePhase), 6.0);
  float spikeGain = u_spikeAmount * (0.2 + pulse);
  return base * (0.8 + 0.4 * lobes) + base * spikeGain * tendril + 0.35 * flares(a);
}

// Domain-warped fbm: successive warps curl the noise into squid-ink wisps.
float smokeField(vec2 p, vec2 seed) {
  vec2 q = vec2(
    fbm(p + seed + vec2(0.0, u_time * 0.05)),
    fbm(p + seed + vec2(5.2, 1.3) - vec2(u_time * 0.04, 0.0))
  );
  vec2 w = vec2(
    fbm(p + 2.2 * q + seed + vec2(1.7, 9.2)),
    fbm(p + 2.2 * q + seed + vec2(8.3, 2.8))
  );
  return fbm(p + 2.6 * w + seed);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  float r = length(uv);
  float a = atan(uv.y, uv.x);
  vec3 neonBright = vec3(1.0, 0.28, 0.02);
  vec3 neonDeep = vec3(0.9, 0.04, 0.0);

  vec3 color = vec3(0.012, 0.0, 0.0);
  for (int i = 0; i < 3; i++) {
    float radius = inkRadius(a, layerBase(i), layerSeed(i));
    float halo = exp(-max(r - radius, 0.0) * 6.0);
    float glowNoise = fbm(uv * 3.0 + layerSeed(i) + vec2(u_time * 0.08, 0.0));
    color += mix(neonDeep, neonBright, glowNoise) * halo * 0.9;
  }

  for (int j = 0; j < 3; j++) {
    int i = 2 - j;
    float radius = inkRadius(a, layerBase(i), layerSeed(i));
    float smoke = smokeField(uv * 2.6, layerSeed(i));
    // Warped density pushes the boundary in and out, so the edge breaks into wisps.
    float boundary = r - radius + (smoke - 0.5) * 0.32;
    float solid = 1.0 - smoothstep(-0.03, 0.05, boundary);
    float density = mix(0.5, 1.0, smoothstep(0.35, 0.65, smoke));
    float mask = solid * density;
    vec3 inkColor = vec3(0.006) + vec3(0.07) * smoke * smoke * smoke;
    color = mix(color, inkColor, mask);
  }

  color = pow(clamp(color, 0.0, 1.0), vec3(0.9));
  gl_FragColor = vec4(color, 1.0);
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

export default function InkMonsterPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const spikeHzRef = useRef(2);
  const spikeSizeRef = useRef(0.6);
  const [spikeHz, setSpikeHz] = useState(2);
  const [spikeSize, setSpikeSize] = useState(0.6);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl", { antialias: false });
    if (!canvas || !gl) return;

    const program = createProgram(gl);
    if (!program) return;
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const positionLoc = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(positionLoc);
    gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);

    const resolutionLoc = gl.getUniformLocation(program, "u_resolution");
    const timeLoc = gl.getUniformLocation(program, "u_time");
    const spikePhaseLoc = gl.getUniformLocation(program, "u_spikePhase");
    const spikeAmountLoc = gl.getUniformLocation(program, "u_spikeAmount");
    const burstsLoc = gl.getUniformLocation(program, "u_bursts");

    // Per burst: [angle, startTime, strength, unused]. Strength 0 marks an empty slot.
    const burstData = new Float32Array(MAX_BURSTS * 4);
    let nextBurst = 0;
    const start = performance.now();
    let last = start;
    let phase = 0;
    let raf = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const onPointerDown = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left - rect.width * 0.5) / rect.height;
      const y = (rect.height * 0.5 - (event.clientY - rect.top)) / rect.height;
      const slot = nextBurst * 4;
      burstData[slot] = Math.atan2(y, x);
      burstData[slot + 1] = (performance.now() - start) / 1000;
      burstData[slot + 2] = 1;
      nextBurst = (nextBurst + 1) % MAX_BURSTS;
    };
    canvas.addEventListener("pointerdown", onPointerDown);

    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      phase = (phase + TAU * spikeHzRef.current * dt) % TAU;

      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform1f(timeLoc, (now - start) / 1000);
      gl.uniform1f(spikePhaseLoc, phase);
      gl.uniform1f(spikeAmountLoc, spikeSizeRef.current);
      gl.uniform4fv(burstsLoc, burstData);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, []);

  return (
    <main className="fixed inset-0 overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair touch-none"
        aria-label="Ink monster"
      />

      <section className="fixed bottom-3 left-3 right-3 z-20 flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 border border-white/20 bg-black/55 px-3 py-2 text-xs text-white backdrop-blur-md sm:left-auto sm:bottom-4 sm:right-4">
        <label className="flex items-center gap-2">
          <span>Spike Hz</span>
          <input
            type="range"
            min="0.1"
            max="20"
            step="0.1"
            value={spikeHz}
            onChange={(event) => {
              const value = Number(event.target.value);
              spikeHzRef.current = value;
              setSpikeHz(value);
            }}
            className="w-32 accent-white"
          />
          <span className="w-12 tabular-nums">{spikeHz.toFixed(1)}</span>
        </label>
        <label className="flex items-center gap-2">
          <span>Spike size</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.02"
            value={spikeSize}
            onChange={(event) => {
              const value = Number(event.target.value);
              spikeSizeRef.current = value;
              setSpikeSize(value);
            }}
            className="w-24 accent-white"
          />
        </label>
      </section>
    </main>
  );
}
