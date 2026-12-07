"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const BUBBLE_COUNT = 32;
const TARGET_FPS = 60;
const FRAME_MS = 1000 / TARGET_FPS;
const MAX_DT = 1 / 30;
const TAU = Math.PI * 2;
const MAX_SPIN = 7;
const WHEEL_SPIN_SCALE = 0.004;
const SPIN_DRAG = 0.42;

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform vec4 u_bubbles[${BUBBLE_COUNT}];
uniform vec4 u_motion[${BUBBLE_COUNT}];
uniform vec3 u_light;
uniform vec2 u_palette;
uniform vec2 u_opacity;
uniform float u_time;
uniform float u_audio;
uniform float u_rotation;
const float TAU = 6.2831853;

vec3 hueRotate(vec3 color, float angle) {
  float cosine = cos(angle);
  float sine = sin(angle);
  mat3 matrix = mat3(
    0.213 + cosine * 0.787 - sine * 0.213,
    0.715 - cosine * 0.715 - sine * 0.715,
    0.072 - cosine * 0.072 + sine * 0.928,
    0.213 - cosine * 0.213 + sine * 0.143,
    0.715 + cosine * 0.285 + sine * 0.140,
    0.072 - cosine * 0.072 - sine * 0.283,
    0.213 - cosine * 0.213 - sine * 0.787,
    0.715 - cosine * 0.715 + sine * 0.715,
    0.072 + cosine * 0.928 + sine * 0.072
  );
  return clamp(matrix * color, 0.0, 1.0);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * noise(p);
    p = p * 2.03 + vec2(4.1, 7.7);
    amplitude *= 0.5;
  }
  return value;
}

