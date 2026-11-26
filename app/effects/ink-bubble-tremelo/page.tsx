"use client";

import { useEffect, useRef } from "react";
import { useMouse } from "@/hooks/useMouse";

const TARGET_FPS = 60;
const FRAME_MS = 1000 / TARGET_FPS;
const MAX_DT = 1 / 30;

// Three bubble layers. Back layers are smaller and lag the mouse more
// (parallax). Each is pulled toward the front layer, so they merge on contact.
const LAYERS = [
  { parallax: 0.45, scale: 0.6, stiffness: 18, damping: 3.5, kick: 0.6 },
  { parallax: 0.7, scale: 0.8, stiffness: 26, damping: 4.5, kick: 0.8 },
  { parallax: 1, scale: 1, stiffness: 36, damping: 5, kick: 1 },
];
const LAYER_ATTRACTION = 6;
const WOBBLE_STIFFNESS = 60;
const WOBBLE_DAMPING = 4.5;
const WOBBLE_LIMIT = 1.5;
// Vertical scroll is a short, gentle wobble that settles quickly.
const SCROLL_KICK_LIMIT = 1.5;
const SCROLL_KICK_SCALE = 0.008;
// Horizontal scroll holds a slower, bounded stretch on the blobs.
const STRETCH_SCALE = 0.005;
const STRETCH_LIMIT = 0.45;
const STRETCH_EASE = 2.5;
// Click droplet burst decay rate.
const BURST_DECAY = 3;

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// A wobbling liquid blob. Domain-warped noise makes the marbled ink, the
// core is pale pink-white, the rim is dark crimson, and hot pink blooms and
// droplets sit inside. The blob is squashed along its velocity while it
// moves (area preserved), and its membrane ripples with u_wobble.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform vec2 u_center[3];
uniform vec2 u_dir[3];
uniform float u_stretch[3];
uniform float u_wobble[3];
uniform float u_scale[3];
uniform float u_contact;
uniform float u_burst;
uniform float u_time;
const float TAU = 6.2831853;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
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
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.02 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// Vibrating eggs in a grid. Each is a glossy, egg-shaped blob in red or teal
// that trembles quickly and drifts slowly. Returns rgb with coverage in a.
vec4 droplets(vec2 p, float seed) {
  vec2 g = p * 10.0;
  vec2 cell = floor(g);
  vec4 acc = vec4(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 c = cell + vec2(float(i), float(j));
      if (hash(c + seed) > 0.25) continue;
      float ph = hash(c + seed + 3.7) * TAU;
      // Jelly jiggle: slow squash-and-stretch plus a softer trembling size change.
      float tremble = sin(u_time * 9.0 + ph) + 0.4 * sin(u_time * 17.0 + ph * 2.0);
      float rad = mix(0.1, 0.22, hash(c + seed + 5.1)) * (1.0 + 0.8 * u_burst) * (1.0 + 0.1 * tremble);
      vec2 center = c + 0.15 + 0.7 * vec2(hash(c + seed), hash(c + seed + 17.3));
      center += 0.12 * vec2(sin(u_time * 0.6 + ph), cos(u_time * 0.45 + ph));
      center.x += 0.01 * sin(u_time * 11.0 + ph);
      vec2 q = (g - center) / rad;
      // Egg shape: taller than wide, narrower toward the top. Squash and stretch over time.
      float jig = 0.12 * sin(u_time * 9.0 + ph);
      q.x *= (1.0 + 0.18 * q.y) * (1.0 + jig);
      q.y *= 0.85 * (1.0 - jig);
      float rr = dot(q, q);
      if (rr > 1.0) continue;
      float cov = smoothstep(1.0, 0.9, rr);
      if (cov <= acc.a) continue;
      vec3 n = normalize(vec3(q, sqrt(1.0 - rr)));
      vec3 L = normalize(vec3(-0.5, 0.6, 0.7));
      float diff = max(dot(n, L), 0.0);
      float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 16.0);
      float rimLight = pow(1.0 - n.z, 2.0);
      vec3 tone = mix(vec3(1.0, 0.0, 0.25), vec3(0.0, 0.85, 1.0), hash(c + seed + 9.9));
      vec3 shade = tone * (0.3 + 0.7 * diff) + vec3(1.0, 0.95, 0.9) * spec * 0.25 + tone * rimLight * 0.3;
      acc = vec4(shade, cov);
    }
  }
  return acc;
}

