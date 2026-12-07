"use client";

import { useEffect, useRef } from "react";

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// The saucer drifts across a night sky and the reticle tracks it with a short lag.
// Until the mouse is clicked or moved, the frame stays grayscale. Interaction fades in
// color and lights an aurora halo around the saucer, then fades back after a few seconds.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_interact;
const float PI = 3.14159265;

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

vec2 ufoPos(float t) {
  return vec2(
    0.55 * sin(0.11 * t) + 0.12 * sin(0.37 * t + 1.0),
    0.14 + 0.09 * sin(0.17 * t + 1.0) + 0.03 * sin(0.5 * t)
  );
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  float t = u_time;

  // lock is 1 right after an interaction and decays to 0. colorAmt fades in from the click.
  float since = t - u_interact;
  float lock = 1.0 - smoothstep(4.0, 6.0, since);
  float colorAmt = lock * smoothstep(0.0, 0.5, since);

  vec2 ufo = ufoPos(t);
  // Unlocked, the reticle trails the saucer and jitters. Locked, it sits on the saucer.
  vec2 reticle = ufoPos(t - 0.5 * (1.0 - lock))
    + 0.01 * (1.0 - lock) * vec2(sin(t * 13.0), cos(t * 11.0));

  // Night sky with haze, stars, and a dark ridgeline.
  float haze = fbm(uv * 1.6 + vec2(t * 0.02, 0.0));
  vec3 col = mix(vec3(0.02, 0.025, 0.04), vec3(0.14, 0.15, 0.18), smoothstep(-0.4, 0.6, uv.y));
  col += (haze - 0.5) * 0.35 * vec3(0.8, 0.9, 1.0);

  vec2 starCell = floor(uv * 140.0);
  float starHash = hash(starCell);
  float star = step(0.992, starHash) * (1.0 - smoothstep(0.1, 0.35, length(fract(uv * 140.0) - 0.5)));
  col += star * (0.5 + 0.5 * sin(t * 2.5 + starHash * 80.0)) * vec3(0.8, 0.9, 1.0);

  float ridge = -0.42 + 0.1 * fbm(vec2(uv.x * 2.2, 3.0)) + 0.04 * sin(uv.x * 7.0);
  float ground = smoothstep(0.006, -0.006, uv.y - ridge);
  col = mix(col, vec3(0.015, 0.015, 0.02), ground);

  // Aurora halo around the saucer. A faint gray glow shows before interaction.
  vec2 r = uv - ufo;
  float ang = atan(r.y, r.x);
  float dist = length(r * vec2(1.0, 1.5));
  float drape = fbm(vec2(ang * 1.6, t * 0.25));
  float rays = 0.5 + 0.5 * sin(ang * 11.0 + 4.0 * drape + t * 0.7);
  float haloR = 0.17 + 0.06 * drape;
  float hd = (dist - haloR) / 0.05;
  float halo = exp(-hd * hd) * (0.35 + 0.65 * rays);
  float auroraGlow = halo * (0.3 + 0.7 * colorAmt);
  float pal = fbm(vec2(ang * 0.8 + 2.0, t * 0.15));
  vec3 auroraCol = mix(vec3(0.25, 1.0, 0.55), vec3(1.0, 0.3, 0.85), smoothstep(0.35, 0.65, pal));
  auroraCol = mix(auroraCol, vec3(0.35, 0.6, 1.0), smoothstep(0.6, 0.8, pal));
  col += auroraCol * auroraGlow * 0.9;

  // Saucer: flat metal disk, glossy dome, and a ring of lights that blink.
  vec2 q = uv - ufo;
  float disk = length(q / vec2(0.075, 0.017));
  float diskM = 1.0 - smoothstep(0.96, 1.0, disk);
  vec2 dq = (q - vec2(0.0, 0.011)) / vec2(0.036, 0.026);
  float dd = length(dq);
  float domeM = (1.0 - smoothstep(0.96, 1.0, dd)) * smoothstep(0.0, 0.002, q.y);
  float bodyM = max(diskM, domeM);

  float band = exp(-pow((q.y - 0.004) / 0.003, 2.0));
  float lumDisk = 0.22 + 0.5 * smoothstep(-0.017, 0.017, q.y) + 0.35 * band;
  vec3 n = normalize(vec3(dq, sqrt(max(1.0 - dd * dd, 0.0))));
  vec3 L = normalize(vec3(-0.4, 0.6, 0.7));
  float diff = max(dot(n, L), 0.0);
  float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 30.0);
  float lumDome = 0.12 + 0.85 * diff + 0.9 * spec;
  float domeFrac = smoothstep(0.0, 0.002, q.y) * (1.0 - smoothstep(0.9, 1.0, dd));
  float bodyLum = mix(lumDisk, lumDome, domeFrac);
  vec3 bodyCol = vec3(bodyLum) * vec3(0.8, 0.86, 0.92);

  float lights = 0.0;
  for (int k = 0; k < 7; k++) {
    float fk = float(k);
    vec2 lp = vec2(-0.054 + 0.018 * fk, -0.006);
    vec2 ld = q - lp;
    lights += exp(-dot(ld, ld) / 0.00005) * (0.5 + 0.5 * sin(t * 5.0 + fk * 1.3));
  }
  vec3 lightCol = mix(vec3(0.9), vec3(1.0, 0.85, 0.3), colorAmt);
  col = mix(col, bodyCol + lightCol * lights * 0.9, bodyM);
  col += vec3(0.6) * exp(-dot(q, q) / 0.02) * 0.15;

  // Reticle: crosshair with a gap, a rotating dashed ring, and a center dot.
  vec2 rd = uv - reticle;
  float gap = mix(0.035, 0.012, lock);
  float arm = mix(0.12, 0.06, lock);
  float th = 0.0015;
  float ax = abs(rd.x);
  float ay = abs(rd.y);
  float hLine = step(gap, ax) * step(ax, arm) * (1.0 - smoothstep(th, th * 2.0, ay));
  float vLine = step(gap, ay) * step(ay, arm) * (1.0 - smoothstep(th, th * 2.0, ax));
  float rr = length(rd);
  float rRing = mix(0.16, 0.1, lock);
  float ring = 1.0 - smoothstep(0.0015, 0.003, abs(rr - rRing));
  ring *= step(0.0, sin(atan(rd.y, rd.x) * 4.0 + t));
  float centerDot = 1.0 - smoothstep(0.002, 0.004, rr);
  float reticleM = clamp(hLine + vLine + ring + centerDot, 0.0, 1.0);
  vec3 reticleCol = mix(vec3(0.95), vec3(1.0, 0.25, 0.2), lock);
  col = mix(col, reticleCol, reticleM * 0.95);

  // Stay grayscale until the first interaction.
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, colorAmt);

  // Film grain and vignette.
  float grain = hash(gl_FragCoord.xy + fract(t * 7.0) * 157.0) - 0.5;
  col += grain * 0.06;
  col *= smoothstep(1.3, 0.35, length(uv));

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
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

export default function UfoPage() {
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
    const interactLoc = gl.getUniformLocation(program, "u_interact");

    const start = performance.now();
    // Time of the latest click or mouse move, in seconds. -1000 means no interaction yet.
    let lastInteract = -1000;
    let raf = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const markInteraction = () => {
      lastInteract = (performance.now() - start) / 1000;
    };
    canvas.addEventListener("pointerdown", markInteraction);
    canvas.addEventListener("pointermove", markInteraction);

    const loop = (now: number) => {
      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform1f(timeLoc, (now - start) / 1000);
      gl.uniform1f(interactLoc, lastInteract);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", markInteraction);
      canvas.removeEventListener("pointermove", markInteraction);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, []);

  return (
    <main className="fixed inset-0 overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair touch-none"
        aria-label="UFO tracker"
      />
      <p className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 text-xs text-white/60">
        Move or click to lock on
      </p>
    </main>
  );
}
