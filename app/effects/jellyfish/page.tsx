"use client";

import { useEffect, useRef } from "react";

const MAX_PULSES = 3;
const PULSE_LIFETIME = 3;
const BLOB_COUNT = 9;

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// Nine wobbling ink drops orbit the eye. Their signed distances merge with smooth-min,
// and each drop is shaded as a raised glossy dome. Ridged noise draws the filaments,
// and clicks send a pulse outward.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_pulses[${MAX_PULSES}];
const float PI = 3.14159265;
const float PULSE_LIFETIME = ${PULSE_LIFETIME}.0;
const int BLOB_COUNT = ${BLOB_COUNT};
const float SMOOTH_K = 0.1;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

vec2 gradient(vec2 p) {
  float angle = hash(p) * 2.0 * PI;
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

vec2 blobCenter(int i, float t) {
  float fi = float(i);
  float seed = fi * 2.399 + 0.7;
  float ang = t * (0.12 + 0.03 * fi) + seed;
  float orbit = 0.22 + 0.14 * sin(t * 0.21 + seed * 1.3);
  return vec2(cos(ang) * orbit * 1.4, sin(ang * 0.8 + seed) * orbit);
}

// Sizes range from small specks to large drops.
float blobRadius(int i) {
  return 0.045 + 0.13 * fract(float(i) * 0.618 + 0.2);
}

// Elongation from round to stretched, so drops read as teardrops and smears.
float blobAspect(int i) {
  return 0.55 + 0.75 * fract(float(i) * 0.377 + 0.5);
}

// Each drop gets its own wobble strength and lobe count, so outlines differ.
// Harmonics are whole numbers to keep the outline continuous at the atan seam.
float blobSDF(vec2 p, int i, float t) {
  float fi = float(i);
  float seed = fi * 2.399 + 0.7;
  vec2 d = p - blobCenter(i, t);
  float rot = seed + t * (0.1 + 0.05 * fract(fi * 0.53));
  d = vec2(cos(rot) * d.x + sin(rot) * d.y, -sin(rot) * d.x + cos(rot) * d.y);
  d.x *= blobAspect(i);
  float dist = length(d);
  float ang = atan(d.y, d.x);
  float amp = 0.06 + 0.2 * fract(fi * 0.731);
  float lobes = floor(2.0 + 4.0 * fract(fi * 0.519));
  float wobble = amp * sin(lobes * ang + seed + t * 0.7)
    + 0.5 * amp * sin((lobes + 2.0) * ang - t * 0.5 + seed * 1.3);
  return (dist - blobRadius(i) * (1.0 + wobble)) / blobAspect(i);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Merged field of all drops. Negative inside. owner is the index of the nearest drop.
float inkField(vec2 p, float t, out float owner) {
  float f = 1e3;
  float best = 1e3;
  owner = 0.0;
  for (int i = 0; i < BLOB_COUNT; i++) {
    float s = blobSDF(p, i, t);
    if (s < best) {
      best = s;
      owner = float(i);
    }
    f = smin(f, s, SMOOTH_K);
  }
  return f;
}

// Height of the drops as a dome. The square root makes the rims steep, which gives the gloss.
float inkHeight(vec2 p, float t) {
  float owner;
  float f = inkField(p, t, owner);
  return sqrt(max(-f, 0.0)) * 0.35;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  float r = length(uv);
  float a = atan(uv.y, uv.x);
  float t = u_time;

  float pulse = 0.0;
  for (int i = 0; i < ${MAX_PULSES}; i++) {
    vec4 p = u_pulses[i];
    float age = t - p.z;
    if (age < 0.0 || age > PULSE_LIFETIME) continue;
    float d = length(uv - p.xy) - age * 0.3;
    float ring = d / 0.03;
    pulse += exp(-ring * ring) * exp(-age * 1.1);
  }

  float owner;
  float f = inkField(uv, t, owner);
  float ink = 1.0 - smoothstep(-0.006, 0.006, f);

  // Surface normal from the height finite differences.
  float e = 0.004;
  float hC = inkHeight(uv, t);
  float hx = inkHeight(uv + vec2(e, 0.0), t);
  float hy = inkHeight(uv + vec2(0.0, e), t);
  vec3 N = normalize(vec3((hC - hx) / e, (hC - hy) / e, 1.0));

  vec3 L = normalize(vec3(-0.5, 0.7, 0.6));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float diff = max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, H), 0.0), 60.0) * 1.2;
  float rim = pow(1.0 - N.z, 2.0);

  float id = fract(owner * 0.618);
  vec3 hue = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + id + vec3(0.0, 0.1, 0.2)));
  vec3 inkCol = mix(hue, vec3(0.45, 0.12, 0.7), 0.2);
  float marble = 0.75 + 0.5 * fbm(uv * 5.0 + vec2(t * 0.05, -t * 0.03));
  vec3 rimGlow = vec3(1.0, 0.45, 0.25);
  vec3 blobCol = inkCol * (0.18 + 0.85 * diff) * marble
    + vec3(1.0, 0.85, 0.95) * spec
    + rimGlow * rim * 0.6;

  // Background ridged noise draws the faint filaments.
  vec3 bgDeep = vec3(0.02, 0.0, 0.05);
  vec3 bgViolet = vec3(0.14, 0.03, 0.26);
  vec3 color = mix(bgDeep, bgViolet, smoothstep(0.9, 0.2, r));
  float warp = fbm(uv * 2.0 + vec2(0.0, t * 0.05));
  float ridge = 1.0 - abs(2.0 * fbm(uv * 3.5 + 2.0 * warp + vec2(t * 0.04, 0.0)) - 1.0);
  float filament = pow(ridge, 6.0);
  color += filament * vec3(0.5, 0.2, 0.6) * 0.35;

  color = mix(color, blobCol, ink);

  // Thin glowing seams trace every drop outline.
  vec3 glowPink = vec3(1.0, 0.4, 0.7);
  vec3 glowOrange = vec3(1.0, 0.55, 0.25);
  float seam = exp(-abs(f) * 28.0);
  color += mix(glowPink, glowOrange, smoothstep(0.3, 0.8, warp)) * seam * 0.9;

  // Scattered pink specks cling to the drop edges.
  vec2 cell = floor(uv * 44.0);
  vec2 local = fract(uv * 44.0) - 0.5;
  float speck = step(0.93, hash(cell)) * (1.0 - smoothstep(0.1, 0.2, length(local)));
  color += glowPink * speck * exp(-abs(f) * 10.0) * 1.5;

  // The eye: cream sclera, red iris with radial streaks, and a black pupil.
  float eyeR = 0.2;
  float eyeMask = 1.0 - smoothstep(eyeR - 0.004, eyeR + 0.004, r);
  vec3 sclera = mix(vec3(0.92, 0.88, 0.86), vec3(0.45, 0.32, 0.4), smoothstep(0.1, eyeR, r));
  float glint = exp(-dot(uv - vec2(-0.06, 0.07), uv - vec2(-0.06, 0.07)) / 0.003);
  sclera += glint * 0.4;

  float irisR = 0.125;
  float irisMask = 1.0 - smoothstep(irisR - 0.004, irisR + 0.004, r);
  float streak = 0.5 + 0.5 * sin(a * 40.0 + fbm(vec2(a * 3.0, r * 12.0)) * 6.0);
  vec3 iris = mix(vec3(0.22, 0.02, 0.05), vec3(0.85, 0.3, 0.25), streak * smoothstep(0.02, irisR, r));
  iris = mix(iris, vec3(0.55, 0.08, 0.12), smoothstep(irisR * 0.6, irisR, r) * 0.5);

  float pupilR = 0.04 + 0.006 * pulse;
  float pupilMask = 1.0 - smoothstep(pupilR - 0.003, pupilR + 0.003, r);

  vec3 eye = mix(sclera, iris, irisMask);
  eye = mix(eye, vec3(0.03, 0.0, 0.02), pupilMask);
  float ringDark = smoothstep(eyeR - 0.03, eyeR, r);
  eye = mix(eye, vec3(0.35, 0.05, 0.1), ringDark * 0.6);
  color = mix(color, eye, eyeMask);

  color += vec3(0.8, 0.5, 1.0) * pulse * 0.5;
  color *= smoothstep(1.1, 0.3, length(uv));

  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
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

export default function JellyfishPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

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
    const pulsesLoc = gl.getUniformLocation(program, "u_pulses");

    // Per pulse: [x, y, start time, unused]. A start time far in the past marks an empty slot.
    const pulseData = new Float32Array(MAX_PULSES * 4);
    for (let i = 0; i < MAX_PULSES; i++) pulseData[i * 4 + 2] = -1000;
    let nextPulse = 0;
    const start = performance.now();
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
      const slot = nextPulse * 4;
      pulseData[slot] = x;
      pulseData[slot + 1] = y;
      pulseData[slot + 2] = (performance.now() - start) / 1000;
      nextPulse = (nextPulse + 1) % MAX_PULSES;
    };
    canvas.addEventListener("pointerdown", onPointerDown);

    const loop = (now: number) => {
      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform1f(timeLoc, (now - start) / 1000);
      gl.uniform4fv(pulsesLoc, pulseData);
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
        aria-label="Jellyfish"
      />
      <p className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 text-xs text-white/60">
        Click to pulse
      </p>
    </main>
  );
}
