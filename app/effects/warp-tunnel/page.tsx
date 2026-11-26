"use client";

import { useEffect, useRef } from "react";
import { useMouse } from "@/hooks/useMouse";

const TARGET_FPS = 60;
const FRAME_MS = 1000 / TARGET_FPS;
const MAX_DT = 1 / 30;

// How fast the bend eases toward the mouse, and how far it can push the tunnel.
const BEND_EASE = 3;
const BEND_RANGE = 2;
// Flash energy from vertical wheel input. Each event's distance and speed are
// normalised against these references, so small or slow scrolls barely flash.
const FLASH_SCALE = 0.5;
const FLASH_DISTANCE = 600;
const FLASH_SPEED = 4;
const FLASH_DECAY = 7;
// Click pulse: how fast the magenta side lights fade back after a click.
const PULSE_DECAY = 5;
// Horizontal wheel (deltaX) nudges the target speed up or down, and the speed
// holds there until the next horizontal scroll. SPEED_EASE sets how quickly the
// current speed glides toward the target.
const NOMINAL_SPEED = 1;
const SPEED_MAX = 6;
const SPEED_SCALE = 0.01;
const SPEED_EASE = 4;

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// Radial warp: bright streaks rush out from a white-hot centre. Each ray is a
// thin angular band, broken into segments by depth (1/radius plus travel), so
// the streaks stretch and speed up as they approach the viewer. The centreline
// is offset by u_bend. u_flash adds a white burst.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform vec2 u_bend;
uniform float u_flash;
uniform float u_pulse;
uniform float u_travel;
const float TAU = 6.2831853;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;

  // Centreline offset is smooth in screen space: full at the centre and
  // fading to zero toward the edges, so the bend has no seam.
  vec2 c = u_bend * 0.35 * exp(-dot(uv, uv) * 1.2);
  vec2 q = uv - c;
  float r = max(length(q), 0.001);
  float a = atan(q.y, q.x);
  float depth = 1.0 / r + u_travel;

  vec3 col = vec3(0.0);
  // Two layers of rays: a dense far layer and a sparser near layer.
  for (int L = 0; L < 2; L++) {
    float layer = float(L);
    float count = mix(120.0, 60.0, layer);
    float ai = a / TAU * count;
    float id = floor(ai);
    float h = hash(vec2(id, layer * 7.3));
    // Distance from the ray's centre line, in sector units (0 on the ray).
    float across = abs(fract(ai) - 0.5);
    float isMagenta = step(0.85, h);
    // Magenta rays swell in width while the click pulse is active.
    float width = mix(0.07, 0.07 * (1.0 + 1.2 * clamp(u_pulse, 0.0, 1.0)), isMagenta);
    float ray = 1.0 - smoothstep(0.0, width, across);
    // Break each ray into segments that race outward.
    float seg = smoothstep(0.45, 1.0, fract(depth * (0.5 + 0.35 * layer) + h * 3.0));
    float streak = ray * seg;
    vec3 tint = h > 0.85 ? vec3(1.0, 0.25, 0.9) * (1.0 + 0.8 * clamp(u_pulse, 0.0, 1.0)) : vec3(0.1, 0.8, 1.0);
    col += tint * streak * (0.5 + 0.5 * layer);
  }

  // White-hot core that fades out along the rays.
  float glow = exp(-r * 4.0);
  col += vec3(0.7, 0.95, 1.0) * glow * 1.1;
  col = mix(col, vec3(1.0), smoothstep(0.15, 0.0, r) * 0.9);

  // Flash: a white burst over the whole frame.
  float flash = clamp(u_flash, 0.0, 1.0);
  col += flash * vec3(0.6, 0.9, 1.0) * (0.4 + 0.6 * glow);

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

export default function WarpTunnelPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mouse = useMouse();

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
    const bendLoc = gl.getUniformLocation(program, "u_bend");
    const flashLoc = gl.getUniformLocation(program, "u_flash");
    const pulseLoc = gl.getUniformLocation(program, "u_pulse");
    const travelLoc = gl.getUniformLocation(program, "u_travel");

    const resize = () => {
      // Capped at 1x: the noise shader is fill-rate heavy on high-DPI screens.
      const dpr = Math.min(window.devicePixelRatio || 1, 1);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    // Eased bend, and flash energy that fast wheel scrolling pumps up.
    const bend = { x: 0, y: 0 };
    let flash = 0;
    let pendingFlash = 0;
    // Side-light pulse: each click lifts the magenta rays, which then decay.
    let pulse = 0;
    let pendingPulse = 0;
    // Distance travelled down the tunnel. Horizontal scroll sets a target speed
    // that holds until the next scroll; the current speed eases toward it.
    let targetSpeed = NOMINAL_SPEED;
    let speed = NOMINAL_SPEED;
    let travel = 0;

    let lastWheel = -Infinity;
    const onWheel = (event: WheelEvent) => {
      const now = performance.now();
      // Speed in px per ms, with the gap floored so bursts in one frame don't spike.
      const gap = Math.max(now - lastWheel, 8);
      lastWheel = now;
      const distance = Math.min(1, Math.abs(event.deltaY) / FLASH_DISTANCE);
      const speed = Math.min(1, Math.abs(event.deltaY) / gap / FLASH_SPEED);
      pendingFlash += FLASH_SCALE * distance * speed;
      if (event.deltaX !== 0) {
        targetSpeed = Math.max(-SPEED_MAX, Math.min(SPEED_MAX, targetSpeed + event.deltaX * SPEED_SCALE));
      }
    };
    window.addEventListener("wheel", onWheel, { passive: true });
    const onPointerDown = () => {
      pendingPulse = 1;
    };
    window.addEventListener("pointerdown", onPointerDown, { passive: true });

    let last = -Infinity;
    let prev = performance.now();
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      // Skip frames on higher-refresh displays so drawing runs at ~60Hz.
      if (now - last < FRAME_MS - 1) return;
      last = now;

      const dt = Math.min((now - prev) / 1000, MAX_DT);
      prev = now;

      const m = mouse.current;
      // Mouse is centred on the screen; leaving the page relaxes the bend to straight.
      const targetX = m.inside ? (m.nx - 0.5) * BEND_RANGE : 0;
      const targetY = m.inside ? (0.5 - m.ny) * BEND_RANGE : 0;
      const ease = 1 - Math.exp(-BEND_EASE * dt);
      bend.x += (targetX - bend.x) * ease;
      bend.y += (targetY - bend.y) * ease;

      // Pending flash is consumed each drawn frame, then decays.
      flash = Math.min(1, flash + pendingFlash);
      pendingFlash = 0;
      flash *= Math.exp(-FLASH_DECAY * dt);

      pulse = Math.min(1, pulse + pendingPulse);
      pendingPulse = 0;
      pulse *= Math.exp(-PULSE_DECAY * dt);

      speed += (targetSpeed - speed) * (1 - Math.exp(-SPEED_EASE * dt));
      travel += dt * speed;

      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform2f(bendLoc, bend.x, bend.y);
      gl.uniform1f(flashLoc, flash);
      gl.uniform1f(pulseLoc, pulse);
      gl.uniform1f(travelLoc, travel);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointerdown", onPointerDown);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, [mouse]);

  return (
    <div className="fixed inset-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        aria-label="Warp tunnel"
      />
    </div>
  );
}
