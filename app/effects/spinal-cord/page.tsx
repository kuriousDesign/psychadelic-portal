"use client";

import { useEffect, useRef, useState } from "react";
import { useEssentia, type EssentiaSnapshot } from "../../../hooks/useEssentia";
import { midiFromHz, noteFromHz } from "../../../hooks/usePitchy";

const BELLS = 26;
const MAX_NODES = 24;
const NODE_LIFE_SEC = 14;
const BRANCH_MIN_SEC = 0.15;
const BRANCH_MAX_SEC = 0.6;
const LOW_MIDI = 40;
const HIGH_MIDI = 88;
const Y_BOTTOM = -0.8;
const Y_TOP = 0.8;
const VOICED_CONFIDENCE = 0.8;
const LEVEL_GAIN = 6;
const PITCH_GLIDE = 7;
const PRESENCE_GLIDE = 8;
const LEVEL_GLIDE = 10;
const SUN_COLS = 18;
const SUN_ROWS = 15;
const SUN_TEX = 256;
const SUN_COUNT = 45;
const SUN_RADIUS = 0.4;
const DOT_RADIUS = 0.011;
const GOLDEN_ANGLE = 2.39996323;

type Controls = { eyeHue: number; spineHue: number; speed: number; grid: number; spacing: number; ringSpeed: number };
const DEFAULT_CONTROLS: Controls = { eyeHue: 0, spineHue: 0, speed: 1, grid: 1, spacing: 1, ringSpeed: 1 };

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;
const int BELLS = ${BELLS};
const int MAX_NODES = ${MAX_NODES};
uniform float u_cols;
uniform float u_rows;
uniform float u_spacing;
uniform float u_ringSpeed;
const float DOT_RADIUS = ${DOT_RADIUS.toFixed(4)};
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_wall;
uniform float u_eyeHue;
uniform float u_spineHue;
uniform sampler2D u_sun;
uniform float u_pitchY;
uniform float u_presence;
uniform float u_level;
uniform float u_burstAge;
uniform vec2 u_burstPos;
uniform float u_eq[8];
uniform int u_nodeCount;
// Per node: x, y, birth time, hasParent. Per stem: parent x, parent y.
uniform vec4 u_nodes[MAX_NODES];
uniform vec4 u_stems[MAX_NODES];

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 3; i++) {
    value += amplitude * valueNoise(p);
    p = p * 2.03 + vec2(4.1, 7.7);
    amplitude *= 0.5;
  }
  return value;
}

// The cord meanders with the sound level, so it dances harder when the music is loud.
float spineX(float y) {
  float amp = 0.04 + 0.1 * u_level;
  return amp * sin(y * 5.0 + u_time * (0.5 + u_level)) + 0.02 * (1.0 + 2.0 * u_level) * sin(y * 13.0 - u_time * (0.9 + 1.5 * u_level));
}

// Each EQ band adds a harmonic to the ripple's edge, so the ring wobbles around its circumference.
float ringWobble(float ang) {
  float w = 0.0;
  for (int k = 0; k < 8; k++) {
    float fk = float(k);
    w += u_eq[k] * sin((fk + 2.0) * ang + u_time * (1.3 + 0.35 * fk) + fk * 1.7);
  }
  return w;
}

// Rotates a colour around the grey axis, so a hue slider shifts it while keeping its brightness roughly constant.
vec3 hueShift(vec3 c, float a) {
  vec3 k = vec3(0.57735);
  return c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a));
}


