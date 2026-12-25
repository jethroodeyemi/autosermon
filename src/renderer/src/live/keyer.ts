/**
 * A camera or a clip keyed on the graphics card: what is the key colour, or
 * dark, is cut away, a frame at a time as the video plays.
 *
 * The numbers are shared/keying.ts's. Each pixel's distance from the key
 * colour is averaged with its neighbours', since a camera sends colour at a
 * quarter of the detail and a hard edge would show its squares; what stays
 * then has the key colour's cast taken out of it.
 */
import type { ChromaLevels, LumaLevels } from '@shared/switcher'
import { chromaKeyer, lumaKeyer } from '@shared/keying'

export type KeyLevels = { luma: LumaLevels } | { chroma: ChromaLevels }

const VERTEX = `
attribute vec2 corner;
varying vec2 at;
void main() {
  at = vec2(corner.x + 1.0, 1.0 - corner.y) / 2.0;
  gl_Position = vec4(corner, 0.0, 1.0);
}`

const FRAGMENT = `
precision highp float;
varying vec2 at;
uniform sampler2D fill;
uniform sampler2D hole;
uniform bool chroma;
uniform vec2 texel;
uniform vec3 luma;
uniform vec2 key;
uniform vec2 toward;
uniform vec4 levels;
uniform vec3 color;
const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
const float CB = 1.8556;
const float CR = 1.5748;

vec2 chromaOf(vec3 c) {
  float y = dot(c, Y);
  return vec2((c.b - y) / CB, (c.r - y) / CR);
}
float away(vec2 p) {
  return distance(chromaOf(texture2D(fill, p).rgb), key);
}
void main() {
  vec4 seen = texture2D(fill, at);
  vec3 rgb = seen.a > 0.0 ? seen.rgb / seen.a : seen.rgb;
  float shown;
  if (chroma) {
    float d = away(at) * 0.36
      + (away(at + texel * vec2(1.0, 1.0)) + away(at + texel * vec2(-1.0, 1.0))
      + away(at + texel * vec2(1.0, -1.0)) + away(at + texel * vec2(-1.0, -1.0))) * 0.16;
    shown = smoothstep(0.0, 1.0, (d - levels.x) / levels.y);
    rgb = clamp((rgb - color * levels.w) / (1.0 - levels.w), 0.0, 1.0);
    float y = dot(rgb, Y);
    vec2 c = chromaOf(rgb);
    c -= toward * max(0.0, dot(c, toward)) * levels.z;
    float r = y + CR * c.y;
    float b = y + CB * c.x;
    rgb = clamp(vec3(r, (y - Y.r * r - Y.b * b) / Y.g, b), 0.0, 1.0);
  } else {
    float y = dot(texture2D(hole, at).rgb, Y);
    shown = clamp((y - luma.x) * luma.y, 0.0, 1.0);
    if (luma.z > 0.5) shown = 1.0 - shown;
  }
  shown *= seen.a;
  gl_FragColor = vec4(rgb * shown, shown);
}`

const compile = (gl: WebGLRenderingContext, type: number, source: string): WebGLShader => {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('no shader')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader')
  return shader
}

export class VideoKeyer {
  private readonly gl: WebGLRenderingContext
  private readonly at = new Map<string, WebGLUniformLocation | null>()
  private readonly textures: WebGLTexture[] = []

  /** Throws where the page has no graphics card to draw on. */
  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
    if (!gl) throw new Error('no WebGL')
    this.gl = gl
    const program = gl.createProgram()
    if (!program) throw new Error('no program')
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program')
    gl.useProgram(program)
    for (const name of ['fill', 'hole', 'chroma', 'texel', 'luma', 'key', 'toward', 'levels', 'color']) this.at.set(name, gl.getUniformLocation(program, name))
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const corner = gl.getAttribLocation(program, 'corner')
    gl.enableVertexAttribArray(corner)
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
    for (const unit of [0, 1]) {
      const texture = gl.createTexture()
      if (!texture) throw new Error('no texture')
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      // Any size, not only powers of two.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      this.textures.push(texture)
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.uniform1i(this.at.get('fill')!, 0)
    gl.uniform1i(this.at.get('hole')!, 1)
  }

  get lost(): boolean {
    return this.gl.isContextLost()
  }

  /** The frame `fill` is on, cut by its own picture, or by `hole`'s for a luma key with one. */
  draw(fill: HTMLVideoElement, hole: HTMLVideoElement | null, levels: KeyLevels, width: number, height: number): void {
    const { gl, canvas } = this
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    gl.viewport(0, 0, width, height)
    const take = (unit: number, video: HTMLVideoElement): void => {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
    }
    take(0, fill)
    if ('luma' in levels) {
      const k = lumaKeyer(levels.luma)
      take(1, hole ?? fill)
      gl.uniform1i(this.at.get('chroma')!, 0)
      gl.uniform3f(this.at.get('luma')!, k.clip, k.slope, k.invert ? 1 : 0)
    } else {
      const k = chromaKeyer(levels.chroma)
      gl.uniform1i(this.at.get('chroma')!, 1)
      gl.uniform2f(this.at.get('texel')!, 1 / Math.max(1, fill.videoWidth), 1 / Math.max(1, fill.videoHeight))
      gl.uniform2f(this.at.get('key')!, k.key[0], k.key[1])
      gl.uniform2f(this.at.get('toward')!, k.toward[0], k.toward[1])
      gl.uniform4f(this.at.get('levels')!, k.near, k.soft, k.spill, k.flare)
      gl.uniform3f(this.at.get('color')!, k.color[0], k.color[1], k.color[2])
    }
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /** Gives the card back: a page has only so many of these at once. */
  close(): void {
    for (const t of this.textures) this.gl.deleteTexture(t)
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
