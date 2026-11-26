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

// Mandelbulb ray-marched with a distance estimator. The mouse X orbits the
// camera around the fractal and the mouse Y twists it. The palette strobes.
// Clicks and vertical scroll add pulse energy, horizontal scroll sets how fast
// the pulse fades, and the wheel also shifts colour. Nothing pulses on its own.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform vec2 u_mouse;
uniform float u_shift;
uniform float u_time;
uniform float u_pulse;
uniform float u_strobe;
uniform float u_burstAge;
uniform float u_burstFade;
const float TAU = 6.2831853;
const int ITER = 8;
const int STEPS = 110;
const float POWER = 8.0;

vec3 palette(float t) {
  return 0.5 + 0.5 * cos(TAU * (vec3(0.0, 0.33, 0.67) + t));
}

float hash1(float n) {
  return fract(sin(n) * 43758.5453);
}

// Twists space around z before iterating. Using a fixed integer power keeps the
// surface free of the seam a fractional power causes, and the twist morphs it.
float mandelbulb(vec3 p, float twist, out float trap) {
  float a = twist * p.z;
  float ca = cos(a);
  float sa = sin(a);
  vec3 c = vec3(ca * p.x - sa * p.y, sa * p.x + ca * p.y, p.z);

  vec3 z = c;
  float dr = 1.0;
  float r = 0.0;
  trap = 1e3;
  for (int i = 0; i < ITER; i++) {
    r = length(z);
    if (r > 2.0) break;
    float theta = acos(clamp(z.z / max(r, 1e-6), -1.0, 1.0)) * POWER;
    float phi = atan(z.y, z.x) * POWER;
    float zr = pow(r, POWER);
    dr = pow(r, POWER - 1.0) * POWER * dr + 1.0;
    z = zr * vec3(sin(theta) * cos(phi), sin(phi) * sin(theta), cos(theta)) + c;
    trap = min(trap, r);
  }
  return 0.5 * log(r) * r / dr;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;

  // Flash: only driven by input (clicks and scroll), never on its own.
  float kick = u_pulse;
  // Growth: the twist swells and recedes, driven by the mouse Y.
  float twist = (u_mouse.y - 0.5) * 3.0 + 0.6 * sin(u_time * 0.35);

  float ang = u_mouse.x * TAU;
  mat3 rot = mat3(cos(ang), 0.0, -sin(ang), 0.0, 1.0, 0.0, sin(ang), 0.0, cos(ang));
  float dist = 2.8 - 0.35 * kick;

  vec3 ro = rot * vec3(0.0, 0.0, dist);
  vec3 rd = rot * normalize(vec3(uv, -1.6));

  float t = 0.0;
  float trap = 0.0;
  bool hit = false;
  for (int i = 0; i < STEPS; i++) {
    float d = mandelbulb(ro + rd * t, twist, trap);
    if (d < 0.0008) {
      hit = true;
      break;
    }
    t += d * 0.9;
    if (t > 5.0) break;
  }

  // Strobe: the palette offset jumps to a new value on each click or scroll.
  float strobe = hash1(u_strobe);
  float phase = strobe + u_shift;

  vec3 bg = vec3(0.02, 0.0, 0.03) + palette(phase + 0.5) * kick * 0.12 * (1.0 - length(uv));
  vec3 col = bg;
  if (hit) {
    vec3 p = ro + rd * t;
    vec2 e = vec2(0.001, -0.001);
    float tmp;
    vec3 n = normalize(
      e.xyy * mandelbulb(p + e.xyy, twist, tmp) +
      e.yyx * mandelbulb(p + e.yyx, twist, tmp) +
      e.yxy * mandelbulb(p + e.yxy, twist, tmp) +
      e.xxx * mandelbulb(p + e.xxx, twist, tmp)
    );

    vec3 base = palette(trap * 0.9 + phase);
    vec3 L = normalize(vec3(0.6, 0.9, 0.5));
    float diff = max(dot(n, L), 0.0);
    vec3 h = normalize(L - rd);
    float spec = pow(max(dot(n, h), 0.0), 48.0);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);

    col = base * (0.12 + 0.88 * diff) + vec3(1.0) * spec * 0.6 + base * rim * 0.6;

    // White wave: sweeps outward from the centre, restarted by each click or vertical scroll.
    float ringR = u_burstAge * 4.5;
    float ring = exp(-abs(length(p) - ringR) * 12.0) * exp(-u_burstAge * u_burstFade);
    col += vec3(1.0) * ring * 0.9;

    col *= 1.0 + kick * 0.6;
    col = mix(col, bg, 1.0 - exp(-t * 0.25));
  }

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

export default function Fractal3DPage() {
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
    const timeLoc = gl.getUniformLocation(program, "u_time");
    const pulseLoc = gl.getUniformLocation(program, "u_pulse");
    const strobeLoc = gl.getUniformLocation(program, "u_strobe");
    const burstAgeLoc = gl.getUniformLocation(program, "u_burstAge");
    const burstFadeLoc = gl.getUniformLocation(program, "u_burstFade");
    const startTime = performance.now();
    // Time of the last click or vertical scroll; the white wave starts from this moment.
    let burstTime = -1e9;

    // Pulse energy comes only from clicks and scroll. Horizontal scroll sets how fast it fades.
    let decayRate = 2.5;
    let decayTarget = 2.5;
    let pulse = 0;
    let pendingPulse = 0;
    let strobeCount = 0;
    let prev = startTime;

    // Ray marching is expensive, so the render is capped at 1x pixel density.
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const onWheel = (event: WheelEvent) => {
      shift.current = (((shift.current + event.deltaY * 0.001) % 1) + 1) % 1;
      // Vertical scroll pushes a pulse; horizontal scroll sets a held fade rate.
      pendingPulse += Math.min(0.6, Math.abs(event.deltaY) * 0.002);
      if (event.deltaY !== 0) burstTime = performance.now();
      strobeCount += 1;
      if (event.deltaX !== 0) {
        decayTarget = Math.max(0.8, Math.min(8, decayTarget + event.deltaX * 0.005));
      }
    };
    window.addEventListener("wheel", onWheel, { passive: true });

    const onPointerDown = () => {
      pendingPulse += 1;
      burstTime = performance.now();
      strobeCount += 1;
    };
    window.addEventListener("pointerdown", onPointerDown, { passive: true });

    let last = -Infinity;
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      // Skip frames on higher-refresh displays so drawing runs at ~60Hz.
      if (now - last < FRAME_MS - 1) return;
      last = now;

      const dt = Math.min((now - prev) / 1000, 0.1);
      prev = now;
      decayRate += (decayTarget - decayRate) * (1 - Math.exp(-3 * dt));
      pulse = Math.min(1.5, pulse + pendingPulse) * Math.exp(-decayRate * dt);
      pendingPulse = 0;

      const m = mouse.current;
      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform2f(mouseLoc, m.nx, 1 - m.ny);
      gl.uniform1f(shiftLoc, shift.current);
      gl.uniform1f(timeLoc, (now - startTime) / 1000);
      gl.uniform1f(pulseLoc, pulse);
      gl.uniform1f(strobeLoc, strobeCount);
      gl.uniform1f(burstAgeLoc, (now - burstTime) / 1000);
      gl.uniform1f(burstFadeLoc, decayRate);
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
        aria-label="3D fractal"
      />
    </div>
  );
}
