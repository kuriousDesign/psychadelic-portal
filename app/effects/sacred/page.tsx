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

// Mandala: N-fold radial symmetry built by mirroring each angular sector, with
// concentric petal rings whose radius wobbles around the circle and radial
// spokes. The mouse rotates (x) and zooms (y); the wheel shifts the palette.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform vec2 u_mouse;
uniform float u_shift;
const float TAU = 6.2831853;
const float N = 12.0;
const float SECTOR = 6.2831853 / 12.0;

void main() {
  float ang = (u_mouse.x - 0.5) * TAU;
  float zoom = 2.0 + u_mouse.y * 3.0;
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y * zoom;
  float r = length(uv);

  // Fold the angle into one sector and mirror it, giving kaleidoscope symmetry.
  float a = mod(atan(uv.y, uv.x) + ang, SECTOR);
  a = abs(a - 0.5 * SECTOR);

  float px = zoom / u_resolution.y;
  vec3 col = vec3(0.02, 0.02, 0.04);

  // Radial spokes along each sector edge.
  float spoke = 1.0 - smoothstep(0.0, 1.5 * px, abs(r * sin(a)));
  col += spoke * (0.5 + 0.5 * cos(TAU * (vec3(0.0, 0.33, 0.67) + u_shift)));

  for (int L = 0; L < 4; L++) {
    float fl = float(L);
    float R = 0.35 + fl * 0.35;
    // The ring's radius wobbles with the sector angle to form petals.
    float wobble = 0.15 * cos(2.0 * N * a + fl);
    float line = 1.0 - smoothstep(0.0, 1.5 * px, abs(r - (R + wobble)));

    float weight = 1.0 - 0.2 * fl;
    float hue = fl * 0.25 + r * 0.15 + u_shift;
    vec3 tint = 0.5 + 0.5 * cos(TAU * (vec3(0.0, 0.33, 0.67) + hue));
    col += tint * line * weight;
  }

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

export default function SacredPage() {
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

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const onWheel = (event: WheelEvent) => {
      // Wrap to one palette cycle so the phase never grows large enough to lose precision.
      shift.current = (((shift.current + event.deltaY * 0.001) % 1) + 1) % 1;
    };
    window.addEventListener("wheel", onWheel, { passive: true });

    let last = -Infinity;
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      // Skip frames on higher-refresh displays so drawing runs at ~60Hz.
      if (now - last < FRAME_MS - 1) return;
      last = now;

      const m = mouse.current;
      // Y is flipped so the mouse's up direction matches the shader's up.
      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform2f(mouseLoc, m.nx, 1 - m.ny);
      gl.uniform1f(shiftLoc, shift.current);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("wheel", onWheel);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, [mouse]);

  return (
    <div className="fixed inset-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        aria-label="Sacred geometry pattern"
      />
    </div>
  );
}
