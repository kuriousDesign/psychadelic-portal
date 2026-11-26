"use client";

import { useEffect, useRef } from "react";
import { useMouse } from "@/hooks/useMouse";

const TARGET_FPS = 60;
const FRAME_MS = 1000 / TARGET_FPS;
const IMAGE_SOURCES = ["/images/dmt-elf.png", "/images/machine-elf.jpg"];

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// Samples the image covering the screen. The mouse rotates its hue (x) and
// sets saturation (y).
const FRAGMENT_SHADER = `
precision highp float;
uniform sampler2D u_image;
uniform vec2 u_resolution;
uniform float u_hue;
uniform float u_saturation;

// Hue rotation as a colour matrix (SVG feColorMatrix hueRotate).
vec3 hueRotate(vec3 c, float a) {
  float ca = cos(a);
  float sa = sin(a);
  mat3 m = mat3(
    0.213 + ca * 0.787 - sa * 0.213, 0.213 - ca * 0.213 + sa * 0.143, 0.213 - ca * 0.213 - sa * 0.787,
    0.715 - ca * 0.715 - sa * 0.715, 0.715 + ca * 0.285 + sa * 0.140, 0.715 - ca * 0.715 + sa * 0.715,
    0.072 - ca * 0.072 + sa * 0.928, 0.072 - ca * 0.072 - sa * 0.283, 0.072 + ca * 0.928 + sa * 0.072
  );
  return m * c;
}

void main() {
  // Largest centred square that fits the screen, so the whole image shows.
  float side = min(u_resolution.x, u_resolution.y);
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / side + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    gl_FragColor = vec4(0.02, 0.02, 0.04, 1.0);
    return;
  }
  vec3 c = texture2D(u_image, uv).rgb;

  c = hueRotate(c, u_hue);
  float luma = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(luma), c, u_saturation);

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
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

export default function DmtJewelsPage() {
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
    const hueLoc = gl.getUniformLocation(program, "u_hue");
    const saturationLoc = gl.getUniformLocation(program, "u_saturation");
    gl.uniform1i(gl.getUniformLocation(program, "u_image"), 0);

    // One texture per image; a double-click switches which one is drawn.
    // Each texture is marked ready once its image has loaded.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const textures = IMAGE_SOURCES.map((src) => {
      const texture = gl.createTexture();
      const ready = { loaded: false };
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const image = new Image();
      image.onload = () => {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        ready.loaded = true;
      };
      image.src = src;
      return { texture, image, ready };
    });
    let current = 0;

    const onDoubleClick = () => {
      current = (current + 1) % textures.length;
    };
    canvas.addEventListener("dblclick", onDoubleClick);

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    let last = -Infinity;
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      // Skip frames on higher-refresh displays so drawing runs at ~60Hz.
      if (now - last < FRAME_MS - 1) return;
      last = now;
      const active = textures[current];
      if (!active.ready.loaded) return;

      gl.bindTexture(gl.TEXTURE_2D, active.texture);
      const m = mouse.current;
      gl.uniform2f(resolutionLoc, canvas.width, canvas.height);
      gl.uniform1f(hueLoc, m.nx * Math.PI * 2);
      gl.uniform1f(saturationLoc, m.ny * 2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("dblclick", onDoubleClick);
      for (const { texture, image } of textures) {
        image.onload = null;
        gl.deleteTexture(texture);
      }
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, [mouse]);

  return (
    <div className="fixed inset-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        aria-label="DMT elf, recoloured by mouse position"
      />
    </div>
  );
}
