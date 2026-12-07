"use client";

import { useEffect, useRef, useState } from "react";
import { useFFT } from "../../../hooks/useFFT";
import { useTremolo } from "../../../hooks/useTremelo";
import FFTVisualizer from "../../../components/FFTVisualizer";
import FFTVelocityVisualizer from "../../../components/FFTVelocityVisualizer";

const MAX_BURSTS = 8;
const FLARE_LIFETIME = 3;
const TAU = Math.PI * 2;
const EDDY_BANDS = 48;
const EDDY_THRESHOLD = 0.25;
const EDDY_GROW = 1.2;
const EDDY_RETRACT = 0.8;
const MAX_SPIN = 8;
const SPIN_IMPULSE = 0.008;
const SPIN_FRICTION = 0;
const SPIN_UNWIND = 1;
const JET_DECAY = 1.6;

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
uniform float u_spikeOn;
uniform float u_rot;
uniform float u_jetDecay;
uniform float u_mouseR;
uniform float u_tremolo;
uniform float u_tremoloOn;
uniform float u_tremoloGain;
uniform float u_eddy[${EDDY_BANDS}];
uniform vec4 u_bursts[${MAX_BURSTS}];
const float PI = 3.14159265;
const float TAU = 6.2831853;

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

// Click bursts shoot a stream outward that sheds alternating vortices (Karman street).
float jets(float a, float r) {
  float total = 0.0;
  for (int i = 0; i < ${MAX_BURSTS}; i++) {
    vec4 burst = u_bursts[i];
    float age = u_time - burst.y;
    if (burst.z <= 0.0 || age < 0.0 || age > ${FLARE_LIFETIME}.0) continue;
    float reach = 1.4 * (1.0 - exp(-age * 1.8));
    float fade = exp(-age * u_jetDecay);
    float offset = atan(sin(a - burst.x), cos(a - burst.x));
    float lateral = r * offset;
    float swing = 0.2 * u_mouseR * (0.3 + r) * (0.5 + 0.5 * min(age, 1.5));
    float shed = swing * sin(10.0 * r - 6.0 * age);
    float width = 0.05 + 0.03 * r;
    float body = exp(-pow((lateral - shed) / width, 2.0)) * (1.0 - smoothstep(reach - 0.2, reach, r));
    total = max(total, burst.z * fade * body);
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

float pulseWave() {
  return u_spikeOn * pow(0.5 + 0.5 * cos(u_spikePhase), 6.0);
}

float inkRadius(float a, float base, vec2 seed) {
  vec2 dir = vec2(cos(a), sin(a));
  float lobes = fbm(dir * 1.3 + seed + vec2(u_time * 0.03, 0.0));
  return base * (0.8 + 0.4 * lobes) + 0.35 * flares(a);
}

mat2 rot(float t) {
  float c = cos(t);
  float s = sin(t);
  return mat2(c, -s, s, c);
}

// Rotates the noise domain more near the center, so it spins like a tornado.
vec2 swirl(vec2 p, float amount) {
  return rot(amount * exp(-length(p) * 0.9)) * p;
}

// Thin ridges along noise contours, read as veins.
float veins(vec2 p) {
  float n = fbm(p * 1.6 + vec2(3.3, 1.1));
  return pow(1.0 - abs(2.0 * n - 1.0), 10.0);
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

// Eddy arms rise from the center at each audio band's angle, reaching out by u_eddy.
float eddyField(vec2 uv, float r, float t) {
  float total = 0.0;
  for (int i = 0; i < ${EDDY_BANDS}; i++) {
    float reach = u_eddy[i];
    if (reach <= 0.0) continue;
    float center = (float(i) + 0.5) / float(${EDDY_BANDS});
    float d = abs(t - center);
    d = min(d, 1.0 - d) * TAU;
    float tip = 0.2 + reach * 0.9;
    float along = smoothstep(0.18, 0.24, r) * (1.0 - smoothstep(tip - 0.12, tip, r));
    float width = 0.06 + 0.03 * reach;
    float arm = exp(-pow(d * r / width, 2.0));
    float curl = 0.55 + 0.45 * perlin(vec2(r * 5.0 - reach * 3.0 + float(i), u_time * 0.6 + float(i)));
    total = max(total, along * arm * curl);
  }
  return total;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  float r = length(uv);
  float a = atan(uv.y, uv.x);
  vec3 neonBright = vec3(1.0, 0.28, 0.02);
  vec3 neonDeep = vec3(0.9, 0.04, 0.0);

  vec3 color = vec3(0.012, 0.0, 0.0);
  // Tremolo drives the aura's size and brightness when on; otherwise the spike pulse does.
  bool tremoloDriven = u_tremoloOn > 0.5;
  float glowPulse = tremoloDriven ? u_tremolo : pulseWave();
  float auraSize = tremoloDriven ? 1.0 : u_spikeAmount;
  // Falloff is steeper at low tremolo levels, so the aura reaches half as far at zero.
  float falloff = tremoloDriven ? mix(24.0, 6.0, glowPulse) : 6.0;
  float auraGain = tremoloDriven ? 0.5 * u_tremoloGain : 1.0;
  for (int i = 0; i < 3; i++) {
    float radius = inkRadius(a, layerBase(i), layerSeed(i));
    float halo = exp(-max(r - radius - auraSize * 0.1 * glowPulse, 0.0) * falloff / (1.0 + 1.5 * glowPulse));
    float glowNoise = fbm(uv * 3.0 + layerSeed(i) + vec2(u_time * 0.08, 0.0));
    color += mix(neonDeep, neonBright, glowNoise) * halo * 0.9 * (1.0 + 0.5 * auraSize * glowPulse) * auraGain;
  }

  float jet = jets(a, r);
  for (int j = 0; j < 3; j++) {
    int i = 2 - j;
    float radius = inkRadius(a, layerBase(i), layerSeed(i));
    vec2 domain = swirl(uv * 2.6, u_rot);
    float smoke = smokeField(domain, layerSeed(i));
    float vein = veins(domain + layerSeed(i));
    // Warped density pushes the boundary in and out, so the edge breaks into wisps.
    float boundary = r - radius + (smoke - 0.5) * 0.32 - 0.5 * jet;
    float solid = 1.0 - smoothstep(-0.03, 0.05, boundary);
    float density = mix(0.15, 1.0, smoothstep(0.32, 0.68, smoke));
    density *= 1.0 - 0.6 * vein;
    float mask = solid * density;
    vec3 inkColor = vec3(0.006) + vec3(0.05) * smoke * smoke * smoke;
    color = mix(color, inkColor, mask);
  }

  float eddy = eddyField(uv, r, fract((PI * 0.5 - a) / TAU));
  color = mix(color, vec3(0.006), clamp(eddy, 0.0, 1.0));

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

export default function TornadoPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const spikeHzRef = useRef(0);
  const spikeSizeRef = useRef(0);
  const velocityThresholdRef = useRef(2);
  const eddyRetractRef = useRef(EDDY_RETRACT);
  const jetDecayRef = useRef(JET_DECAY);
  const tremoloOnRef = useRef(false);
  const tremoloGainRef = useRef(1);
  const [tremoloGain, setTremoloGain] = useState(1);
  const mouseRRef = useRef(0.5);
  const latchRef = useRef(new Uint8Array(EDDY_BANDS));
  const rotRef = useRef(0);
  const spinRef = useRef(0);
  const [spikeHz, setSpikeHz] = useState(0);
  const [spikeSize, setSpikeSize] = useState(0);
  const [velocityThreshold, setVelocityThreshold] = useState(2);
  const [eddyRetract, setEddyRetract] = useState(EDDY_RETRACT);
  const [jetDecay, setJetDecay] = useState(JET_DECAY);
  const { active: audioActive, error: audioError, start: startAudio, stop: stopAudio, bandsRef, velocityRef } = useFFT({
    bands: EDDY_BANDS,
    minHz: 20,
    maxHz: 20000,
  });
  const handleAudioToggle = () => {
    if (audioActive) stopAudio();
    else void startAudio();
  };
  const {
    active: tremoloActive,
    error: tremoloError,
    start: startTremolo,
    stop: stopTremolo,
    snapshotRef: tremoloSnapshotRef,
  } = useTremolo();
  const handleTremoloToggle = () => {
    if (tremoloActive) stopTremolo();
    else void startTremolo();
  };

  useEffect(() => {
    tremoloOnRef.current = tremoloActive;
  }, [tremoloActive]);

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
    const spikeOnLoc = gl.getUniformLocation(program, "u_spikeOn");
    const burstsLoc = gl.getUniformLocation(program, "u_bursts");
    const rotLoc = gl.getUniformLocation(program, "u_rot");
    const jetDecayLoc = gl.getUniformLocation(program, "u_jetDecay");
    const mouseRLoc = gl.getUniformLocation(program, "u_mouseR");
    const tremoloLoc = gl.getUniformLocation(program, "u_tremolo");
    const tremoloOnLoc = gl.getUniformLocation(program, "u_tremoloOn");
    const tremoloGainLoc = gl.getUniformLocation(program, "u_tremoloGain");
    const eddyLoc = gl.getUniformLocation(program, "u_eddy");
    const eddyReach = new Float32Array(EDDY_BANDS);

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

    // Scrolling up turns the inner nodes counter-clockwise, scrolling down clockwise.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      spinRef.current = Math.max(-MAX_SPIN, Math.min(MAX_SPIN, spinRef.current - event.deltaY * SPIN_IMPULSE));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const dx = (event.clientX - rect.left - rect.width / 2) / rect.height;
      const dy = (rect.height / 2 - (event.clientY - rect.top)) / rect.height;
      mouseRRef.current = Math.hypot(dx, dy);
    };
    canvas.addEventListener("pointermove", onPointerMove);

    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      phase = (phase + TAU * spikeHzRef.current * dt) % TAU;

      spinRef.current *= Math.exp(-SPIN_FRICTION * dt);
      rotRef.current = rotRef.current * Math.exp(-SPIN_UNWIND * dt) + spinRef.current * dt;

      const velocity = velocityRef.current;
      const latched = latchRef.current;
      const cutoff = velocityThresholdRef.current;
      for (let i = 0; i < EDDY_BANDS; i++) {
        if (velocity[i] > cutoff) latched[i] = 1;
        else if (velocity[i] === 0) latched[i] = 0;
        if (latched[i]) {
          eddyReach[i] = Math.min(1, eddyReach[i] + EDDY_GROW * dt);
        } else {
          eddyReach[i] = Math.max(0, eddyReach[i] - eddyRetractRef.current * dt);
        }
      }
      gl.uniform1fv(eddyLoc, eddyReach);

      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform1f(timeLoc, (now - start) / 1000);
      gl.uniform1f(spikePhaseLoc, phase);
      gl.uniform1f(spikeAmountLoc, spikeSizeRef.current);
      gl.uniform1f(spikeOnLoc, spikeHzRef.current > 0 && spikeSizeRef.current > 0 ? 1 : 0);
      gl.uniform4fv(burstsLoc, burstData);
      gl.uniform1f(rotLoc, rotRef.current);
      gl.uniform1f(jetDecayLoc, jetDecayRef.current);
      gl.uniform1f(mouseRLoc, mouseRRef.current);
      const tremoloOn = tremoloOnRef.current;
      gl.uniform1f(tremoloLoc, tremoloOn ? tremoloSnapshotRef.current.envelopeLevel : 0);
      gl.uniform1f(tremoloOnLoc, tremoloOn ? 1 : 0);
      gl.uniform1f(tremoloGainLoc, tremoloGainRef.current);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("pointermove", onPointerMove);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, [velocityRef, tremoloSnapshotRef]);

  return (
    <main className="fixed inset-0 overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair touch-none"
        aria-label="Tornado"
      />

      <section className="fixed bottom-3 left-3 right-3 z-20 flex max-w-3xl flex-col items-start gap-2 border border-white/20 bg-black/55 px-3 py-2 text-xs text-white backdrop-blur-md sm:left-auto sm:bottom-4 sm:right-4">
        <label className="flex items-center gap-2">
          <span>Spike Hz</span>
          <input
            type="range"
            min="0"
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
          <span>Aura size</span>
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
        <label className="flex items-center gap-2">
          <span>Velocity threshold</span>
          <input
            type="range"
            min="0"
            max="10"
            step="0.1"
            value={velocityThreshold}
            onChange={(event) => {
              const value = Number(event.target.value);
              velocityThresholdRef.current = value;
              setVelocityThreshold(value);
            }}
            className="w-24 accent-white"
          />
          <span className="w-10 tabular-nums">{velocityThreshold.toFixed(1)}</span>
        </label>
        <label className="flex items-center gap-2">
          <span>Eddy retract</span>
          <input
            type="range"
            min="0.1"
            max="3"
            step="0.05"
            value={eddyRetract}
            onChange={(event) => {
              const value = Number(event.target.value);
              eddyRetractRef.current = value;
              setEddyRetract(value);
            }}
            className="w-24 accent-white"
          />
          <span className="w-10 tabular-nums">{eddyRetract.toFixed(2)}</span>
        </label>
        <label className="flex items-center gap-2">
          <span>Tendril decay</span>
          <input
            type="range"
            min="0.2"
            max="5"
            step="0.1"
            value={jetDecay}
            onChange={(event) => {
              const value = Number(event.target.value);
              jetDecayRef.current = value;
              setJetDecay(value);
            }}
            className="w-24 accent-white"
          />
          <span className="w-10 tabular-nums">{jetDecay.toFixed(1)}</span>
        </label>
        <button
          type="button"
          onClick={handleAudioToggle}
          className="border border-white/40 px-2 py-1 hover:bg-white/10"
        >
          {audioActive ? "Stop audio" : "Listen to system audio"}
        </button>
        {audioError && <span className="w-full text-red-300">{audioError}</span>}
        <label className="flex items-center gap-2">
          <span>Tremolo brightness</span>
          <input
            type="range"
            min="0"
            max="2"
            step="0.05"
            value={tremoloGain}
            onChange={(event) => {
              const value = Number(event.target.value);
              tremoloGainRef.current = value;
              setTremoloGain(value);
            }}
            className="w-24 accent-white"
          />
          <span className="w-10 tabular-nums">{tremoloGain.toFixed(2)}</span>
        </label>
        <button
          type="button"
          onClick={handleTremoloToggle}
          className="border border-white/40 px-2 py-1 hover:bg-white/10"
        >
          {tremoloActive ? "Stop tremolo aura" : "Drive aura from tremolo"}
        </button>
        {tremoloError && <span className="w-full text-red-300">{tremoloError}</span>}
      </section>

      <div className="fixed bottom-4 left-4 z-20 flex flex-col gap-2 border border-white/20 bg-black/55 p-2 backdrop-blur-md">
        <FFTVisualizer bandsRef={bandsRef} threshold={EDDY_THRESHOLD} />
        <FFTVelocityVisualizer velocityRef={velocityRef} latchedRef={latchRef} threshold={velocityThreshold} />
      </div>
    </main>
  );
}
