"use client";

import { useEffect, useRef } from "react";

const MAX_BOLTS = 4;
const BOLT_LIFETIME = 1.2;
const CLOUD_BASE = 0.12;
const GROUND_Y = -0.3;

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
uniform vec4 u_bolts[${MAX_BOLTS}];
const float CLOUD_BASE = ${CLOUD_BASE};
const float BOLT_LIFETIME = ${BOLT_LIFETIME};

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

vec2 gradient(vec2 p) {
  float angle = hash(p) * 2.0 * 3.14159265;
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

// Low-frequency fbm sets the cloud masses. High-frequency perlin adds the rounded puffs at their edges.
float cloudDensity(vec2 p, float t) {
  vec2 drift = vec2(t * 0.025, 0.0);
  float mass = fbm(p * 0.9 + drift);
  float puff = perlin(p * 3.5 - drift * 1.5);
  return smoothstep(0.42, 0.62, mass + (puff - 0.5) * 0.35);
}

// Rolling ridgeline height at horizontal position x. Each seed gives a different range.
float ridgeY(float x, float base, float seed) {
  float rolling = fbm(vec2(x * 1.6 + seed, seed * 0.7)) - 0.5;
  float bump = perlin(vec2(x * 3.0 + seed * 1.3, seed)) - 0.5;
  return base + 0.2 * rolling + 0.08 * bump;
}

// Each strike has a bright first return stroke, then a weaker re-strike.
float strikeEnvelope(float age) {
  if (age < 0.0 || age > BOLT_LIFETIME) return 0.0;
  float first = exp(-age * 9.0) * smoothstep(0.0, 0.008, age);
  float z = (age - 0.14) / 0.035;
  return first + 0.6 * exp(-z * z);
}

// Horizontal position of the main channel at height y. Fixed per bolt by its seed.
float boltCenter(float y, vec4 bolt) {
  float seed = bolt.w;
  float t = (y - bolt.y) / (CLOUD_BASE - bolt.y);
  float topOffset = (hash(vec2(seed, 1.0)) - 0.5) * 0.3;
  float jag = (fbm(vec2(y * 7.0, seed)) - 0.5) * 0.09
    + (perlin(vec2(y * 26.0, seed * 3.0)) - 0.5) * 0.03;
  return bolt.x + topOffset * t + jag;
}

float boltBrightness(vec2 uv, vec4 bolt, float env) {
  if (env <= 0.0 || uv.y < bolt.y || uv.y > CLOUD_BASE) return 0.0;

  float d = abs(uv.x - boltCenter(uv.y, bolt));
  float core = exp(-d * d / (0.0016 * 0.0016));
  float glow = exp(-d * d / (0.02 * 0.02)) * 0.35;

  // One side branch forks off the main channel and fades toward the ground.
  float seed = bolt.w;
  float forkY = mix(bolt.y, CLOUD_BASE, 0.3 + 0.4 * hash(vec2(seed, 2.0)));
  float slope = (hash(vec2(seed, 3.0)) - 0.5) * 1.2;
  float branchX = boltCenter(forkY, bolt) + (forkY - uv.y) * slope;
  float branchMask = step(uv.y, forkY) * smoothstep(forkY - 0.14, forkY, uv.y);
  float bd = abs(uv.x - branchX);
  float branch = exp(-bd * bd / (0.0012 * 0.0012)) * 0.7 * branchMask;

  return (core * 1.4 + glow + branch) * env;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;

  float flash = 0.0;
  float bolts = 0.0;
  for (int i = 0; i < ${MAX_BOLTS}; i++) {
    vec4 bolt = u_bolts[i];
    float env = strikeEnvelope(u_time - bolt.z);
    flash += env;
    bolts += boltBrightness(uv, bolt, env);
  }

  vec3 flashTint = vec3(0.55, 0.65, 1.0);

  // Clouds fill the band above CLOUD_BASE, thickest toward the top of the screen.
  float band = smoothstep(CLOUD_BASE - 0.12, CLOUD_BASE + 0.08, uv.y);
  vec2 cp = vec2(uv.x * 1.2, uv.y * 1.8);
  float density = cloudDensity(cp, u_time) * band;
  // More cloud directly above a point means it sits in shadow.
  float above = cloudDensity(cp + vec2(0.0, 0.15), u_time);
  float light = clamp(1.0 - above * 0.8, 0.0, 1.0);
  float underside = smoothstep(CLOUD_BASE - 0.1, CLOUD_BASE + 0.25, uv.y);

  vec3 sky = mix(vec3(0.03, 0.04, 0.07), vec3(0.09, 0.1, 0.14), uv.y + 0.5);
  vec3 cloudShadow = vec3(0.12, 0.13, 0.17) * mix(0.6, 1.0, underside);
  vec3 cloudLit = vec3(0.6, 0.63, 0.7);
  vec3 cloud = mix(cloudShadow, cloudLit, light) + flash * flashTint * (0.3 + 0.7 * light);
  vec3 color = mix(sky + flash * 0.08 * flashTint, cloud, density);

  // Two mountain ranges: a hazy far one and a darker green near one. Both catch the flash.
  float farY = ridgeY(uv.x, -0.12, 7.0);
  float farMask = 1.0 - smoothstep(farY - 0.003, farY + 0.003, uv.y);
  float farShade = smoothstep(farY - 0.1, farY, uv.y);
  vec3 farColor = mix(vec3(0.08, 0.16, 0.17), vec3(0.14, 0.26, 0.26), farShade)
    + flash * 0.1 * flashTint;
  color = mix(color, farColor, farMask);

  float nearY = ridgeY(uv.x, -0.28, 0.0);
  float nearMask = 1.0 - smoothstep(nearY - 0.003, nearY + 0.003, uv.y);
  float nearShade = smoothstep(nearY - 0.12, nearY, uv.y);
  vec3 nearColor = mix(vec3(0.02, 0.1, 0.05), vec3(0.07, 0.3, 0.12), nearShade)
    + flash * 0.12 * flashTint * nearShade;
  color = mix(color, nearColor, nearMask);

  vec3 boltColor = mix(vec3(0.5, 0.65, 1.0), vec3(1.0), clamp(bolts, 0.0, 1.0));
  color += boltColor * bolts;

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

export default function LightningStormPage() {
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
    const boltsLoc = gl.getUniformLocation(program, "u_bolts");

    // Per bolt: [x, bottom y, strike time, seed]. A strike time far in the past marks an empty slot.
    const boltData = new Float32Array(MAX_BOLTS * 4);
    for (let i = 0; i < MAX_BOLTS; i++) boltData[i * 4 + 2] = -1000;
    let nextBolt = 0;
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
      const slot = nextBolt * 4;
      boltData[slot] = x;
      boltData[slot + 1] = Math.min(Math.max(y, GROUND_Y), CLOUD_BASE - 0.1);
      boltData[slot + 2] = (performance.now() - start) / 1000;
      boltData[slot + 3] = Math.random() * 100;
      nextBolt = (nextBolt + 1) % MAX_BOLTS;
    };
    canvas.addEventListener("pointerdown", onPointerDown);

    const loop = (now: number) => {
      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform1f(timeLoc, (now - start) / 1000);
      gl.uniform4fv(boltsLoc, boltData);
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
        aria-label="Lightning storm"
      />
      <p className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 text-xs text-white/60">
        Click to strike
      </p>
    </main>
  );
}
