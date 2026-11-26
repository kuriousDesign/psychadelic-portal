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

// Julia set: the mouse sets the constant c. Replace with the real fractal equation.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 u_resolution;
uniform vec2 u_mouse;
uniform float u_time;
uniform float u_shift;
const int MAX_ITER = 200;
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y * 2.5;
  vec2 c = (u_mouse - 0.5) * 2.0;
  vec2 z = uv;
  float iter = float(MAX_ITER);
  for (int n = 0; n < MAX_ITER; n++) {
    if (dot(z, z) > 4.0) {
      iter = float(n);
      break;
    }
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
  }
  if (iter >= float(MAX_ITER)) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float logZn = log(dot(z, z)) * 0.5;
  float smoothIter = iter + 1.0 - log(logZn / log(2.0)) / log(2.0);
  float t = smoothIter / float(MAX_ITER);
  vec3 col = 0.5 + 0.5 * cos(6.2831853 * (vec3(0.0, 0.33, 0.67) + t * 3.0 + u_shift + u_time * 0.0002));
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

export default function TremeloPage() {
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
    const timeLoc = gl.getUniformLocation(program, "u_time");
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

    const start = performance.now();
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
      gl.uniform1f(timeLoc, now - start);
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
    <canvas
      ref={canvasRef}
      className="fixed inset-0 block h-full w-full"
      aria-label="Generative fractal graphic"
    />
  );
}