// One bubble layer. Returns (signed distance in uv units, ink colour).
// The distance is negative inside the membrane. Colour is skipped far away.
vec4 bubble(vec2 uv, vec2 c, vec2 dir, float stretch, float wob, float scale, float seed, float haze) {
  vec2 d0 = uv - c;
  float swirl = 1.4 * exp(-dot(d0, d0) * 5.0);
  float ang = swirl * (0.8 + 0.2 * sin(u_time * 0.7 + seed));
  d0 = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * d0;

  // Squash along the direction of motion, preserving area.
  float along = dot(d0, dir);
  vec2 perp = d0 - along * dir;
  float s = 1.0 + stretch;
  vec2 local = (dir * (along / s) + perp * sqrt(s)) / scale;

  float r = length(local);
  float a = atan(local.y, local.x);
  float t = u_time + seed * 13.0;
  float R = 0.42
    + 0.035 * sin(3.0 * a + t * 0.3)
    + 0.025 * sin(5.0 * a - t * 0.45)
    + 0.015 * sin(7.0 * a + t * 0.2)
    + 0.05 * wob * sin(4.0 * a - t * 5.0)
    + 0.025 * wob * sin(7.0 * a + t * 6.0);
  float dist = (r - R) * scale;
  if (dist > 0.15) return vec4(dist, vec3(0.0));

  float inside = 1.0 - smoothstep(-0.01, 0.01, dist);
  float rim = smoothstep(R - 0.24, R - 0.02, r);
  float core = smoothstep(0.55, 0.0, r);

  // Marbled ink: two rounds of domain warping. Each layer gets its own pattern.
  vec2 p = local * 2.2 + seed * vec2(3.1, 1.7);
  vec2 q = vec2(fbm(p + vec2(0.0, t * 0.05)), fbm(p + vec2(5.2, 1.3) - t * 0.04));
  vec2 w = p + 1.8 * q;
  float marble = fbm(w + 1.5 * vec2(fbm(w + 2.0), fbm(w + 8.0)));

  vec3 cyan = vec3(0.05, 0.65, 1.0);
  vec3 blue = vec3(0.55, 0.0, 0.06);
  vec3 white = vec3(1.0, 0.95, 0.97);
  vec3 navy = vec3(0.05, 0.0, 0.02);
  vec3 orange = vec3(0.95, 0.08, 0.2);
  vec3 yellow = vec3(1.0, 0.85, 0.9);

  vec3 ink = mix(blue, cyan, smoothstep(0.3, 0.7, marble));
  // White contour lines through the marbling, like the lacy outlines in the reference.
  float contour = smoothstep(0.44, 0.5, abs(fract(marble * 4.0) - 0.5));
  ink = mix(ink, white, contour * 0.8 * (1.0 - rim * 0.5));
  ink = mix(ink, white, core * 0.85);
  ink = mix(ink, navy, rim * 0.85);
  ink = mix(ink, vec3(0.9, 0.1, 0.2), haze);
  float bloom = smoothstep(0.62, 0.8, marble) * (1.0 - rim * 0.6);
  ink = mix(ink, mix(orange, yellow, core), bloom * 0.7);

  vec4 drop = droplets(local + vec2(0.0, t * 0.03), seed * 7.0);
  ink = mix(ink, drop.rgb, drop.a * 0.5 * inside * (1.0 - rim * 0.5));

  return vec4(dist, ink);
}

