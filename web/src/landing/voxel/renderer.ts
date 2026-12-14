// The dig's renderer: raw WebGL2, no antialiasing, an orthographic camera,
// every room drawn where its place on the page is (docs/brand.md).

import { coolStep, darkStep, palette, warmStep } from "../../brand/brand_gen.ts";
import { layout } from "../../scene/scene.ts";
import { type Mat, mul, rotX, rotY, scale, translate } from "./matrix.ts";
import { type Mesh, STRIDE, floorMesh, pieceMesh, wallMesh } from "./mesh.ts";
import { FRAG, VERT } from "./shaders.ts";

/** How one room is shown this frame: where (CSS px), how big, and how far it has turned from the flat picture. */
export type View = {
  readonly room: number;
  /** the room's centre on screen, CSS px */
  readonly cx: number;
  readonly cy: number;
  /** CSS px per art pixel */
  readonly s: number;
  /** 0 flat (the chain's picture) to 1 a room you could stand in */
  readonly fold: number;
  /** radians */
  readonly yaw: number;
  readonly pitch: number;
  /** drawn a step darker, without its pools: a chamber nobody has lit */
  readonly unlit?: boolean | undefined;
};

type Gpu = { vao: WebGLVertexArrayObject; buf: WebGLBuffer; ibuf: WebGLBuffer; count: number };
type Piece = { gpu: Gpu; x: number; row: number };
type Room = { wall: Gpu; floor: Gpu; pieces: Piece[]; pools: Float32Array; nPools: number };

const DEPTH = 8192;

function hex(h: string): number[] {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}

export class Dig {
  private readonly gl: WebGL2RenderingContext;
  private readonly u: Record<string, WebGLUniformLocation | null> = {};
  private rooms: (Room | undefined)[] = [];
  private w = 0;
  private h = 0;
  private dpr = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true, depth: true, powerPreference: "low-power" });
    if (!gl) throw new Error("no WebGL2");
    this.gl = gl;
    const sh = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type);
      if (!s) throw new Error("no shader");
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
    gl.useProgram(p);
    for (const n of ["uMVP", "uPal", "uDark", "uWarm", "uCool", "uPools", "uNPools", "uUnlit"]) this.u[n] = gl.getUniformLocation(p, n);
    gl.uniform3fv(this.u.uPal, palette.flatMap(hex));
    const lut = (s: string): Int32Array => Int32Array.from({ length: 16 }, (_, i) => parseInt(s.charAt(i), 16));
    gl.uniform1iv(this.u.uDark, lut(darkStep));
    gl.uniform1iv(this.u.uWarm, lut(warmStep));
    gl.uniform1iv(this.u.uCool, lut(coolStep));
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(0, 0, 0, 0);
  }

  private upload(m: Mesh): Gpu {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, m.verts, gl.STATIC_DRAW);
    const bytes = STRIDE * 2;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.SHORT, false, bytes, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.SHORT, false, bytes, 6);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribIPointer(2, 1, gl.SHORT, bytes, 10);
    const ibuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, buf, ibuf, count: m.index.length };
  }

  private free(g: Gpu): void {
    this.gl.deleteVertexArray(g.vao);
    this.gl.deleteBuffer(g.buf);
    this.gl.deleteBuffer(g.ibuf);
  }

  /** setRoom builds room i from its scene spec and state, as the chain would draw them. */
  setRoom(i: number, spec: string, state: string): void {
    const old = this.rooms[i];
    if (old) {
      this.free(old.wall);
      this.free(old.floor);
      for (const p of old.pieces) this.free(p.gpu);
    }
    const l = layout(spec, state);
    const pools: number[] = [];
    const pieces = l.pieces.map((p) => {
      const x = p.cell % 12, row = Math.floor(p.cell / 12);
      if (p.glow === "w") pools.push(x * 16 + 8, row * 16 + 6, 22, 0);
      else if (p.glow === "c") pools.push(x * 16 + 8, row * 16 + 8, 18, 1);
      return { gpu: this.upload(pieceMesh(p.id, x * 16, row * 16, row === 0)), x, row };
    });
    const n = Math.min(12, pools.length / 4);
    const padded = new Float32Array(48);
    padded.set(pools.slice(0, n * 4));
    this.rooms[i] = { wall: this.upload(wallMesh(l.wall)), floor: this.upload(floorMesh(l.floor)), pieces, pools: padded, nPools: n };
  }

  /** resize matches the canvas to its box; true if it changed. */
  resize(): boolean {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w === this.w && h === this.h && dpr === this.dpr) return false;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    return true;
  }

  /** The device pixel ratio the canvas is drawn at. */
  get ratio(): number {
    return this.dpr;
  }

  frame(views: readonly View[]): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const proj = new Float32Array([2 / this.w, 0, 0, 0, 0, -2 / this.h, 0, 0, 0, 0, -1 / DEPTH, 0, -1, 1, 0, 1]);
    for (const v of views) {
      const r = this.rooms[v.room];
      if (!r) continue;
      // the depth buffer is per room: rooms never overlap, a room's own pieces must
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const theta = (v.fold * Math.PI) / 2;
      const pivot = [96, -48 + 51 * v.fold, 54 * v.fold];
      const room: Mat = mul(
        // depth scales no further than 16: an orthographic picture does not change with it, and a close
        // camera (walking in) would otherwise push the room past the depth range
        mul(mul(translate(v.cx, v.cy, 0), scale(v.s, -v.s, Math.min(v.s, 16))), mul(rotX(v.pitch), rotY(v.yaw))),
        translate(-pivot[0], -pivot[1], -pivot[2]),
      );
      const vp = mul(proj, room);
      gl.uniform4fv(this.u.uPools, r.pools);
      gl.uniform1i(this.u.uNPools, v.unlit ? 0 : r.nPools);
      gl.uniform1i(this.u.uUnlit, v.unlit ? 1 : 0);
      const draw = (g: Gpu, m: Mat): void => {
        gl.uniformMatrix4fv(this.u.uMVP, false, mul(vp, m));
        gl.bindVertexArray(g.vao);
        gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0);
      };
      draw(r.wall, translate(0, 0, 0));
      draw(r.floor, rotX(-theta));
      const c = Math.cos(theta), s = Math.sin(theta);
      for (const p of r.pieces) {
        if (p.row === 0) draw(p.gpu, translate(p.x * 16, 0, 0));
        else {
          const d = p.row * 16;
          draw(p.gpu, translate(p.x * 16, -d * c, (d - 8) * s));
        }
      }
    }
    gl.bindVertexArray(null);
  }

  destroy(): void {
    for (const r of this.rooms) {
      if (!r) continue;
      this.free(r.wall);
      this.free(r.floor);
      for (const p of r.pieces) this.free(p.gpu);
    }
    this.rooms = [];
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