void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  vec3 deep = hueShift(vec3(0.02, 0.14, 0.03), u_spineHue);
  vec3 bright = hueShift(vec3(0.6, 1.0, 0.35), u_spineHue);
  vec3 teal = hueShift(vec3(0.15, 0.85, 0.6), u_spineHue);
  vec3 color = vec3(0.0, 0.006, 0.002);

  // Background: a fixed grid of 15×12 cells, each holding a sunflower cluster of dots.
  // The cluster layout comes from a precomputed texture in unit-cell coordinates.
  // A click starts a ring that expands from the click point; its edge wobbles with the EQ.
  float burstOn = step(0.0, u_burstAge) * (1.0 - smoothstep(3.0, 4.0, u_burstAge));
  // The ring dims as it travels outward and is gone by the time it nears the screen edge.
  float distFade = 1.0 - smoothstep(0.1, 1.1, u_burstAge * 0.4 * u_ringSpeed);
  vec3 amber = hueShift(vec3(1.0, 0.36, 0.0), u_eyeHue);
  vec3 eyeTeal = hueShift(vec3(0.15, 0.85, 0.6), u_eyeHue);
  vec3 eyeHot = hueShift(vec3(1.0, 0.25, 0.04), u_eyeHue);
  vec2 cellSize = vec2(u_resolution.x / u_resolution.y / u_cols, 1.0 / u_rows);
  // Clusters are laid out on a pitch that the spacing slider scales; each cluster keeps its own cell size.
  vec2 pitch = cellSize * u_spacing;
  for (int dj = -1; dj <= 1; dj++) {
    for (int dk = -1; dk <= 1; dk++) {
      vec2 cellId = floor(uv / pitch) + vec2(float(dk), float(dj));
      // Odd rows are shifted half a pitch so clusters nest between their neighbours above and below.
      vec2 cc = (cellId + 0.5) * pitch + vec2(mod(cellId.y, 2.0) * 0.5 * pitch.x, 0.0);
      vec2 local = (uv - cc) / cellSize;
      if (abs(local.x) > 0.5 || abs(local.y) > 0.5) continue;
      // Texture: RG = dot centre in unit-cell space (offset by 0.5), B = dot id.
      vec4 s = texture2D(u_sun, local + 0.5);
      vec2 dotCentre = cc + (s.xy - 0.5) * cellSize;
      float dotR = length(uv - dotCentre) / DOT_RADIUS;
      float dome = 1.0 - smoothstep(0.2, 1.0, dotR);
      float sphere = sqrt(max(0.0, 1.0 - 0.8 * dotR * dotR));
      float dotShade = sphere * (0.5 + 0.5 * hash(vec2(cellId.x + s.b * 255.0, cellId.y)));
      vec2 fromClick = dotCentre - u_burstPos;
      float ang = atan(fromClick.y, fromClick.x);
      float ringR = u_burstAge * 0.4 * u_ringSpeed + 0.012 * sin(3.0 * ang + u_time * 2.0) + 0.04 * ringWobble(ang);
      float ahead = length(fromClick) - ringR;
      float afterglow = ahead < 0.0 ? exp(ahead * 4.0) * exp(-u_burstAge * 0.8) : 0.0;
      float burst = burstOn * distFade * (exp(-ahead * ahead * 900.0) + 0.6 * afterglow);
      // Amber at the centre of each dot, blending into the teal tone toward the rims.
      vec3 eyeColor = mix(amber, eyeTeal, smoothstep(0.35, 0.95, dotR));
      color += eyeColor * dotShade * dome * 0.22;
      color += mix(eyeColor, eyeHot, sphere * 0.5) * dome * burst * 0.55;
    }
  }

  // Each bell is a small ruffled disc on the spine, with its own size and sway. Bells near the sung pitch light up.
  for (int i = 0; i < BELLS; i++) {
    float fi = float(i);
    float yk = mix(${Y_BOTTOM.toFixed(2)}, ${Y_TOP.toFixed(2)}, (fi + hash(vec2(fi, 1.3))) / float(BELLS));
    float size = 0.45 + 0.8 * hash(vec2(fi, 5.1));
    float sway = (hash(vec2(fi, 9.2)) - 0.5) * 0.08;
    vec2 center = vec2(spineX(yk) + sway, yk);
    float tilt = (hash(vec2(fi, 2.9)) - 0.5) * 0.9;
    vec2 d = uv - center;
    vec2 rd = vec2(cos(tilt) * d.x + sin(tilt) * d.y, -sin(tilt) * d.x + cos(tilt) * d.y);
    vec2 q = rd / (vec2(0.14 + 0.06 * hash(vec2(fi, 4.4)), 0.08 + 0.04 * hash(vec2(fi, 6.6))) * size);
    float r = length(q);
    float ang = atan(q.y, q.x);

    // Organic outline: noise warps the edge slowly, so no two bells share a silhouette.
    float warpT = u_time * 0.25 + fi;
    vec2 warp = vec2(fbm(q * 1.6 + vec2(fi, warpT)), fbm(q * 1.6 + vec2(warpT, fi + 3.0)));
    float wobble = fbm(vec2(ang * 1.2 + fi, warpT) + warp * 1.5) - 0.5;
    // Scalloped rim: each bell has its own number of lobes, like the reference.
    float lobes = 6.0 + floor(hash(vec2(fi, 8.8)) * 5.0);
    float scallop = 0.5 + 0.5 * cos(ang * lobes + fi * 2.1);
    float ruffleAmount = 0.6 + 0.8 * u_level;
    float edge = r - (1.0 + wobble * (0.4 + 0.2 * ruffleAmount) + 0.1 * scallop * scallop + 0.02 * sin(ang * 3.0 + fi * 1.7 + u_time * 0.6));

    float dy = (yk - u_pitchY) / 0.12;
    float near = exp(-dy * dy);
    float lit = u_presence * (0.2 + 0.8 * near);

    float outline = exp(-abs(edge) * 45.0);
    // Fine radial strands inside each bell, jittered so they look grown rather than drawn.
    float jitter = fbm(vec2(ang * 2.0 + fi, r * 3.0 + warpT * 0.2)) * 4.0;
    float strands = pow(0.5 + 0.5 * sin(ang * 90.0 + jitter), 10.0) * (1.0 - smoothstep(0.2, 1.0, r));
    float inside = 1.0 - smoothstep(-0.02, 0.02, edge);
    float inner = fbm(q * 2.5 + vec2(fi * 2.0, warpT));
    float rim = smoothstep(0.1, 1.0, r);

    // Wispy strands trail outward from the bell's edge and fade with distance.
    float wave = sin(r * 7.0 - u_time * 1.2 + fi);
    float strand = smoothstep(0.8, 1.0, sin(ang * 23.0 + fi * 5.0 + 2.0 * wave + 3.0 * warp.x));
    float trail = strand * step(1.0, r) * exp(-(r - 1.0) * 2.5) * (0.3 + 0.7 * u_level);

    color += bright * outline * (0.5 + 0.5 * lit + 0.2 * u_level);
    color += mix(deep, teal, inner) * inside * rim * (0.1 + 0.35 * lit);
    color += mix(deep, bright, strands) * inside * (0.08 + 0.3 * lit);
    color += bright * trail * (0.4 + 0.6 * lit);
  }

  // Central cord with fibers fanning out from it.
  float sx = spineX(uv.y);
  float dx = uv.x - sx;
  float cord = exp(-(dx * dx) / (0.01 * 0.01));
  // Fibers run along the cord (varying across x) so they don't read as horizontal streaks.
  float fibers = pow(0.5 + 0.5 * sin(dx * 160.0 + 3.0 * sin(uv.y * 7.0 + u_time * 1.1) + fbm(vec2(uv.y * 6.0 + dx * 4.0, u_time * 0.2)) * 8.0), 6.0);
  float fiberSpread = exp(-abs(dx) * 12.0);
  float hy = (uv.y - u_pitchY) / 0.25;
  float heightLift = 0.3 + 0.7 * exp(-hy * hy);
  color += teal * cord * (0.12 + 0.5 * u_presence * heightLift);
  color += mix(deep, bright, fibers) * fiberSpread * (0.05 + 0.3 * u_presence * heightLift);

  // Each onset adds a node at its pitch height; stems grow out from it and fork off recent nodes.
  for (int i = 0; i < MAX_NODES; i++) {
    if (i >= u_nodeCount) break;
    vec4 n = u_nodes[i];
    vec4 s = u_stems[i];
    float age = u_wall - n.z;
    float alive = 0.3 + 0.7 * exp(-age * 0.18);
    vec2 b = vec2(n.x, n.y);
    if (n.w > 0.5) {
      vec2 a = vec2(s.x, s.y);
      vec2 pa = uv - a;
      vec2 ba = b - a;
      float len2 = max(dot(ba, ba), 1e-6);
      float hRaw = dot(pa, ba) / len2;
      float h = clamp(hRaw, 0.0, 1.0);
      // Keep the stem inside its own segment; without this, the clamped end runs off to the screen edge.
      float inSegment = step(0.0, hRaw) * step(hRaw, 1.0);
      vec2 perp = vec2(-ba.y, ba.x) / sqrt(len2);
      // Bow each stem sideways and let it wander, so it grows as a curve rather than a straight line.
      float bow = (0.6 * fbm(vec2(h * 3.0 + float(i) * 1.7, u_time * 0.3)) - 0.3) * 0.25 * sin(3.14159 * h);
      float ds = dot(pa - ba * h, perp / max(length(perp), 1e-6)) - bow;
      float grow = clamp(age * 1.6, 0.0, 1.0);
      float reveal = 1.0 - smoothstep(grow - 0.04, grow, h);
      float stem = exp(-ds * ds * 9000.0) * 0.5 + 0.06 * exp(-abs(ds) * 14.0);
      color += teal * stem * reveal * alive * inSegment;

      // Fine tendrils that fork off the stem and fade out.
      float tendril = pow(valueNoise(vec2(h * 40.0 + float(i) * 3.3, age * 2.0)), 6.0);
      color += teal * tendril * exp(-abs(ds) * 22.0) * reveal * alive * 0.5 * inSegment;
    }
  }

  color = pow(clamp(color, 0.0, 1.0), vec3(0.9));
  gl_FragColor = vec4(color, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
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

type BranchNode = { x: number; y: number; t: number; px: number; py: number; hasParent: boolean };

// Mirrors spineX in the shader so root nodes sit on the cord.
function spineXAt(y: number, t: number, level: number): number {
  const amp = 0.04 + 0.1 * level;
  return amp * Math.sin(y * 5 + t * (0.5 + level)) + 0.02 * (1 + 2 * level) * Math.sin(y * 13 - t * (0.9 + 1.5 * level));
}

// Maps a snapshot to a height in [Y_BOTTOM, Y_TOP]; higher notes sit higher on the cord.
function heightForSnapshot(snapshot: EssentiaSnapshot | null): { y: number; voiced: boolean } {
  if (!snapshot) return { y: 0, voiced: false };
  const { pitchHz, pitchConfidence } = snapshot;
  const voiced = pitchConfidence >= VOICED_CONFIDENCE && pitchHz > 0;
  if (!voiced) return { y: 0, voiced: false };
  const t = Math.min(1, Math.max(0, (midiFromHz(pitchHz) - LOW_MIDI) / (HIGH_MIDI - LOW_MIDI)));
  return { y: Y_BOTTOM + t * (Y_TOP - Y_BOTTOM), voiced: true };
}

// One cluster as a lookup texture over the unit cell. Dot n sits at radius SUN_RADIUS·√((n+0.5)/SUN_COUNT)
// and angle n·golden angle, packing the disc like a sunflower head. Every texel stores its nearest dot:
// RG = that dot's offset (encoded over [0,1]), B = its id.
function buildSunflowerTexture(): Uint8Array {
  const dots = Array.from({ length: SUN_COUNT }, (_, n) => {
    const r = SUN_RADIUS * Math.sqrt((n + 0.5) / SUN_COUNT);
    const a = n * GOLDEN_ANGLE;
    return { x: r * Math.cos(a), y: r * Math.sin(a), id: (n + 0.5) / SUN_COUNT };
  });
  const data = new Uint8Array(SUN_TEX * SUN_TEX * 4);
  for (let gy = 0; gy < SUN_TEX; gy++) {
    for (let gx = 0; gx < SUN_TEX; gx++) {
      const px = (gx + 0.5) / SUN_TEX - 0.5;
      const py = (gy + 0.5) / SUN_TEX - 0.5;
      let best = dots[0];
      let bestD = Infinity;
      for (const d of dots) {
        const dd = (d.x - px) ** 2 + (d.y - py) ** 2;
        if (dd < bestD) {
          bestD = dd;
          best = d;
        }
      }
      const o = 4 * (gy * SUN_TEX + gx);
      data[o] = Math.round((best.x + 0.5) * 255);
      data[o + 1] = Math.round((best.y + 0.5) * 255);
      data[o + 2] = Math.round(best.id * 255);
      data[o + 3] = 255;
    }
  }
  return data;
}

export default function SpinalCordPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { active, error, start, stop, snapshotRef, spectrumRef } = useEssentia();
  const [readout, setReadout] = useState<{ note: string; cents: number; hz: number } | null>(null);
  const [controls, setControls] = useState<Controls>(DEFAULT_CONTROLS);
  const controlsRef = useRef(controls);

  useEffect(() => {
    controlsRef.current = controls;
  }, [controls]);

  const updateControl = (key: keyof Controls, value: number) => {
    setControls((current) => ({ ...current, [key]: value }));
  };

  const handleToggle = () => {
    if (active) stop();
    else void start();
  };

  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      const snapshot = snapshotRef.current;
      if (!snapshot || !heightForSnapshot(snapshot).voiced) {
        setReadout(null);
        return;
      }
      setReadout({ ...noteFromHz(snapshot.pitchHz), hz: snapshot.pitchHz });
    }, 150);
    return () => window.clearInterval(id);
  }, [active, snapshotRef]);

  const burstStartRef = useRef<number | null>(null);
  const burstPosRef = useRef({ x: 0, y: 0 });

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

    const sunTexture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sunTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, "u_sun"), 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SUN_TEX, SUN_TEX, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildSunflowerTexture());

    const resolutionLoc = gl.getUniformLocation(program, "u_resolution");
    const timeLoc = gl.getUniformLocation(program, "u_time");
    const wallLoc = gl.getUniformLocation(program, "u_wall");
    const eyeHueLoc = gl.getUniformLocation(program, "u_eyeHue");
    const spineHueLoc = gl.getUniformLocation(program, "u_spineHue");
    const colsLoc = gl.getUniformLocation(program, "u_cols");
    const rowsLoc = gl.getUniformLocation(program, "u_rows");
    const spacingLoc = gl.getUniformLocation(program, "u_spacing");
    const ringSpeedLoc = gl.getUniformLocation(program, "u_ringSpeed");
    const pitchYLoc = gl.getUniformLocation(program, "u_pitchY");
    const presenceLoc = gl.getUniformLocation(program, "u_presence");
    const levelLoc = gl.getUniformLocation(program, "u_level");
    const burstLoc = gl.getUniformLocation(program, "u_burstAge");
    const burstPosLoc = gl.getUniformLocation(program, "u_burstPos");
    const eqLoc = gl.getUniformLocation(program, "u_eq[0]");
    // Spectrum split into 8 log-spaced bands, normalised by a slowly decaying peak so quiet and loud music both drive the ring.
    const EQ_EDGES_HZ = [40, 100, 200, 400, 800, 1600, 3200, 6400, 12800];
    const eqRaw = new Float32Array(8);
    const eqData = new Float32Array(8);
    let eqPeak = 0;
    const nodeCountLoc = gl.getUniformLocation(program, "u_nodeCount");
    const nodesLoc = gl.getUniformLocation(program, "u_nodes[0]");
    const stemsLoc = gl.getUniformLocation(program, "u_stems[0]");
    const nodeData = new Float32Array(MAX_NODES * 4);
    const stemData = new Float32Array(MAX_NODES * 4);
    const nodes: BranchNode[] = [];
    let lastSpawn = -Infinity;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const origin = performance.now();
    let last = origin;
    let pitchY = 0;
    let presence = 0;
    let level = 0;
    // Motion clock advances at the wave-speed setting; node lifetimes still use real time.
    let clock = 0;
    let raf = 0;

    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      const { eyeHue, spineHue, speed, grid, spacing, ringSpeed } = controlsRef.current;
      clock += dt * speed;

      const snapshot = snapshotRef.current;
      const target = heightForSnapshot(snapshot);
      const nowSec = (now - origin) / 1000;
      if (target.voiced) pitchY += (target.y - pitchY) * (1 - Math.exp(-dt * PITCH_GLIDE));
      presence += ((target.voiced ? 1 : 0) - presence) * (1 - Math.exp(-dt * PRESENCE_GLIDE));
      const targetLevel = Math.min(1, (snapshot?.features.rms ?? 0) * LEVEL_GAIN);
      level += (targetLevel - level) * (1 - Math.exp(-dt * LEVEL_GLIDE));

      // Branches grow continuously while sound is present; louder sound grows them faster.
      const interval = BRANCH_MAX_SEC - (BRANCH_MAX_SEC - BRANCH_MIN_SEC) * level;
      if (level > 0.05 && nowSec - lastSpawn >= interval) {
        const y = target.voiced ? target.y : Y_BOTTOM + Math.random() * (Y_TOP - Y_BOTTOM);
        // Each branch sprouts a short offshoot from the spine at its height, not a long line to another node.
        const px = spineXAt(y, clock, level);
        const side = Math.random() < 0.5 ? -1 : 1;
        const x = Math.max(-0.5, Math.min(0.5, px + side * (0.03 + Math.random() * 0.06)));
        nodes.push({ x, y, t: nowSec, px, py: y, hasParent: true });
        if (nodes.length > MAX_NODES) nodes.shift();
        lastSpawn = nowSec;
      }
      while (nodes.length > 0 && nowSec - nodes[0].t > NODE_LIFE_SEC) nodes.shift();

      nodeData.fill(0);
      stemData.fill(0);
      nodes.forEach((node, i) => {
        nodeData.set([node.x, node.y, node.t, node.hasParent ? 1 : 0], i * 4);
        stemData.set([node.px, node.py, 0, 0], i * 4);
      });
      gl.uniform1i(nodeCountLoc, nodes.length);
      gl.uniform4fv(nodesLoc, nodeData);
      gl.uniform4fv(stemsLoc, stemData);

      const spectrum = spectrumRef.current;
      let maxRaw = 0;
      for (let k = 0; k < 8; k++) {
        let mean = 0;
        if (spectrum.binHz > 0) {
          const i0 = Math.floor(EQ_EDGES_HZ[k] / spectrum.binHz);
          const i1 = Math.min(spectrum.bins.length, Math.ceil(EQ_EDGES_HZ[k + 1] / spectrum.binHz));
          let sum = 0;
          for (let i = i0; i < i1; i++) sum += spectrum.bins[i];
          if (i1 > i0) mean = sum / (i1 - i0);
        }
        eqRaw[k] = mean;
        maxRaw = Math.max(maxRaw, mean);
      }
      eqPeak = Math.max(eqPeak * Math.exp(-dt * 0.5), maxRaw, 1e-3);
      for (let k = 0; k < 8; k++) {
        eqData[k] += (eqRaw[k] / eqPeak - eqData[k]) * (1 - Math.exp(-dt * 25));
      }

      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform2f(burstPosLoc, burstPosRef.current.x, burstPosRef.current.y);
      gl.uniform1fv(eqLoc, eqData);
      gl.uniform1f(timeLoc, clock);
      gl.uniform1f(wallLoc, nowSec);
      gl.uniform1f(eyeHueLoc, (eyeHue * Math.PI) / 180);
      gl.uniform1f(spineHueLoc, (spineHue * Math.PI) / 180);
      gl.uniform1f(colsLoc, Math.round(SUN_COLS * grid));
      gl.uniform1f(rowsLoc, Math.round(SUN_ROWS * grid));
      gl.uniform1f(spacingLoc, spacing);
      gl.uniform1f(ringSpeedLoc, ringSpeed);
      gl.uniform1f(pitchYLoc, pitchY);
      gl.uniform1f(presenceLoc, presence);
      gl.uniform1f(levelLoc, level);
      gl.uniform1f(burstLoc, burstStartRef.current === null ? -1 : (now - burstStartRef.current) / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      gl.deleteBuffer(buffer);
      gl.deleteTexture(sunTexture);
      gl.deleteProgram(program);
    };
  }, [snapshotRef, spectrumRef]);

  return (
    <main className="fixed inset-0 overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        aria-label="Spinal cord"
        onClick={(event) => {
          // Store the click in the shader's centred, height-normalised coordinates.
          const rect = event.currentTarget.getBoundingClientRect();
          burstPosRef.current = {
            x: (event.clientX - rect.left - rect.width / 2) / rect.height,
            y: (rect.height / 2 - (event.clientY - rect.top)) / rect.height,
          };
          burstStartRef.current = performance.now();
        }}
      />

      <section className="fixed bottom-3 left-3 z-20 flex flex-col items-start gap-2 border border-white/20 bg-black/55 px-3 py-2 text-xs text-white backdrop-blur-md">
        <button type="button" onClick={handleToggle} className="border border-white/40 px-2 py-1 hover:bg-white/10">
          {active ? "Stop audio" : "Listen to system audio"}
        </button>
        <span className="tabular-nums">
          {readout ? `${readout.note} ${readout.cents >= 0 ? "+" : ""}${readout.cents}¢ · ${readout.hz.toFixed(1)} Hz` : "no pitch"}
        </span>
        <label className="flex w-64 items-center gap-3">
          <span className="w-24">Fly-eye hue</span>
          <input type="range" min={0} max={360} step={1} value={controls.eyeHue} onChange={(event) => updateControl("eyeHue", Number(event.target.value))} className="flex-1" />
          <span className="w-10 text-right tabular-nums">{controls.eyeHue}°</span>
        </label>
        <label className="flex w-64 items-center gap-3">
          <span className="w-24">Spine hue</span>
          <input type="range" min={0} max={360} step={1} value={controls.spineHue} onChange={(event) => updateControl("spineHue", Number(event.target.value))} className="flex-1" />
          <span className="w-10 text-right tabular-nums">{controls.spineHue}°</span>
        </label>
        <label className="flex w-64 items-center gap-3">
          <span className="w-24">Wave speed</span>
          <input type="range" min={0} max={10} step={0.05} value={controls.speed} onChange={(event) => updateControl("speed", Number(event.target.value))} className="flex-1" />
          <span className="w-10 text-right tabular-nums">{controls.speed.toFixed(2)}×</span>
        </label>
        <label className="flex w-64 items-center gap-3">
          <span className="w-24">Grid density</span>
          <input type="range" min={0.5} max={2} step={0.05} value={controls.grid} onChange={(event) => updateControl("grid", Number(event.target.value))} className="flex-1" />
          <span className="w-16 text-right tabular-nums">{Math.round(SUN_COLS * controls.grid)}×{Math.round(SUN_ROWS * controls.grid)}</span>
        </label>
        <label className="flex w-64 items-center gap-3">
          <span className="w-24">Cluster spacing</span>
          <input type="range" min={0.6} max={1.5} step={0.01} value={controls.spacing} onChange={(event) => updateControl("spacing", Number(event.target.value))} className="flex-1" />
          <span className="w-10 text-right tabular-nums">{controls.spacing.toFixed(2)}×</span>
        </label>
        <label className="flex w-64 items-center gap-3">
          <span className="w-24">Ring speed</span>
          <input type="range" min={0.25} max={3} step={0.05} value={controls.ringSpeed} onChange={(event) => updateControl("ringSpeed", Number(event.target.value))} className="flex-1" />
          <span className="w-10 text-right tabular-nums">{controls.ringSpeed.toFixed(2)}×</span>
        </label>
        {error && <span className="w-full text-red-300">{error}</span>}
      </section>
    </main>
  );
}