// Dark base with domain-warped magenta and red fluid, pink highlights at the
// rim, and teal streaks near the bottom. Matches the reference fluid.
vec3 background(vec2 uv) {
  float t = u_time * 0.5;
  vec2 p = uv * 2.2;
  vec2 q = vec2(fbm(p + vec2(0.0, t * 0.3)), fbm(p + vec2(5.2, 1.3) - t * 0.25));
  vec2 w = p + 1.6 * q;
  float m = fbm(w + 1.2 * vec2(fbm(w + 2.0 + t * 0.2), fbm(w + 8.0)));

  vec3 deep = vec3(0.05, 0.0, 0.04);
  vec3 red = vec3(0.85, 0.05, 0.12);
  vec3 magenta = vec3(0.95, 0.08, 0.5);
  vec3 pink = vec3(1.0, 0.55, 0.8);
  vec3 teal = vec3(0.05, 0.6, 1.0);

  vec3 col = mix(deep, red, smoothstep(0.3, 0.6, m));
  col = mix(col, magenta, smoothstep(0.5, 0.75, m));
  col = mix(col, pink, smoothstep(0.75, 0.92, m) * 0.7);

  float low = smoothstep(0.35, 0.2, m) * smoothstep(0.1, -0.6, uv.y);
  col = mix(col, teal, low * 0.6);

  // Bright rim sheen toward the edges of the view.
  float rimZone = smoothstep(0.5, 1.0, length(uv));
  col += pink * rimZone * smoothstep(0.45, 0.7, m) * 0.6;

  // Clicks flash the background: a brief brightening with a hot pink tint.
  col = mix(col, vec3(1.0, 0.2, 0.55), u_burst * 0.35) * (1.0 + 0.8 * u_burst);

  return col * 0.7 * (1.0 - 0.5 * dot(uv, uv));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;

  // Back layer is hazier, front layer is crisp.
  vec4 b0 = bubble(uv, u_center[0], u_dir[0], u_stretch[0], u_wobble[0], u_scale[0], 0.0, 0.3);
  vec4 b1 = bubble(uv, u_center[1], u_dir[1], u_stretch[1], u_wobble[1], u_scale[1], 1.0, 0.12);
  vec4 b2 = bubble(uv, u_center[2], u_dir[2], u_stretch[2], u_wobble[2], u_scale[2], 2.0, 0.0);

  // Membranes merge where they meet. Ink is weighted toward the nearest layer.
  float K = 0.12;
  float D = smin(smin(b0.x, b1.x, K), b2.x, K);
  float w0 = exp(-30.0 * clamp(b0.x, -0.2, 0.15));
  float w1 = exp(-30.0 * clamp(b1.x, -0.2, 0.15));
  float w2 = exp(-30.0 * clamp(b2.x, -0.2, 0.15));
  vec3 ink = (w0 * b0.yzw + w1 * b1.yzw + w2 * b2.yzw) / (w0 + w1 + w2);

  float inside = 1.0 - smoothstep(-0.01, 0.01, D);
  // Hot white-orange glow around the bubbles, fading to orange.
  vec3 outer = background(uv);
  vec3 col = mix(outer, ink, inside);

  // Thin dark line just outside the membrane.
  float edge = exp(-abs(D) * 60.0);
  col = mix(col, vec3(0.3, 0.0, 0.08), edge * 0.5);

  // Wall contact: the blob itself lights up with a cycling colour while it
  // presses against the screen edges.
  float beat = 0.5 + 0.5 * sin(u_time * 9.0);
  vec3 pulseCol = 0.5 + 0.5 * cos(6.2831853 * (u_time * 0.35 + vec3(0.0, 0.33, 0.67)));
  float pulse = u_contact * beat;
  col = mix(col, pulseCol, inside * pulse * 0.6);
  col += pulseCol * inside * pulse * 0.35;

  // Gamma lift keeps the darks deep so the saturated colours read stronger.
  col = pow(clamp(col, 0.0, 1.0), vec3(1.3));
  gl_FragColor = vec4(col, 1.0);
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

export default function InkBubblesPage() {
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
    const centerLoc = gl.getUniformLocation(program, "u_center");
    const dirLoc = gl.getUniformLocation(program, "u_dir");
    const stretchLoc = gl.getUniformLocation(program, "u_stretch");
    const wobbleLoc = gl.getUniformLocation(program, "u_wobble");
    const scaleLoc = gl.getUniformLocation(program, "u_scale");
    const contactLoc = gl.getUniformLocation(program, "u_contact");
    const burstLoc = gl.getUniformLocation(program, "u_burst");
    // Smoothed 0..1 value: how hard the bubbles press against the screen edges.
    let contact = 0;
    const timeLoc = gl.getUniformLocation(program, "u_time");

    const resize = () => {
      // Capped at 1x: the noise shader is fill-rate heavy on high-DPI screens.
      const dpr = Math.min(window.devicePixelRatio || 1, 1);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    // Per-layer spring state, in uv units (y up, height = 1).
    const layers = LAYERS.map(() => ({
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      wobble: 0,
      wobbleVel: 0,
    }));
    const centers = new Float32Array(LAYERS.length * 2);
    const dirs = new Float32Array(LAYERS.length * 2);
    const stretches = new Float32Array(LAYERS.length);
    let stretchHold = 0;
    let stretchShown = 0;
    const wobbles = new Float32Array(LAYERS.length);
    const scales = new Float32Array(LAYERS.map((l) => l.scale));
    const front = layers[LAYERS.length - 1];

    const onWheel = (event: WheelEvent) => {
      const kick = Math.max(
        -SCROLL_KICK_LIMIT,
        Math.min(SCROLL_KICK_LIMIT, event.deltaY * SCROLL_KICK_SCALE),
      );
      layers.forEach((s, i) => {
        s.wobbleVel += kick * LAYERS[i].kick;
      });
      // Horizontal scroll sets a held stretch that lasts until the next scroll.
      if (event.deltaX !== 0) {
        stretchHold = Math.max(
          -STRETCH_LIMIT,
          Math.min(STRETCH_LIMIT, stretchHold + event.deltaX * STRETCH_SCALE),
        );
      }
    };
    window.addEventListener("wheel", onWheel, { passive: true });

    // Each click starts a droplet burst that decays back to the normal field.
    let burst = 0;
    let pendingBurst = 0;
    const onPointerDown = () => {
      pendingBurst = 1;
    };
    window.addEventListener("pointerdown", onPointerDown, { passive: true });

    const start = performance.now();
    let last = -Infinity;
    let prev = start;
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      // Skip frames on higher-refresh displays so drawing runs at ~60Hz.
      if (now - last < FRAME_MS - 1) return;
      last = now;

      const dt = Math.min((now - prev) / 1000, MAX_DT);
      prev = now;

      const aspect = canvas.width / canvas.height;
      const m = mouse.current;
      // Mouse Y is flipped so the blob's up matches the screen's up.
      const mouseX = (m.nx - 0.5) * aspect;
      const mouseY = 0.5 - m.ny;

      layers.forEach((s, i) => {
        const cfg = LAYERS[i];
        const targetX = mouseX * cfg.parallax;
        const targetY = mouseY * cfg.parallax;
        // Back layers are drawn toward the front layer, so they merge with it.
        const pullX = i < LAYERS.length - 1 ? LAYER_ATTRACTION * (front.x - s.x) : 0;
        const pullY = i < LAYERS.length - 1 ? LAYER_ATTRACTION * (front.y - s.y) : 0;

        s.vx += (cfg.stiffness * (targetX - s.x) + pullX - cfg.damping * s.vx) * dt;
        s.vy += (cfg.stiffness * (targetY - s.y) + pullY - cfg.damping * s.vy) * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;

        s.wobbleVel += (-WOBBLE_STIFFNESS * s.wobble - WOBBLE_DAMPING * s.wobbleVel) * dt;
        s.wobble += s.wobbleVel * dt;
        s.wobble = Math.max(-WOBBLE_LIMIT, Math.min(WOBBLE_LIMIT, s.wobble));

        const speed = Math.hypot(s.vx, s.vy);
        centers[i * 2] = s.x;
        centers[i * 2 + 1] = s.y;
        dirs[i * 2] = speed > 1e-4 ? s.vx / speed : 1;
        dirs[i * 2 + 1] = speed > 1e-4 ? s.vy / speed : 0;
        stretches[i] = Math.max(-0.5, Math.min(0.8, Math.min(speed * 0.12, 0.4) + stretchShown));
        wobbles[i] = s.wobble;
      });

      stretchShown += (stretchHold - stretchShown) * (1 - Math.exp(-STRETCH_EASE * dt));
      burst = Math.min(1, burst + pendingBurst);
      pendingBurst = 0;
      burst *= Math.exp(-BURST_DECAY * dt);

      // Overlap with the screen edges, in uv units. Bubble radius is 0.42 * scale.
      const halfW = (canvas.width / canvas.height) * 0.5;
      let overlap = 0;
      layers.forEach((s, i) => {
        const rad = 0.42 * LAYERS[i].scale;
        overlap = Math.max(
          overlap,
          Math.abs(s.x) + rad - halfW,
          Math.abs(s.y) + rad - 0.5,
        );
      });
      const contactTarget = Math.max(0, Math.min(1, overlap / 0.06));
      contact += (contactTarget - contact) * (1 - Math.exp(-12 * dt));

      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform2fv(centerLoc, centers);
      gl.uniform2fv(dirLoc, dirs);
      gl.uniform1fv(stretchLoc, stretches);
      gl.uniform1fv(wobbleLoc, wobbles);
      gl.uniform1fv(scaleLoc, scales);
      gl.uniform1f(contactLoc, contact);
      gl.uniform1f(burstLoc, burst);
      gl.uniform1f(timeLoc, (now - start) / 1000);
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
        aria-label="Ink bubbles"
      />
    </div>
  );
}