float liquidField(vec2 p) {
  float field = 0.0;
  for (int i = 0; i < ${BUBBLE_COUNT}; i++) {
    vec4 bubble = u_bubbles[i];
    vec4 motion = u_motion[i];
    vec2 delta = p - bubble.xy;
    if (dot(delta, delta) > pow(bubble.z * 6.0, 2.0)) continue;
    float speed = length(motion.xy);
    float travelAngle = speed > 0.01
      ? atan(motion.y, motion.x)
      : bubble.w * TAU + u_time * 0.08;
    float angle = -travelAngle + 0.12 * sin(u_time * 1.3 + bubble.w * TAU);
    float ca = cos(angle);
    float sa = sin(angle);
    delta = mat2(ca, -sa, sa, ca) * delta;

    // Pull fast-moving liquid into long, area-preserving forms aligned with
    // its travel. Plate spin contributes even when local velocity is small.
    float elongation = 1.0 + min(1.25, speed * 0.34 + motion.z * 0.11);
    delta = vec2(delta.x / elongation, delta.y * sqrt(elongation));

    // Several incommensurate waves break the ellipse into organic lobes. The
    // phase is stable per bubble while the amplitudes breathe with sound.
    float polarAngle = atan(delta.y, delta.x);
    float lobePhase = bubble.w * 37.0 + u_time * (0.12 + bubble.w * 0.08);
    float lobes = 1.0
      + 0.16 * sin(polarAngle * 3.0 + lobePhase)
      + 0.09 * sin(polarAngle * 5.0 - lobePhase * 0.7)
      + 0.055 * sin(polarAngle * 8.0 + lobePhase * 1.3);
    lobes += u_audio * 0.06 * sin(polarAngle * 6.0 + u_time * 8.0 + bubble.w * 17.0);
    float pulse = 1.0 + u_audio * 0.08 * sin(u_time * 10.0 + bubble.w * 19.0);
    float radius = bubble.z * pulse * lobes;
    field += radius * radius / max(dot(delta, delta), 0.00035);
  }
  return field;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  float vesselRadius = 0.46 * min(1.0, u_resolution.x / u_resolution.y);
  float vesselDistance = length(uv) - vesselRadius;
  float vesselPixel = 1.5 / u_resolution.y;
  float outerRim = exp(-pow(vesselDistance / (vesselPixel * 2.5), 2.0));
  float innerRim = step(vesselDistance, 0.0) * exp(vesselDistance / 0.022);
  vec3 rimColor = mix(vec3(1.0, 0.07, 0.0), vec3(1.0, 0.36, 0.04), innerRim);

  if (vesselDistance > vesselPixel * 12.0) {
    gl_FragColor = vec4(vec3(0.0), 1.0);
    return;
  }

  vec3 shiftedLight = hueRotate(u_light, u_palette.x * TAU);
  float lightLuma = dot(shiftedLight, vec3(0.299, 0.587, 0.114));
  vec3 light = mix(vec3(lightLuma), shiftedLight, u_palette.y);
  vec2 dir = uv / max(length(uv), 0.0001);
  float poolRadius = vesselRadius * 0.9 * (1.0 + 0.22 * (noise(dir * 1.1 + vec2(0.0, u_time * 0.05)) - 0.5));
  float pool = 1.25 * smoothstep(poolRadius + 0.1, poolRadius - 0.02, length(uv));
  float field = liquidField(uv) + pool;
  float px = 1.5 / u_resolution.y;
  float inside = smoothstep(0.94, 1.04, field);
  float spinCosine = cos(-u_rotation);
  float spinSine = sin(-u_rotation);
  vec2 patchUv = mat2(spinCosine, -spinSine, spinSine, spinCosine) * uv;
  vec2 patchWarp = vec2(
    fbm(patchUv * 3.1 + vec2(u_time * 0.018, 1.7)),
    fbm(patchUv * 3.1 + vec2(6.2, -u_time * 0.014))
  );
  float patchField = fbm(patchUv * 3.4 + patchWarp * 1.65);
  float patchMask = smoothstep(0.39, 0.55, patchField);
  float patchEdge = inside * exp(-abs(patchField - 0.47) * 38.0);
  float liquidCoverage = inside * patchMask;

  float bottomGlow = exp(-5.0 * abs(uv.y + 0.48)) * (0.55 + 0.45 * noise(uv * 7.0 + u_time * 0.12));
  float halo = smoothstep(0.35, 1.0, field) * (1.0 - inside);
  vec3 background = vec3(0.0, 0.001, 0.004);
  background += light * (0.08 * bottomGlow + 0.18 * halo) * u_opacity.y;
  background *= 1.0 - inside * (1.0 - patchMask) * 0.92;

  if (inside < 0.001) {
    vec3 emptyVessel = mix(background, rimColor * 1.35, clamp(outerRim + innerRim * 0.7, 0.0, 1.0));
    gl_FragColor = vec4(emptyVessel, 1.0);
    return;
  }

  float fx = liquidField(uv + vec2(px, 0.0)) - liquidField(uv - vec2(px, 0.0));
  float fy = liquidField(uv + vec2(0.0, px)) - liquidField(uv - vec2(0.0, px));
  vec3 normal = normalize(vec3(-fx, -fy, 0.32));
  float depth = smoothstep(1.0, 3.5, field);
  float flow = noise(uv * 9.0 + vec2(u_time * 0.11, -u_time * 0.08));
  flow += 0.5 * noise(uv * 19.0 - vec2(u_time * 0.16, u_time * 0.09));

  vec3 navy = vec3(0.005, 0.03, 0.22);
  vec3 body = mix(navy, light, 0.8 + 0.2 * depth);
  body *= 0.7 + 0.45 * smoothstep(0.6, 1.4, flow);

  vec3 below = normalize(vec3(-0.25, -0.9, 0.7));
  float diffuse = max(dot(normal, below), 0.0);
  float rim = pow(1.0 - max(normal.z, 0.0), 2.0);
  float specular = pow(max(dot(normal, normalize(vec3(-0.4, 0.6, 1.0))), 0.0), 28.0);
  float beadEdge = exp(-abs(field - 2.4) * 4.0);

  vec3 liquid = body * (0.3 + 0.9 * diffuse);
  liquid += light * rim * 0.5;
  liquid += light * u_audio * 0.25;
  liquid = mix(liquid, navy * 0.5, beadEdge * 0.55);
  liquid += vec3(0.85, 0.97, 1.0) * specular * 0.9;
  liquid += mix(light, vec3(0.65, 0.95, 1.0), 0.7) * patchEdge * 0.65;

  float vignette = 1.0 - 0.38 * smoothstep(0.3, 0.9, length(uv));
  vec3 color = mix(background, liquid * vignette, liquidCoverage * u_opacity.x);
  color = mix(color, rimColor * 1.45, clamp(outerRim + innerRim * 0.6, 0.0, 1.0));
  color *= 1.0 - smoothstep(-vesselPixel, vesselPixel * 8.0, vesselDistance);
  color += rimColor * outerRim;
  color = pow(clamp(color, 0.0, 1.0), vec3(0.82));
  gl_FragColor = vec4(color, 1.0);
}
`;

type Bubble = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  seed: number;
};

type AudioState = {
  context: AudioContext;
  stream: MediaStream;
  analyser: AnalyserNode;
  samples: Uint8Array<ArrayBuffer>;
};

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

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function createBubbles(): Bubble[] {
  let randomState = 1987;
  const random = () => {
    randomState = (randomState * 16807) % 2147483647;
    return (randomState - 1) / 2147483646;
  };

  return Array.from({ length: BUBBLE_COUNT }, (_, index) => {
    const angle = index * 2.39996;
    const distance = 0.05 + Math.sqrt(index / BUBBLE_COUNT) * 0.36;
    return {
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance * 0.8,
      vx: (random() - 0.5) * 0.05,
      vy: (random() - 0.5) * 0.05,
      radius: random() > 0.8 ? 0.07 + random() * 0.05 : 0.025 + random() * 0.03,
      seed: random(),
    };
  });
}

export default function LiquidLightShowPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<AudioState | null>(null);
  const bounceRef = useRef(1.25);
  const paletteRef = useRef({ shift: 0, intensity: 1.15, bubbles: 0.94, glow: 1 });
  const [lightColor, setLightColor] = useState("#00bfff");
  const [bounciness, setBounciness] = useState(1.25);
  const [paletteShift, setPaletteShift] = useState(0);
  const [colorIntensity, setColorIntensity] = useState(1.15);
  const [bubbleOpacity, setBubbleOpacity] = useState(0.94);
  const [glowOpacity, setGlowOpacity] = useState(1);
  const [audioStatus, setAudioStatus] = useState<"off" | "starting" | "on" | "blocked">("off");

  const stopAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.stream.getTracks().forEach((track) => track.stop());
      void audio.context.close();
      audioRef.current = null;
    }
    setAudioStatus("off");
  }, []);

  const toggleAudio = useCallback(async () => {
    if (audioRef.current) {
      stopAudio();
      return;
    }

    setAudioStatus("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      context.createMediaStreamSource(stream).connect(analyser);
      audioRef.current = {
        context,
        stream,
        analyser,
        samples: new Uint8Array(analyser.frequencyBinCount),
      };
      setAudioStatus("on");
    } catch {
      setAudioStatus("blocked");
    }
  }, [stopAudio]);

  useEffect(() => stopAudio, [stopAudio]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl", { antialias: false });
    if (!canvas || !gl) return;

    const program = createProgram(gl);
    if (!program) return;
    gl.useProgram(program);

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
    const bubblesLoc = gl.getUniformLocation(program, "u_bubbles");
    const motionLoc = gl.getUniformLocation(program, "u_motion");
    const lightLoc = gl.getUniformLocation(program, "u_light");
    const paletteLoc = gl.getUniformLocation(program, "u_palette");
    const opacityLoc = gl.getUniformLocation(program, "u_opacity");
    const timeLoc = gl.getUniformLocation(program, "u_time");
    const audioLoc = gl.getUniformLocation(program, "u_audio");
    const rotationLoc = gl.getUniformLocation(program, "u_rotation");
    const bubbleData = new Float32Array(BUBBLE_COUNT * 4);
    const motionData = new Float32Array(BUBBLE_COUNT * 4);
    const bubbles = createBubbles();
    let dragged = -1;
    let pointerX = 0;
    let pointerY = 0;
    let previousPointerX = 0;
    let previousPointerY = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const pointerToUv = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left - rect.width * 0.5) / rect.height,
        y: (rect.height * 0.5 - (event.clientY - rect.top)) / rect.height,
      };
    };

    const onPointerDown = (event: PointerEvent) => {
      const point = pointerToUv(event);
      let bestDistance = Number.POSITIVE_INFINITY;
      bubbles.forEach((bubble, index) => {
        const distance = Math.hypot(point.x - bubble.x, point.y - bubble.y) / bubble.radius;
        if (distance < bestDistance && distance < 1.8) {
          bestDistance = distance;
          dragged = index;
        }
      });
      if (dragged >= 0) {
        pointerX = previousPointerX = point.x;
        pointerY = previousPointerY = point.y;
        canvas.setPointerCapture(event.pointerId);
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (dragged < 0) return;
      const point = pointerToUv(event);
      pointerX = point.x;
      pointerY = point.y;
    };
    const onPointerUp = () => {
      dragged = -1;
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);

    let angularVelocity = 0;
    let plateAngle = 0;
    const onWheel = (event: WheelEvent) => {
      const wheelDelta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      angularVelocity = Math.max(
        -MAX_SPIN,
        Math.min(MAX_SPIN, angularVelocity - wheelDelta * WHEEL_SPIN_SCALE),
      );
    };
    window.addEventListener("wheel", onWheel, { passive: true });

    let audioLevel = 0;
    let previousLevel = 0;
    let lastKick = 0;
    const start = performance.now();
    let previous = start;
    let lastFrame = -Infinity;
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - lastFrame < FRAME_MS - 1) return;
      lastFrame = now;
      const dt = Math.min((now - previous) / 1000, MAX_DT);
      previous = now;
      angularVelocity *= Math.exp(-SPIN_DRAG * dt);
      plateAngle = (plateAngle + angularVelocity * dt) % TAU;

      const audio = audioRef.current;
      let measured = 0;
      if (audio) {
        audio.analyser.getByteFrequencyData(audio.samples);
        const bassBins = Math.max(1, Math.floor(audio.samples.length * 0.22));
        for (let index = 0; index < bassBins; index++) measured += audio.samples[index];
        measured /= bassBins * 255;
      }
      audioLevel += (measured - audioLevel) * (1 - Math.exp(-12 * dt));
      const onset = Math.max(0, audioLevel - previousLevel * 1.08);
      previousLevel += (audioLevel - previousLevel) * (1 - Math.exp(-4 * dt));

      if (onset > 0.018 && now - lastKick > 90) {
        const kick = Math.min(0.75, onset * 9) * bounceRef.current;
        bubbles.forEach((bubble) => {
          const angle = bubble.seed * TAU + now * 0.00017;
          bubble.vx += Math.cos(angle) * kick;
          bubble.vy += Math.sin(angle) * kick;
        });
        lastKick = now;
      }

      const aspect = canvas.width / canvas.height;
      const vesselRadius = 0.46 * Math.min(1, aspect);
      const spinStep = angularVelocity * dt;
      const spinCosine = Math.cos(spinStep);
      const spinSine = Math.sin(spinStep);
      bubbles.forEach((bubble, index) => {
        if (index === dragged) {
          bubble.vx = (pointerX - previousPointerX) / Math.max(dt, 0.001);
          bubble.vy = (pointerY - previousPointerY) / Math.max(dt, 0.001);
          bubble.x += (pointerX - bubble.x) * (1 - Math.exp(-24 * dt));
          bubble.y += (pointerY - bubble.y) * (1 - Math.exp(-24 * dt));
        } else {
          const rotatedX = bubble.x * spinCosine - bubble.y * spinSine;
          const rotatedY = bubble.x * spinSine + bubble.y * spinCosine;
          const rotatedVelocityX = bubble.vx * spinCosine - bubble.vy * spinSine;
          const rotatedVelocityY = bubble.vx * spinSine + bubble.vy * spinCosine;
          bubble.x = rotatedX;
          bubble.y = rotatedY;
          bubble.vx = rotatedVelocityX - bubble.y * angularVelocity * 0.35;
          bubble.vy = rotatedVelocityY + bubble.x * angularVelocity * 0.35;

          const drift = now * 0.00018 + bubble.seed * TAU;
          bubble.vx += Math.cos(drift * 0.73) * 0.008 * dt;
          bubble.vy += (Math.sin(drift) * 0.01 + 0.006) * dt;
          const drag = Math.exp(-(0.18 + audioLevel * 0.4) * dt);
          bubble.vx *= drag;
          bubble.vy *= drag;
          bubble.x += bubble.vx * dt;
          bubble.y += bubble.vy * dt;
        }

        const distance = Math.hypot(bubble.x, bubble.y);
        const limit = Math.max(0.02, vesselRadius - bubble.radius);
        if (distance > limit) {
          const normalX = bubble.x / Math.max(distance, 0.0001);
          const normalY = bubble.y / Math.max(distance, 0.0001);
          bubble.x = normalX * limit;
          bubble.y = normalY * limit;
          const outwardSpeed = bubble.vx * normalX + bubble.vy * normalY;
          if (outwardSpeed > 0) {
            const restitution = Math.min(1.25, 0.62 + audioLevel * bounceRef.current);
            bubble.vx -= normalX * outwardSpeed * (1 + restitution);
            bubble.vy -= normalY * outwardSpeed * (1 + restitution);
          }
        }
      });
      previousPointerX = pointerX;
      previousPointerY = pointerY;

      bubbles.forEach((bubble, index) => {
        bubbleData[index * 4] = bubble.x;
        bubbleData[index * 4 + 1] = bubble.y;
        bubbleData[index * 4 + 2] = bubble.radius;
        bubbleData[index * 4 + 3] = bubble.seed;
        motionData[index * 4] = bubble.vx;
        motionData[index * 4 + 1] = bubble.vy;
        motionData[index * 4 + 2] = Math.abs(angularVelocity);
        motionData[index * 4 + 3] = 0;
      });

      const cssColor = getComputedStyle(canvas).getPropertyValue("--liquid-light-color").trim() || "#00bfff";
      const [red, green, blue] = hexToRgb(cssColor);
      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform4fv(bubblesLoc, bubbleData);
      gl.uniform4fv(motionLoc, motionData);
      gl.uniform3f(lightLoc, red, green, blue);
      gl.uniform2f(paletteLoc, paletteRef.current.shift, paletteRef.current.intensity);
      gl.uniform2f(opacityLoc, paletteRef.current.bubbles, paletteRef.current.glow);
      gl.uniform1f(timeLoc, (now - start) / 1000);
      gl.uniform1f(audioLoc, Math.min(1, audioLevel * 2.2));
      gl.uniform1f(rotationLoc, plateAngle);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("wheel", onWheel);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, []);

  return (
    <main className="fixed inset-0 overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        className="block h-full w-full touch-none cursor-grab active:cursor-grabbing"
        style={{ "--liquid-light-color": lightColor } as React.CSSProperties}
        aria-label="Interactive liquid light bubbles"
      />

      <section className="fixed bottom-3 left-3 right-3 z-20 flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 border border-white/20 bg-black/55 px-3 py-2 text-xs text-white backdrop-blur-md sm:left-auto sm:bottom-4 sm:right-4">
        <label className="flex items-center gap-2" title="Underlight color">
          <span className="sr-only">Underlight color</span>
          <input
            type="color"
            value={lightColor}
            onChange={(event) => setLightColor(event.target.value)}
            className="h-7 w-7 cursor-pointer border-0 bg-transparent p-0"
          />
        </label>
        <label className="flex items-center gap-2">
          <span>Bounce</span>
          <input
            type="range"
            min="0"
            max="2.5"
            step="0.05"
            value={bounciness}
            onChange={(event) => {
              const value = Number(event.target.value);
              bounceRef.current = value;
              setBounciness(value);
            }}
            className="w-24 accent-white"
          />
        </label>
        <label className="flex items-center gap-2">
          <span>Hue</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={paletteShift}
            onChange={(event) => {
              const value = Number(event.target.value);
              paletteRef.current.shift = value;
              setPaletteShift(value);
            }}
            className="w-20 accent-white"
          />
        </label>
        <label className="flex items-center gap-2">
          <span>Color</span>
          <input
            type="range"
            min="0"
            max="2"
            step="0.05"
            value={colorIntensity}
            onChange={(event) => {
              const value = Number(event.target.value);
              paletteRef.current.intensity = value;
              setColorIntensity(value);
            }}
            className="w-20 accent-white"
          />
        </label>
        <label className="flex items-center gap-2">
          <span>Bubble</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.02"
            value={bubbleOpacity}
            onChange={(event) => {
              const value = Number(event.target.value);
              paletteRef.current.bubbles = value;
              setBubbleOpacity(value);
            }}
            className="w-20 accent-white"
          />
        </label>
        <label className="flex items-center gap-2">
          <span>Glow</span>
          <input
            type="range"
            min="0"
            max="1.5"
            step="0.05"
            value={glowOpacity}
            onChange={(event) => {
              const value = Number(event.target.value);
              paletteRef.current.glow = value;
              setGlowOpacity(value);
            }}
            className="w-20 accent-white"
          />
        </label>
        <button
          type="button"
          onClick={() => void toggleAudio()}
          aria-pressed={audioStatus === "on"}
          title={audioStatus === "blocked" ? "Microphone access was blocked" : "Toggle microphone response"}
          className={`h-8 min-w-16 cursor-pointer border px-2 uppercase tracking-[0.14em] transition-colors ${
            audioStatus === "on"
              ? "border-cyan-300 bg-cyan-300 text-black"
              : "border-white/35 bg-black/30 text-white hover:bg-white/15"
          }`}
        >
          {audioStatus === "starting" ? "..." : audioStatus === "on" ? "Mic on" : "Mic"}
        </button>
      </section>
    </main>
  );
}