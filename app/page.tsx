"use client"

import { useEffect, useRef } from "react"

// ============================================================
// ESCRIBE TU POEMA AQUI (cada linea es un verso, "" = pausa)
// El ultimo verso se escribe en letra caligrafica.
// ============================================================
const POEMA: string[] = [
  "Nieves, amor mío,",
  "eres mi lugar seguro",
  "y el sueño al que siempre quiero volver.",
  "",
  "En ti encuentro calma,",
  "sonrisa, hogar,",
  "y un amor que no duda.",
  "",
  "Hoy y todos los días,",
  "mi corazón te elige.",
  "Feliz San Valentín."
]

const NOMBRE = "Nieves"
const TITULO = "Feliz San Valentín"
const FIRMA = "Diego Martínez Silva" // aparece bajo el corazón al acabar el poema
// ============================================================

type Phase = "intro" | "seed" | "impact" | "growing" | "blooming" | "moving" | "poem"

interface Vec {
  x: number
  y: number
}

// The tree is built once in "unit" space: base at (0,0), up is -y,
// a height of ~1 unit. It is scaled to pixels when drawn.
interface Branch {
  pts: Vec[] // smooth centre line
  hw: number[] // final half-width at every point
  t0: number
  t1: number
}

interface Tip extends Vec {
  t: number
}

interface Tree {
  branches: Branch[]
  tips: Tip[]
  minX: number
  maxX: number
  minY: number
  maxY: number
}

interface Leaf {
  x: number
  y: number
  size: number
  color: number
  angle: number
  phase: number
  bloomAt: number
  popped: boolean
}

type ParticleKind = "spark" | "heart" | "petal" | "soil" | "mote"

interface Particle {
  kind: ParticleKind
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  size: number
  sprite: number
  rot: number
  vr: number
  sway: number
  grounded: number
}

interface Sprite {
  canvas: HTMLCanvasElement
  scale: number
}

interface PoemLine {
  text: string
  chars: string[]
  charX: number[]
  font: string
  width: number
  x: number
  y: number
  script: boolean
}

interface Layout {
  k: number
  groundBase: number
  maxH: number
  wide: boolean
  treeX: number
  treeS: number
  poem: PoemLine[]
  poemX: number
  poemEndY: number
  blockEndY: number
  sigX: number
  sigY: number
  sigW: number
  sigFs: number
  moonX: number
  moonY: number
  moonR: number
}

// ── Palette ──
const LEAF_COLORS = [
  "#ff4d6d", "#ff758f", "#c9184a", "#ff0a54", "#e5383b", "#ff5c8a",
  "#ff8fa3", "#f72585", "#d00045", "#ffb3c1", "#ff6b81", "#e0218a",
]
const GLOW_COLORS = ["#ffd6a5", "#ff8fab", "#fff0f5", "#ffc8dd"]
const GOLD = 0
const PINK = 1
const WHITE = 2

// Night-tinted wood, lit by the moon from the upper right
const BARK = {
  shadow: "#0e070c",
  base: "#22131b",
  lit: "#4a2f3d",
  sheen: "#76505f",
  twig: "#2e1a24",
  rim: "rgba(255,200,222,0.38)",
}
const LIGHT_DIR = { x: 0.55, y: -0.83 }

// Parallax depth of every layer (0 = infinitely far, 1 = the tree's plane)
const DEPTH = {
  sky: 0, // the stars are effectively at infinity
  moon: 0.16,
  clouds: 0.22,
  far: 0.32,
  bokeh: 0.42,
  mid: 0.55,
  near: 0.78,
  front: 1,
}

// ── Math helpers ──
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
const easeOutBack = (t: number) => {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shade(hex: string, amount: number): string {
  const num = Number.parseInt(hex.replace("#", ""), 16)
  const r = clamp(((num >> 16) & 0xff) + amount, 0, 255)
  const g = clamp(((num >> 8) & 0xff) + amount, 0, 255)
  const b = clamp((num & 0xff) + amount, 0, 255)
  return `rgb(${r},${g},${b})`
}

function rgba(hex: string, a: number): string {
  const num = Number.parseInt(hex.replace("#", ""), 16)
  return `rgba(${(num >> 16) & 0xff},${(num >> 8) & 0xff},${num & 0xff},${a})`
}

// Midpoint-displacement ridge line, normalised to 0..1
function makeRidge(seed: number, levels: number, rough: number): number[] {
  const r = mulberry32(seed)
  const N = 2 ** levels
  const h = new Array<number>(N + 1).fill(0)
  h[0] = r()
  h[N] = r()
  let step = N
  let amp = 1
  while (step > 1) {
    const half = step / 2
    for (let i = half; i < N; i += step) h[i] = (h[i - half] + h[i + half]) / 2 + (r() - 0.5) * amp
    step = half
    amp *= rough
  }
  const mn = Math.min(...h)
  const mx = Math.max(...h)
  return h.map((v) => (v - mn) / (mx - mn || 1))
}

// ── Heart shape (tip at y = 0.35s, lobes at y = -0.85s) ──
function heartPath(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath()
  ctx.moveTo(0, s * 0.35)
  ctx.bezierCurveTo(-s * 0.05, s * 0.1, -s * 0.7, -s * 0.2, -s * 0.5, -s * 0.5)
  ctx.bezierCurveTo(-s * 0.35, -s * 0.75, -s * 0.05, -s * 0.85, 0, -s * 0.5)
  ctx.bezierCurveTo(s * 0.05, -s * 0.85, s * 0.35, -s * 0.75, s * 0.5, -s * 0.5)
  ctx.bezierCurveTo(s * 0.7, -s * 0.2, s * 0.05, s * 0.1, 0, s * 0.35)
  ctx.closePath()
}

function fillHeartBody(ctx: CanvasRenderingContext2D, s: number, color: string) {
  heartPath(ctx, s)
  const grad = ctx.createRadialGradient(-s * 0.15, -s * 0.35, s * 0.05, 0, -s * 0.1, s * 0.85)
  grad.addColorStop(0, shade(color, 70))
  grad.addColorStop(0.45, color)
  grad.addColorStop(1, shade(color, -45))
  ctx.fillStyle = grad
  ctx.fill()

  ctx.beginPath()
  ctx.ellipse(-s * 0.22, -s * 0.48, s * 0.1, s * 0.16, -0.35, 0, Math.PI * 2)
  ctx.fillStyle = "rgba(255,255,255,0.45)"
  ctx.fill()

  ctx.beginPath()
  ctx.ellipse(s * 0.18, -s * 0.44, s * 0.06, s * 0.09, 0.2, 0, Math.PI * 2)
  ctx.fillStyle = "rgba(255,255,255,0.2)"
  ctx.fill()
}

// Draws a heart whose visual centre is (x, y). Expects a dpr-scaled transform.
function drawHeartVector(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  color: string,
  glow: number,
  dpr: number,
) {
  ctx.save()
  ctx.translate(x, y + s * 0.25)
  if (glow > 0) {
    ctx.shadowColor = rgba(color, 0.8)
    ctx.shadowBlur = glow * dpr
    heartPath(ctx, s)
    ctx.fillStyle = color
    ctx.fill()
    ctx.shadowBlur = 0
  }
  fillHeartBody(ctx, s, color)
  ctx.restore()
}

// Pre-rendered glowing heart, so hundreds of hearts per frame stay cheap.
function makeHeartSprite(color: string): Sprite {
  const s = 64
  const pad = 26
  const S = Math.ceil(s * 1.35 + pad * 2)
  const c = document.createElement("canvas")
  c.width = S
  c.height = S
  const g = c.getContext("2d")
  if (g) {
    g.translate(S / 2, S / 2 + s * 0.25)
    g.shadowColor = color
    g.shadowBlur = 20
    g.globalAlpha = 0.6
    heartPath(g, s)
    g.fillStyle = color
    g.fill()
    g.globalAlpha = 1
    g.shadowBlur = 0
    fillHeartBody(g, s, color)
  }
  return { canvas: c, scale: S / s }
}

function makeGlowSprite(color: string): Sprite {
  const S = 64
  const c = document.createElement("canvas")
  c.width = S
  c.height = S
  const g = c.getContext("2d")
  if (g) {
    const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
    grad.addColorStop(0, "rgba(255,255,255,1)")
    grad.addColorStop(0.18, rgba(color, 0.9))
    grad.addColorStop(0.45, rgba(color, 0.25))
    grad.addColorStop(1, rgba(color, 0))
    g.fillStyle = grad
    g.fillRect(0, 0, S, S)
  }
  return { canvas: c, scale: 1 }
}

// Soft, moonlit wisp of cloud
function makeCloudSprite(seed: number): HTMLCanvasElement {
  const r = mulberry32(seed)
  const Wc = 520
  const Hc = 160
  const c = document.createElement("canvas")
  c.width = Wc
  c.height = Hc
  const g = c.getContext("2d")
  if (g) {
    // every puff stays fully inside the canvas, so no hard edges
    for (let i = 0; i < 26; i++) {
      const rx = 40 + r() * 80
      const ry = Math.min(rx * (0.25 + r() * 0.2), Hc * 0.3)
      const x = rx + r() * (Wc - rx * 2)
      const y = Hc / 2 + (r() - 0.5) * (Hc - ry * 2 - 4)
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1)
      const top = r() > 0.5
      grad.addColorStop(0, top ? "rgba(255,200,225,0.16)" : "rgba(190,140,215,0.13)")
      grad.addColorStop(1, "rgba(190,140,215,0)")
      g.save()
      g.translate(x, y)
      g.scale(rx, ry)
      g.fillStyle = grad
      g.beginPath()
      g.arc(0, 0, 1, 0, Math.PI * 2)
      g.fill()
      g.restore()
    }
  }
  return c
}

// ── Tree generation (organic, random each visit) ──
// Branches are smooth curves (a gentle bend plus a soft S), each child starts
// with the exact thickness of its parent at that point, so the silhouette
// flows without steps or blobs.
function buildTree(seed: number): Tree {
  const r = mulberry32(seed)
  const rand = (a: number, b: number) => a + r() * (b - a)
  const branches: Branch[] = []
  const tips: Tip[] = []

  const curve = (x: number, y: number, angle: number, len: number, wiggle: number, lift: number) => {
    const segs = Math.max(10, Math.round(len * 80))
    const step = len / segs
    const bend = rand(-1, 1) * 0.45 * wiggle
    const sAmp = rand(-1, 1) * 0.35 * wiggle
    const sPh = rand(0, Math.PI * 2)
    const pts: Vec[] = [{ x, y }]
    let a = angle
    let cx = x
    let cy = y
    for (let i = 1; i <= segs; i++) {
      a += bend / segs + (Math.sin((i / segs) * Math.PI * 2 + sPh) * sAmp) / segs
      a += (-Math.PI / 2 - a) * lift // reach gently for the light
      cx += Math.cos(a) * step
      cy += Math.sin(a) * step
      pts.push({ x: cx, y: cy })
    }
    return { pts, end: a }
  }

  const widths = (n: number, w0: number, w1: number, flare: boolean) => {
    const hw: number[] = []
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1)
      let w = lerp(w0, w1, t ** 0.85)
      if (flare) w *= 1 + 0.9 * Math.exp(-t * 13)
      hw.push(w * 0.5)
    }
    return hw
  }

  // Short buttress roots that hug the ground at the foot of the trunk
  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? 1 : -1
    const down = rand(0.06, 0.22)
    const ang = side > 0 ? down : Math.PI - down
    const { pts } = curve(side * rand(0.004, 0.012), -0.004, ang, rand(0.035, 0.06), 0.3, 0)
    branches.push({ pts, hw: widths(pts.length, rand(0.02, 0.028), 0.002, false), t0: 0, t1: 0.08 })
  }

  const grow = (x: number, y: number, angle: number, len: number, w0: number, depth: number, t0: number, flare = false) => {
    if (depth <= 0 || len < 0.008) return
    const { pts, end: a } = curve(x, y, angle, len, depth > 6 ? 0.8 : 1, 0.006)
    const w1 = w0 * 0.6
    const hw = widths(pts.length, w0, w1, flare)
    const dur = 0.06 + len * 1.05
    const t1 = t0 + dur
    branches.push({ pts, hw, t0, t1 })

    const tip = pts[pts.length - 1]
    if (depth <= 2) tips.push({ x: tip.x, y: tip.y, t: t1 })
    if (depth === 2) {
      const m = pts[Math.floor(pts.length * 0.5)]
      tips.push({ x: m.x, y: m.y, t: t0 + dur * 0.5 })
    }
    if (depth <= 1) return

    // fork at the end: children start just before the parent finishes,
    // so the growth flows instead of advancing in steps
    const n = depth > 2 ? (r() < 0.35 ? 3 : 2) : r() < 0.55 ? 2 : 1
    const flip = r() < 0.5 ? 1 : -1
    for (let b = 0; b < n; b++) {
      const sgn = (b % 2 === 0 ? 1 : -1) * flip
      const spread = b === 0 ? rand(0.12, 0.45) * sgn : rand(0.35, 0.8) * sgn
      grow(
        tip.x, tip.y,
        a + spread,
        len * rand(0.56, 0.76),
        b === 0 ? w1 : w1 * rand(0.72, 0.9),
        depth - 1,
        t0 + dur * 0.9 + b * 0.02,
      )
    }

    // side branches along the limb, born with the limb's local thickness
    const side = (from: number, to: number, lenMul: number, dDepth: number) => {
      const idx = Math.floor(pts.length * rand(from, to))
      const p = pts[idx]
      const dir = r() < 0.5 ? 1 : -1
      grow(
        p.x, p.y,
        a + rand(0.55, 1.05) * dir,
        len * lenMul,
        hw[idx] * 2 * rand(0.45, 0.6),
        depth - dDepth,
        t0 + dur * (idx / pts.length) * 0.95 + 0.01,
      )
    }
    if (depth > 3) side(0.35, 0.6, rand(0.3, 0.45), 2)
    if (depth > 4) side(0.15, 0.35, rand(0.22, 0.36), 3)
  }

  grow(0, 0, -Math.PI / 2 + rand(-0.08, 0.08), 0.3, 0.05, 7, 0.06, true)

  // Normalise growth timeline to 0..1
  let maxT = 0
  for (const b of branches) maxT = Math.max(maxT, b.t1)
  for (const b of branches) {
    b.t0 /= maxT
    b.t1 /= maxT
  }
  for (const tp of tips) tp.t /= maxT

  // thin branches first, so every limb covers the base of its children
  branches.sort((p, q) => p.hw[0] - q.hw[0])

  let minX = 0
  let maxX = 0
  let minY = 0
  let maxY = 0
  for (const b of branches) {
    for (const p of b.pts) {
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
  }
  return { branches, tips, minX, maxX, minY, maxY }
}

function buildLeaves(tree: Tree, seed: number): Leaf[] {
  const r = mulberry32(seed)
  const spread = 0.1
  const items: { leaf: Leaf; order: number; layer: number }[] = []
  for (let i = 0; i < 300; i++) {
    const tip = tree.tips[Math.floor(r() * tree.tips.length)]
    items.push({
      leaf: {
        x: tip.x + (r() - 0.5) * 2.4 * spread,
        y: tip.y + (r() - 0.5) * 0.7 * spread,
        size: 0.01 + r() * 0.015,
        color: Math.floor(r() * LEAF_COLORS.length),
        angle: (r() - 0.5) * 0.6,
        phase: r() * Math.PI * 2,
        bloomAt: 0,
        popped: false,
      },
      order: tip.t + r() * 0.35,
      layer: r(),
    })
  }
  // Bloom from the trunk outwards
  const byOrder = [...items].sort((a, b) => a.order - b.order)
  byOrder.forEach((it, i) => {
    it.leaf.bloomAt = (i / byOrder.length) * 0.85
  })
  items.sort((a, b) => a.layer - b.layer)
  return items.map((it) => it.leaf)
}

// ── Tree rendering ──
// Each branch is one smooth, tapered shape with a soft cylindrical gradient
// and a moonlit rim. While growing, a branch is a slim shoot with a pointed
// tip that thickens as the tree matures.
interface GrowTip {
  x: number
  y: number
  s: number
}

// Edge through the midpoints of its points: a smooth curve with no kinks
function smoothEdge(ctx: CanvasRenderingContext2D, P: Vec[], move: boolean) {
  if (move) ctx.moveTo(P[0].x, P[0].y)
  else ctx.lineTo(P[0].x, P[0].y)
  for (let i = 1; i < P.length - 1; i++) {
    ctx.quadraticCurveTo(P[i].x, P[i].y, (P[i].x + P[i + 1].x) / 2, (P[i].y + P[i + 1].y) / 2)
  }
  const e = P[P.length - 1]
  ctx.lineTo(e.x, e.y)
}

function renderTree(ctx: CanvasRenderingContext2D, tree: Tree, p: number, px: number, tipsOut?: GrowTip[]) {
  for (const b of tree.branches) {
    if (p <= b.t0) continue
    const raw = clamp((p - b.t0) / (b.t1 - b.t0))
    const local = 1 - (1 - raw) ** 2
    const growing = local < 1
    // secondary growth: limbs keep thickening until the tree is complete
    const thick = p >= 1 ? 1 : lerp(0.4, 1, easeOutCubic(clamp((p - b.t0) / Math.max(1e-4, 1 - b.t0))))

    // centre line up to the current length
    const last = b.pts.length - 1
    const f = local * last
    const k = Math.floor(f)
    const c = b.pts.slice(0, k + 1)
    const hw = b.hw.slice(0, k + 1)
    if (k < last) {
      const fr = f - k
      const a = b.pts[k]
      const d = b.pts[k + 1]
      c.push({ x: lerp(a.x, d.x, fr), y: lerp(a.y, d.y, fr) })
      hw.push(lerp(b.hw[k], b.hw[k + 1], fr))
    }
    const n = c.length
    if (n < 2) continue

    const left: Vec[] = []
    const right: Vec[] = []
    const nor: Vec[] = []
    let maxW = 0
    for (let i = 0; i < n; i++) {
      const pa = c[Math.max(i - 1, 0)]
      const pb = c[Math.min(i + 1, n - 1)]
      const dx = pb.x - pa.x
      const dy = pb.y - pa.y
      const len = Math.hypot(dx, dy) || 1
      const nx = -dy / len
      const ny = dx / len
      let w = hw[i] * thick
      if (growing) {
        // pointed, still-soft shoot at the growing end
        const s = i / (n - 1)
        w *= 0.18 + 0.82 * Math.sqrt(clamp((1 - s) / 0.35))
      }
      maxW = Math.max(maxW, w)
      nor.push({ x: nx, y: ny })
      left.push({ x: c[i].x + nx * w, y: c[i].y + ny * w })
      right.push({ x: c[i].x - nx * w, y: c[i].y - ny * w })
    }

    // outline: left edge, rounded tip, right edge back to the base
    const ne = nor[n - 1]
    const we = Math.hypot(left[n - 1].x - c[n - 1].x, left[n - 1].y - c[n - 1].y)
    const th = Math.atan2(ne.y, ne.x)
    ctx.beginPath()
    smoothEdge(ctx, left, true)
    ctx.arc(c[n - 1].x, c[n - 1].y, we, th, th - Math.PI, true)
    smoothEdge(ctx, [...right].reverse(), false)
    ctx.closePath()

    const widthPx = maxW * 2 * px
    if (growing && tipsOut) tipsOut.push({ x: c[n - 1].x, y: c[n - 1].y, s: maxW })
    if (widthPx < 2.2) {
      ctx.fillStyle = BARK.twig
      ctx.fill()
      continue
    }

    // cylindrical gradient across the branch, lit side towards the moon
    const mi = Math.floor(n / 2)
    const nm = nor[mi]
    const side = nm.x * LIGHT_DIR.x + nm.y * LIGHT_DIR.y >= 0 ? 1 : -1
    const wm = Math.max(hw[mi] * thick, 1e-4)
    const lx = nm.x * side * wm
    const ly = nm.y * side * wm
    const grad = ctx.createLinearGradient(c[mi].x - lx, c[mi].y - ly, c[mi].x + lx, c[mi].y + ly)
    grad.addColorStop(0, BARK.shadow)
    grad.addColorStop(0.42, BARK.base)
    grad.addColorStop(0.78, BARK.lit)
    grad.addColorStop(0.92, BARK.sheen)
    grad.addColorStop(1, BARK.lit)
    ctx.fillStyle = grad
    ctx.fill()

    // moonlit rim on the lit edge
    if (widthPx > 3.5) {
      const edge = side > 0 ? left : right
      ctx.beginPath()
      smoothEdge(ctx, edge.slice(0, Math.max(2, edge.length - (growing ? 3 : 0))), true)
      ctx.strokeStyle = BARK.rim
      ctx.lineWidth = 1.1 / px
      ctx.lineCap = "round"
      ctx.stroke()
    }
  }
}

// Poem reveal timeline (seconds from poem start for every character)
const CHAR_FADE = 0.4
const POEM_SCHEDULE = (() => {
  const sched: number[][] = []
  let t = 0
  for (const line of POEMA) {
    const ts: number[] = []
    if (!line) {
      t += 0.25
      sched.push(ts)
      continue
    }
    for (const ch of Array.from(line)) {
      ts.push(t)
      t += ch === " " ? 0.01 : 0.018
      if (ch === "," || ch === ".") t += 0.09
    }
    t += 0.15
    sched.push(ts)
  }
  return { sched, total: t + CHAR_FADE }
})()

export default function Page() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext("2d")
    if (!context) return
    const ctx = context

    // Fonts come from next/font (see layout.tsx) through CSS variables
    const rootStyle = getComputedStyle(document.documentElement)
    const cssFont = (name: string, fallback: string) => {
      const v = rootStyle.getPropertyValue(name).trim()
      return v ? `${v}, ${fallback}` : fallback
    }
    const SCRIPT = cssFont("--font-script", "'Brush Script MT', cursive")
    const SERIF = cssFont("--font-serif", "Georgia, 'Times New Roman', serif")

    const seed = Math.floor(Math.random() * 1e9)
    const tree = buildTree(seed)
    const leaves = buildLeaves(tree, seed + 1)
    const heartSprites = LEAF_COLORS.map(makeHeartSprite)
    const glowSprites = GLOW_COLORS.map(makeGlowSprite)
    const cloudSprites = [11, 23, 37].map(makeCloudSprite)

    // Landscape shapes (fixed, so the scenery is the same on every visit)
    const farRidge = makeRidge(101, 8, 0.56)
    const midRidge = makeRidge(202, 7, 0.5)

    const decoRand = mulberry32(seed + 2)
    const twinkles = Array.from({ length: 55 }, () => ({
      x: decoRand(), y: decoRand() * 0.55, r: 2 + decoRand() * 5, sp: 0.6 + decoRand() * 2, ph: decoRand() * 6.3,
    }))
    const bokeh = Array.from({ length: 16 }, () => ({
      x: decoRand(), y: decoRand(), r: 30 + decoRand() * 80, sp: 6 + decoRand() * 14,
      ph: decoRand() * 6.3, c: decoRand() > 0.5 ? PINK : 3, a: 0.05 + decoRand() * 0.08,
    }))
    const fireflies = Array.from({ length: 16 }, () => ({
      x: decoRand(), h: decoRand(), sp: 0.5 + decoRand(), ph: decoRand() * 6.3,
    }))
    const clouds = Array.from({ length: 5 }, (_, i) => ({
      x: -0.2 + decoRand() * 1.4, y: 0.12 + decoRand() * 0.3, s: 0.6 + decoRand() * 0.8,
      sp: 4 + decoRand() * 6, sprite: i % 3, a: 0.5 + decoRand() * 0.5,
    }))
    const sceneRand = mulberry32(303)
    const nearTrees = Array.from({ length: 22 }, () => ({
      x: -0.15 + sceneRand() * 1.3, h: 12 + sceneRand() * 26, pine: sceneRand() > 0.45,
    }))
    const flowers = Array.from({ length: 18 }, () => ({
      x: sceneRand(), ph: sceneRand() * 6.3, c: sceneRand() > 0.5 ? PINK : 3,
    }))

    const sky = document.createElement("canvas")
    let skyMargin = 0
    const moon = document.createElement("canvas")
    let treeCache: HTMLCanvasElement | null = null
    let treeCacheKey = ""
    const cacheBox = {
      x0: tree.minX - 0.04, x1: tree.maxX + 0.04, y0: tree.minY - 0.03, y1: tree.maxY + 0.02,
    }

    let W = 0
    let H = 0
    let dpr = 1
    let fontsReady = false
    let L: Layout = {
      k: 1, groundBase: 0, maxH: 100, wide: false, treeX: 0, treeS: 1, poem: [], poemX: 0, poemEndY: 0,
      blockEndY: 0, sigX: 0, sigY: 0, sigW: 0, sigFs: 20, moonX: 0, moonY: 0, moonR: 1,
    }

    // ── Camera ──
    // "World" = the final composition (poem + tree). While the tree grows the
    // camera is zoomed in on it; then it dollies back, and every layer moves
    // according to its depth, which gives the parallax.
    let B: Vec = { x: 0, y: 0 } // tree base in the world
    let P0: Vec = { x: 0, y: 0 } // tree base on screen while growing
    let Z0 = 1 // zoom while growing
    const cam = { z: 1, x: 0, y: 0 }
    const layerAt = (d: number) => {
      const z = cam.z ** d
      return { z, tx: B.x * (1 - z) + (cam.x - B.x) * d, ty: B.y * (1 - z) + (cam.y - B.y) * d }
    }
    const setLayer = (d: number) => {
      const l = layerAt(d)
      ctx.setTransform(dpr * l.z, 0, 0, dpr * l.z, dpr * l.tx, dpr * l.ty)
      return l
    }

    const S = {
      phase: "intro" as Phase,
      clock: 0,
      introT: 0,
      seedT: 0,
      seedY: 0,
      seedV: 0,
      impactT: 0,
      growT: 0,
      bloomT: 0,
      moveT: 0,
      poemT: 0,
      petalAcc: 0,
      light: 0, // glow the fallen heart casts on the ground (0..1)
      shockT: -1, // seconds since the heart hit the ground (-1 = not yet)
      shake: 0,
      sinkY: 0, // how deep the heart has sunk into the earth, in px
      shootIn: 5,
      shoot: null as null | { x: number; y: number; vx: number; vy: number; life: number },
    }
    const particles: Particle[] = []

    // Front hill, in world coordinates
    const hillY = (x: number) => {
      const t = x / W
      return L.groundBase + 28 - 112 * t * (1 - t)
    }

    // Ground surface on screen, as the front layer is seen through the camera
    const surfaceAt = (sx: number) => {
      const l = layerAt(DEPTH.front)
      return hillY((sx - l.tx) / l.z) * l.z + l.ty
    }

    // ── Layout (responsive: poem left / tree right on wide screens,
    //    poem on top / tree below on phones) ──
    const computeLayout = () => {
      const k = clamp(Math.min(W * 1.25, H) / 820, 0.55, 1.3)
      const groundBase = H - Math.max(48, H * 0.085)
      const wide = W >= 600 && W / H >= 1.15
      const heightU = -tree.minY + 0.05
      const halfU = Math.max(-tree.minX, tree.maxX) + 0.06
      const maxH = Math.max(80, Math.min((groundBase - H * 0.05) / heightU, (W / 2 - 8) / halfU))

      const fs = wide
        ? clamp(Math.min(H * 0.032, W * 0.021), 15, 28)
        : clamp(Math.min(W * 0.046, H * 0.027), 13, 22)
      const lineH = fs * 1.6
      let lastIdx = POEMA.length - 1
      while (lastIdx > 0 && !POEMA[lastIdx]) lastIdx--

      const poem: PoemLine[] = []
      let y = 0
      let maxW = 0
      POEMA.forEach((text, i) => {
        if (!text) {
          y += lineH * 0.55
          poem.push({ text: "", chars: [], charX: [], font: "", width: 0, x: 0, y, script: false })
          return
        }
        const script = i === lastIdx && POEMA.length > 1
        const font = script ? `${fs * 1.75}px ${SCRIPT}` : `italic 500 ${fs}px ${SERIF}`
        ctx.font = font
        const chars = Array.from(text)
        const charX = chars.map((_, j) => ctx.measureText(chars.slice(0, j).join("")).width)
        const width = ctx.measureText(text).width
        maxW = Math.max(maxW, width)
        y += script ? lineH * 1.5 : lineH
        poem.push({ text, chars, charX, font, width, x: 0, y, script })
      })
      const ph = y + fs * 0.5

      // end heart + signature below the poem
      const sigFs = fs * 1.6
      ctx.font = `${sigFs}px ${SCRIPT}`
      const sigW = ctx.measureText(FIRMA).width
      const sigOffset = 22 * k + 16 * k + sigFs * 0.95 // poem end -> signature baseline
      const blockH = ph + sigOffset + sigFs * 0.45
      maxW = Math.max(maxW, sigW)

      const widthU = tree.maxX - tree.minX + 0.12
      const centerU = (tree.minX + tree.maxX) / 2
      let treeX: number
      let treeS: number
      let poemX: number
      let poemEndY: number
      let sigX: number
      if (wide) {
        poemX = W * 0.08
        const top = (H - blockH) / 2 - H * 0.02
        for (const ln of poem) {
          ln.x = poemX
          ln.y += top
        }
        poemEndY = top + ph
        sigX = poemX
        const regionLeft = Math.max(W * 0.48, poemX + maxW + 40)
        const regionW = Math.max(120, W - 16 - regionLeft)
        // never full size, so the camera always has room to pull back
        treeS = clamp(regionW / (widthU * maxH), 0.3, 0.74)
        treeX = regionLeft + regionW / 2 - centerU * maxH * treeS
      } else {
        const top = Math.max(26, H * 0.06)
        poemX = W / 2
        for (const ln of poem) {
          ln.x = W / 2 - ln.width / 2
          ln.y += top
        }
        poemEndY = top + ph
        sigX = W / 2 - sigW / 2
        const available = groundBase - (top + blockH + 30 * k)
        treeS = clamp(available / (heightU * maxH), 0.3, 0.8)
        treeX = W / 2
      }
      const sigY = poemEndY + sigOffset
      const blockEndY = poemEndY - ph + blockH

      const moonR = Math.min(W, H) * (wide ? 0.045 : 0.04)
      const moonX = wide ? W * 0.86 : W * 0.8
      const moonY = wide ? H * 0.17 : blockEndY + (groundBase - blockEndY) * 0.16

      L = {
        k, groundBase, maxH, wide, treeX, treeS, poem, poemX, poemEndY, blockEndY, sigX, sigY, sigW, sigFs,
        moonX, moonY, moonR,
      }
      B = { x: treeX, y: hillY(treeX) + 3 }
      P0 = { x: W / 2, y: groundBase + 3 }
      Z0 = 1 / treeS
    }

    // ── Sky: deep gradient, milky way, star field, film grain ──
    const renderSky = () => {
      skyMargin = Math.round(Math.max(W, H) * 0.08)
      const SW = W + skyMargin * 2
      const SH = H + skyMargin * 2
      sky.width = Math.round(SW * dpr)
      sky.height = Math.round(SH * dpr)
      const g = sky.getContext("2d")
      if (!g) return
      g.setTransform(dpr, 0, 0, dpr, skyMargin * dpr, skyMargin * dpr)
      const r = mulberry32(7)
      const gb = L.groundBase

      const grad = g.createLinearGradient(0, -skyMargin, 0, gb)
      grad.addColorStop(0, "#030209")
      grad.addColorStop(0.3, "#0a0519")
      grad.addColorStop(0.55, "#190b30")
      grad.addColorStop(0.75, "#341342")
      grad.addColorStop(0.9, "#5c2150")
      grad.addColorStop(1, "#86365a")
      g.fillStyle = grad
      g.fillRect(-skyMargin, -skyMargin, SW, SH)

      // warm glow on the horizon
      g.save()
      g.translate(W * 0.5, gb)
      g.scale(W * 0.75, H * 0.32)
      const hg = g.createRadialGradient(0, 0, 0, 0, 0, 1)
      hg.addColorStop(0, "rgba(255,130,150,0.28)")
      hg.addColorStop(0.5, "rgba(200,70,120,0.1)")
      hg.addColorStop(1, "rgba(200,70,120,0)")
      g.fillStyle = hg
      g.beginPath()
      g.arc(0, 0, 1, 0, Math.PI * 2)
      g.fill()
      g.restore()

      // milky way: soft clouds of colour along a diagonal band
      const bx0 = -W * 0.1
      const by0 = gb * 0.95
      const bx1 = W * 1.1
      const by1 = -H * 0.05
      const blob = (x: number, y: number, rad: number, color: string, a: number) => {
        const bg2 = g.createRadialGradient(x, y, 0, x, y, rad)
        bg2.addColorStop(0, rgba(color, a))
        bg2.addColorStop(1, rgba(color, 0))
        g.fillStyle = bg2
        g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
      }
      const scale = Math.max(W, H) / 1000
      for (let i = 0; i < 140; i++) {
        const t = r()
        const off = (r() - 0.5) * 2
        const x = lerp(bx0, bx1, t) + off * 60 * scale
        const y = lerp(by0, by1, t) + off * 90 * scale
        const col = ["#8f6ad8", "#e07ab8", "#6f86f0", "#b98ae0"][Math.floor(r() * 4)]
        blob(x, y, (50 + r() * 130) * scale, col, 0.02 + r() * 0.045)
      }
      // dust lane
      for (let i = 0; i < 40; i++) {
        const t = 0.15 + r() * 0.7
        blob(lerp(bx0, bx1, t) + (r() - 0.5) * 30 * scale, lerp(by0, by1, t) + (r() - 0.5) * 30 * scale, (25 + r() * 50) * scale, "#05020c", 0.12)
      }
      // star dust concentrated in the band
      for (let i = 0; i < 1100; i++) {
        const t = r()
        const off = ((r() + r() + r()) / 3 - 0.5) * 2
        const x = lerp(bx0, bx1, t) + off * 110 * scale
        const y = lerp(by0, by1, t) + off * 160 * scale
        if (y > gb) continue
        g.globalAlpha = 0.15 + r() * 0.45
        g.fillStyle = r() > 0.85 ? "#ffd9ec" : "#f4f0ff"
        g.fillRect(x, y, 0.7, 0.7)
      }
      // field stars with a realistic size distribution
      for (let i = 0; i < 420; i++) {
        const x = -skyMargin + r() * SW
        const y = -skyMargin + r() * (gb + skyMargin)
        const rad = 0.25 + r() ** 5 * 1.5
        const fade = clamp(1 - (y - gb * 0.55) / (gb * 0.5))
        const a = (0.3 + r() * 0.7) * fade
        const col = r() > 0.85 ? "#ffd2e4" : r() > 0.8 ? "#d8e2ff" : "#ffffff"
        g.globalAlpha = a
        g.fillStyle = col
        g.beginPath()
        g.arc(x, y, rad, 0, Math.PI * 2)
        g.fill()
        if (rad > 1.1) {
          g.globalAlpha = a * 0.5
          blob(x, y, rad * 6, col === "#ffffff" ? "#ffe6f0" : col, 0.5)
          g.globalAlpha = a * 0.35
          g.fillStyle = "#ffffff"
          g.fillRect(x - rad * 5, y - 0.3, rad * 10, 0.6)
          g.fillRect(x - 0.3, y - rad * 5, 0.6, rad * 10)
        }
      }
      g.globalAlpha = 1
    }

    const renderMoon = () => {
      const mr = L.moonR
      const size = Math.ceil(mr * 16)
      moon.width = Math.round(size * dpr)
      moon.height = Math.round(size * dpr)
      const g = moon.getContext("2d")
      if (!g) return
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      const c = size / 2

      const halo = g.createRadialGradient(c, c, mr * 0.8, c, c, c)
      halo.addColorStop(0, "rgba(255,226,240,0.3)")
      halo.addColorStop(0.18, "rgba(255,190,220,0.12)")
      halo.addColorStop(0.5, "rgba(230,140,200,0.04)")
      halo.addColorStop(1, "rgba(230,140,200,0)")
      g.fillStyle = halo
      g.fillRect(0, 0, size, size)

      const corona = g.createRadialGradient(c, c, mr, c, c, mr * 1.8)
      corona.addColorStop(0, "rgba(255,245,250,0.4)")
      corona.addColorStop(1, "rgba(255,245,250,0)")
      g.fillStyle = corona
      g.beginPath()
      g.arc(c, c, mr * 1.8, 0, Math.PI * 2)
      g.fill()

      g.save()
      g.beginPath()
      g.arc(c, c, mr, 0, Math.PI * 2)
      g.clip()
      const disk = g.createRadialGradient(c - mr * 0.35, c - mr * 0.35, mr * 0.1, c, c, mr)
      disk.addColorStop(0, "#fffbf4")
      disk.addColorStop(0.7, "#fbecea")
      disk.addColorStop(1, "#ecd2d8")
      g.fillStyle = disk
      g.fillRect(c - mr, c - mr, mr * 2, mr * 2)
      // maria
      const r = mulberry32(55)
      const maria: [number, number, number][] = [
        [-0.3, -0.2, 0.32], [0.05, -0.35, 0.22], [0.25, 0.1, 0.28], [-0.1, 0.3, 0.2], [0.42, -0.25, 0.15],
      ]
      for (const [ox, oy, rr] of maria) {
        const mx = c + ox * mr
        const my = c + oy * mr
        const mg = g.createRadialGradient(mx, my, 0, mx, my, rr * mr)
        mg.addColorStop(0, "rgba(190,160,175,0.42)")
        mg.addColorStop(0.7, "rgba(190,160,175,0.25)")
        mg.addColorStop(1, "rgba(190,160,175,0)")
        g.fillStyle = mg
        g.fillRect(mx - rr * mr, my - rr * mr, rr * mr * 2, rr * mr * 2)
      }
      // craters
      for (let i = 0; i < 14; i++) {
        const a = r() * Math.PI * 2
        const dd = Math.sqrt(r()) * mr * 0.85
        const cx = c + Math.cos(a) * dd
        const cy = c + Math.sin(a) * dd
        const cr = mr * (0.03 + r() * 0.06)
        g.beginPath()
        g.arc(cx, cy, cr, 0, Math.PI * 2)
        g.fillStyle = "rgba(180,150,165,0.3)"
        g.fill()
        g.beginPath()
        g.arc(cx - cr * 0.25, cy - cr * 0.25, cr * 0.8, 0, Math.PI * 2)
        g.strokeStyle = "rgba(255,255,255,0.25)"
        g.lineWidth = Math.max(0.5, cr * 0.2)
        g.stroke()
      }
      // limb darkening
      const limb = g.createRadialGradient(c, c, mr * 0.55, c, c, mr)
      limb.addColorStop(0, "rgba(150,110,135,0)")
      limb.addColorStop(1, "rgba(150,110,135,0.35)")
      g.fillStyle = limb
      g.fillRect(c - mr, c - mr, mr * 2, mr * 2)
      g.restore()
    }

    const ensureTreeCache = () => {
      const key = `${L.maxH}|${dpr}`
      if (treeCache && treeCacheKey === key) return treeCache
      const c = treeCache ?? document.createElement("canvas")
      c.width = Math.ceil((cacheBox.x1 - cacheBox.x0) * L.maxH * dpr)
      c.height = Math.ceil((cacheBox.y1 - cacheBox.y0) * L.maxH * dpr)
      const g = c.getContext("2d")
      if (g) {
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.clearRect(0, 0, c.width, c.height)
        const u = L.maxH * dpr
        g.setTransform(u, 0, 0, u, -cacheBox.x0 * u, -cacheBox.y0 * u)
        renderTree(g, tree, 1, L.maxH * dpr)
      }
      treeCache = c
      treeCacheKey = key
      return c
    }

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      W = window.innerWidth
      H = window.innerHeight
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      canvas.style.width = `${W}px`
      canvas.style.height = `${H}px`
      computeLayout()
      renderSky()
      renderMoon()
    }
    resize()
    window.addEventListener("resize", resize)

    const fontTimeout = window.setTimeout(() => {
      fontsReady = true
    }, 2000)
    if (document.fonts?.load) {
      Promise.all([
        document.fonts.load(`64px ${SCRIPT}`),
        document.fonts.load(`italic 500 20px ${SERIF}`),
        document.fonts.load(`500 20px ${SERIF}`),
      ])
        .catch(() => undefined)
        .then(() => {
          fontsReady = true
          resize()
        })
    } else {
      fontsReady = true
    }

    // ── Particles ──
    const spawn = (p: Partial<Particle> & { kind: ParticleKind; x: number; y: number }) => {
      if (particles.length > 500) return
      particles.push({
        vx: 0, vy: 0, life: 1, max: 1, size: 8, sprite: 0, rot: 0, vr: 0, sway: Math.random() * 6.3, grounded: 0,
        ...p,
      })
    }
    const sparkBurst = (x: number, y: number, n: number, speed: number) => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2
        const v = speed * (0.3 + Math.random() * 0.7)
        const life = 0.6 + Math.random() * 0.8
        spawn({
          kind: "spark", x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.3,
          life, max: life, size: 6 + Math.random() * 10, sprite: Math.random() > 0.5 ? GOLD : PINK,
        })
      }
    }
    const heartBurst = (x: number, y: number) => {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4
        const v = 90 + Math.random() * 170
        const life = 1.3 + Math.random() * 0.9
        spawn({
          kind: "heart", x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40,
          life, max: life, size: (9 + Math.random() * 9) * L.k,
          sprite: Math.floor(Math.random() * LEAF_COLORS.length),
          rot: (Math.random() - 0.5) * 0.6, vr: (Math.random() - 0.5) * 2,
        })
      }
      sparkBurst(x, y, 10, 160)
    }

    const updateParticles = (dt: number) => {
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]
        p.life -= dt
        if (p.kind === "spark") {
          p.vy += 260 * dt
          p.vx *= 1 - 1.8 * dt
        } else if (p.kind === "heart") {
          p.vx *= 1 - 2.2 * dt
          p.vy = p.vy * (1 - 2.2 * dt) - 30 * dt
        } else if (p.kind === "soil") {
          // clods of earth: thrown up, fall back and settle on the slope
          if (p.grounded > 0) {
            p.grounded += dt
            p.vx = 0
            p.vy = 0
            if (p.grounded > 1.4) p.life = 0
          } else {
            p.vy += 980 * dt
            p.vx *= 1 - 0.6 * dt
            const gy = surfaceAt(p.x) + 1
            if (p.vy > 0 && p.y >= gy) {
              p.y = gy
              p.grounded = 0.001
            }
          }
        } else if (p.kind === "mote") {
          // pollen-like light lifted by the impact, drifting up slowly
          p.vy = lerp(p.vy, -18, dt * 1.2)
          p.vx = lerp(p.vx, Math.sin(S.clock * 1.3 + p.sway) * 14, dt * 2)
        } else {
          if (p.grounded > 0) {
            p.grounded += dt
            p.vx = 0
            p.vy = 0
            if (p.grounded > 1.6) p.life = 0
          } else {
            p.vy = lerp(p.vy, 38, dt * 0.8)
            p.vx = Math.sin(S.clock * 1.8 + p.sway) * 32
            if (p.y >= hillY(p.x) - 3) p.grounded = 0.001
          }
        }
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.rot += p.vr * dt
        if (p.life <= 0 || p.y > H + 40) particles.splice(i, 1)
      }
    }

    const drawSprite = (sp: Sprite, x: number, y: number, size: number, rot: number, alpha: number) => {
      if (alpha <= 0.002 || size <= 0.1) return
      const c = Math.cos(rot) * dpr
      const s = Math.sin(rot) * dpr
      ctx.setTransform(c, s, -s, c, x * dpr, y * dpr)
      ctx.globalAlpha = Math.min(1, alpha)
      const d = size * sp.scale
      ctx.drawImage(sp.canvas, -d / 2, -d / 2, d, d)
    }
    const resetTransform = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.globalAlpha = 1
    }

    const drawParticles = () => {
      // earth, faintly lit by the heart's glow on the side facing it
      for (const p of particles) {
        if (p.kind !== "soil") continue
        const a = Math.min(1, p.life * 2) * (p.grounded > 0 ? 1 - p.grounded / 1.4 : 1)
        if (a <= 0) continue
        ctx.setTransform(dpr, 0, 0, dpr, p.x * dpr, p.y * dpr)
        ctx.globalAlpha = a
        ctx.beginPath()
        ctx.ellipse(0, 0, p.size, p.size * 0.8, p.rot, 0, Math.PI * 2)
        ctx.fillStyle = "#1c0d16"
        ctx.fill()
        ctx.beginPath()
        ctx.arc(-p.size * 0.25, -p.size * 0.3, p.size * 0.45, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(255,150,190,${0.35 * S.light})`
        ctx.fill()
      }
      ctx.globalCompositeOperation = "lighter"
      for (const p of particles) {
        if (p.kind === "spark") {
          const a = p.life / p.max
          drawSprite(glowSprites[p.sprite], p.x, p.y, p.size * (0.4 + a * 0.6), 0, a)
        } else if (p.kind === "mote") {
          const a = Math.min(1, p.life / p.max * 1.5, (p.max - p.life) * 3) * (0.6 + 0.4 * Math.sin(S.clock * 5 + p.sway))
          drawSprite(glowSprites[p.sprite], p.x, p.y, p.size, 0, a * 0.8)
        }
      }
      ctx.globalCompositeOperation = "source-over"
      for (const p of particles) {
        if (p.kind === "spark" || p.kind === "soil" || p.kind === "mote") continue
        let a: number
        if (p.kind === "heart") a = Math.min(1, (p.life / p.max) * 1.6)
        else a = Math.min(1, p.life, (p.max - p.life) * 2) * (p.grounded > 0 ? 1 - p.grounded / 1.6 : 1)
        drawSprite(heartSprites[p.sprite], p.x, p.y, p.size, p.rot, a)
      }
      resetTransform()
    }

    // ── Landscape ──
    const ridgePath = (ridge: number[], base: number, amp: number) => {
      const x0 = -W * 0.35
      const x1 = W * 1.35
      ctx.beginPath()
      ctx.moveTo(x0, H * 2)
      for (let i = 0; i < ridge.length; i++) {
        ctx.lineTo(lerp(x0, x1, i / (ridge.length - 1)), base - ridge[i] * amp)
      }
      ctx.lineTo(x1, H * 2)
      ctx.closePath()
    }

    const fogBand = (top: number, bottom: number, a: number) => {
      const fg = ctx.createLinearGradient(0, top, 0, bottom)
      fg.addColorStop(0, "rgba(205,95,150,0)")
      fg.addColorStop(1, `rgba(205,95,150,${a})`)
      ctx.fillStyle = fg
      ctx.fillRect(-W * 0.4, top, W * 1.8, bottom - top)
    }

    const nearHillY = (x: number) => {
      const t = x / W
      return L.groundBase - 4 - (0.5 + 0.5 * Math.sin(t * 8.2 + 1.3)) * 20 - Math.sin(t * 19 + 2) * 5
    }

    // How much of the heart's light (steady glow + travelling shock ring)
    // reaches a point of the ground `d` world px from where it landed
    const impactLight = (d: number) => {
      const ad = Math.abs(d)
      let li = S.light * Math.exp(-((ad / (115 * L.k)) ** 2))
      if (S.shockT >= 0 && S.shockT < 1.8) {
        const rw = S.shockT * 320 * L.k
        li += Math.exp(-(((ad - rw) / (26 * L.k)) ** 2)) * clamp(1 - S.shockT / 1.8) * 0.9
      }
      return li
    }

    // Grass on the front hill (world coords, front-layer transform set).
    // Blades bend away from the impact as the shock passes and pick up the
    // heart's pink light, so the fall really happens *in* the landscape.
    const GRASS_X0 = () => -W * 0.15
    const grassPaths = [0, 1, 2, 3]
    const drawGrass = (x0: number, x1: number) => {
      const t = S.clock
      const step = Math.max(2.5, 3.2 / layerAt(DEPTH.front).z)
      const origin = GRASS_X0()
      const start = origin + Math.ceil((x0 - origin) / step) * step
      const lightOn = S.light > 0.005 || (S.shockT >= 0 && S.shockT < 1.8)
      const base = new Path2D()
      const lit = lightOn ? grassPaths.map(() => new Path2D()) : null
      for (let x = start; x <= x1; x += step) {
        const hsh = Math.sin(x * 12.9898) * 43758.5453
        const rnd = hsh - Math.floor(hsh)
        let bh = (4 + rnd * 9) * L.k
        let lean = Math.sin(t * 1.3 + x * 0.012) * 2 + (rnd - 0.5) * 3
        let li = 0
        if (lightOn) {
          const d = x - B.x
          li = impactLight(d)
          if (S.shockT >= 0 && S.shockT < 1.8) {
            const rw = S.shockT * 320 * L.k
            const push = Math.exp(-(((Math.abs(d) - rw) / (20 * L.k)) ** 2)) * clamp(1 - S.shockT / 1.4)
            lean += Math.sign(d) * push * 9 * L.k
            bh *= 1 - push * 0.3
          }
        }
        const y = hillY(x) + 1.5
        const blade = (p: Path2D) => {
          p.moveTo(x - 1.1, y)
          p.quadraticCurveTo(x + lean * 0.4, y - bh * 0.6, x + lean, y - bh)
          p.quadraticCurveTo(x + lean * 0.3 + 0.4, y - bh * 0.5, x + 1.1, y)
        }
        blade(base)
        if (lit && li > 0.05) blade(lit[Math.min(3, Math.floor(li * 4))])
      }
      ctx.fillStyle = "#110714"
      ctx.fill(base)
      if (lit) {
        lit.forEach((p, i) => {
          ctx.fillStyle = `rgba(255,135,180,${0.14 + i * 0.16})`
          ctx.fill(p)
        })
      }
    }

    // Pink light pooled on the slope around the heart, clipped to the ground
    const drawGroundLight = () => {
      const active = S.light > 0.005 || (S.shockT >= 0 && S.shockT < 1.8)
      if (!active) return
      const gx = B.x
      const gy = hillY(B.x)
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(-W * 0.35, H * 2)
      for (let x = -W * 0.35; x <= W * 1.35; x += 10) ctx.lineTo(x, hillY(x))
      ctx.lineTo(W * 1.35, H * 2)
      ctx.closePath()
      ctx.clip()
      ctx.globalCompositeOperation = "lighter"
      ctx.translate(gx, gy)
      ctx.scale(1, 0.26) // seen at a grazing angle: a flat ellipse on the ground
      const R = 170 * L.k
      if (S.light > 0.005) {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R)
        g.addColorStop(0, `rgba(255,120,170,${0.42 * S.light})`)
        g.addColorStop(0.35, `rgba(220,80,140,${0.18 * S.light})`)
        g.addColorStop(1, "rgba(220,80,140,0)")
        ctx.fillStyle = g
        ctx.fillRect(-R, -R, R * 2, R * 2)
      }
      if (S.shockT >= 0 && S.shockT < 1.8) {
        const rw = S.shockT * 320 * L.k
        const band = 34 * L.k
        const outer = rw + band
        const a = clamp(1 - S.shockT / 1.8) * 0.4
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, outer)
        g.addColorStop(clamp((rw - band) / outer), "rgba(255,150,195,0)")
        g.addColorStop(clamp(rw / outer), `rgba(255,150,195,${a})`)
        g.addColorStop(1, "rgba(255,150,195,0)")
        ctx.fillStyle = g
        ctx.fillRect(-outer, -outer, outer * 2, outer * 2)
      }
      ctx.restore()
    }

    const drawLandscape = (dt: number) => {
      const t = S.clock
      const gb = L.groundBase

      // sky
      setLayer(DEPTH.sky)
      ctx.drawImage(sky, -skyMargin, -skyMargin, W + skyMargin * 2, H + skyMargin * 2)

      // twinkling stars
      ctx.globalCompositeOperation = "lighter"
      const ls = layerAt(DEPTH.sky)
      for (const s of twinkles) {
        const a = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * s.sp + s.ph)) ** 3
        drawSprite(glowSprites[WHITE], s.x * W * ls.z + ls.tx, s.y * H * ls.z + ls.ty, s.r, 0, a * 0.8)
      }
      ctx.globalCompositeOperation = "source-over"
      resetTransform()

      // shooting star
      S.shootIn -= dt
      if (S.shootIn <= 0 && !S.shoot) {
        S.shoot = {
          x: W * (0.3 + Math.random() * 0.7), y: H * Math.random() * 0.3,
          vx: -(500 + Math.random() * 400), vy: 180 + Math.random() * 160, life: 0.9,
        }
        S.shootIn = 6 + Math.random() * 8
      }
      if (S.shoot) {
        const sh = S.shoot
        sh.x += sh.vx * dt
        sh.y += sh.vy * dt
        sh.life -= dt
        const a = clamp(sh.life / 0.9) * clamp((0.9 - sh.life) * 6)
        const tx = sh.x - sh.vx * 0.14
        const ty = sh.y - sh.vy * 0.14
        const grad = ctx.createLinearGradient(sh.x, sh.y, tx, ty)
        grad.addColorStop(0, `rgba(255,240,248,${a})`)
        grad.addColorStop(1, "rgba(255,180,210,0)")
        ctx.strokeStyle = grad
        ctx.lineWidth = 1.6
        ctx.lineCap = "round"
        ctx.beginPath()
        ctx.moveTo(sh.x, sh.y)
        ctx.lineTo(tx, ty)
        ctx.stroke()
        if (sh.life <= 0) S.shoot = null
      }

      // moon
      setLayer(DEPTH.moon)
      const ms = moon.width / dpr
      ctx.drawImage(moon, L.moonX - ms / 2, L.moonY - ms / 2, ms, ms)

      // drifting clouds
      setLayer(DEPTH.clouds)
      for (const c of clouds) {
        c.x += (c.sp * dt) / W
        if (c.x > 1.35) c.x = -0.45
        const cw = 520 * c.s * L.k * 1.4
        const ch = 160 * c.s * L.k * 1.4
        ctx.globalAlpha = c.a
        ctx.drawImage(cloudSprites[c.sprite], c.x * W - cw / 2, c.y * H - ch / 2, cw, ch)
      }
      ctx.globalAlpha = 1

      // far mountains (hazy)
      setLayer(DEPTH.far)
      const farBase = gb - H * 0.05
      const farAmp = H * 0.24
      ridgePath(farRidge, farBase, farAmp)
      const fgr = ctx.createLinearGradient(0, farBase - farAmp, 0, farBase)
      fgr.addColorStop(0, "#3a1b4f")
      fgr.addColorStop(1, "#5a2759")
      ctx.fillStyle = fgr
      ctx.fill()
      ctx.strokeStyle = "rgba(255,180,215,0.14)"
      ctx.lineWidth = 1
      ctx.stroke()
      fogBand(farBase - farAmp * 0.45, farBase + 4, 0.3)

      // bokeh lights floating in the air
      ctx.globalCompositeOperation = "lighter"
      const lb = layerAt(DEPTH.bokeh)
      for (const b of bokeh) {
        b.y -= (b.sp * dt) / H
        if (b.y < -0.15) {
          b.y = 1.1
          b.x = Math.random()
        }
        const x = b.x * W + Math.sin(t * 0.25 + b.ph) * 30
        drawSprite(glowSprites[b.c], x * lb.z + lb.tx, b.y * H * lb.z + lb.ty, b.r * L.k * lb.z, 0, b.a * (0.6 + 0.4 * Math.sin(t * 0.7 + b.ph)))
      }
      ctx.globalCompositeOperation = "source-over"
      ctx.globalAlpha = 1

      // middle range
      setLayer(DEPTH.mid)
      const midBase = gb - H * 0.015
      const midAmp = H * 0.13
      ridgePath(midRidge, midBase, midAmp)
      const mgr = ctx.createLinearGradient(0, midBase - midAmp, 0, midBase)
      mgr.addColorStop(0, "#26112f")
      mgr.addColorStop(1, "#3b1840")
      ctx.fillStyle = mgr
      ctx.fill()
      ctx.strokeStyle = "rgba(255,170,210,0.1)"
      ctx.stroke()
      fogBand(midBase - midAmp * 0.4, midBase + 4, 0.24)

      // near rolling hills with a tree line
      setLayer(DEPTH.near)
      ctx.beginPath()
      ctx.moveTo(-W * 0.35, H * 2)
      for (let x = -W * 0.35; x <= W * 1.35; x += 8) ctx.lineTo(x, nearHillY(x))
      ctx.lineTo(W * 1.35, H * 2)
      ctx.closePath()
      for (const tr of nearTrees) {
        const x = tr.x * W
        const y = nearHillY(x) + 3
        const h = tr.h * L.k
        if (tr.pine) {
          for (let j = 0; j < 3; j++) {
            const w = h * (0.42 - j * 0.1)
            const yy = y - h * (0.18 + j * 0.27)
            ctx.moveTo(x - w, yy)
            ctx.lineTo(x, yy - h * 0.45)
            ctx.lineTo(x + w, yy)
            ctx.closePath()
          }
          ctx.rect(x - h * 0.04, y - h * 0.2, h * 0.08, h * 0.2)
        } else {
          ctx.moveTo(x + h * 0.32, y - h * 0.62)
          ctx.arc(x, y - h * 0.62, h * 0.32, 0, Math.PI * 2)
          ctx.moveTo(x + h * 0.22, y - h * 0.82)
          ctx.arc(x + h * 0.1, y - h * 0.82, h * 0.22, 0, Math.PI * 2)
          ctx.rect(x - h * 0.04, y - h * 0.4, h * 0.08, h * 0.4)
        }
      }
      ctx.fillStyle = "#1b0c22"
      ctx.fill()
      fogBand(gb - 40, gb + 10, 0.14)

      // front hill with grass and tiny glowing flowers
      const lf = setLayer(DEPTH.front)
      const edge = gb + 28
      ctx.beginPath()
      ctx.moveTo(-W * 0.35, H * 2)
      for (let x = -W * 0.35; x <= W * 1.35; x += 10) ctx.lineTo(x, hillY(x))
      ctx.lineTo(W * 1.35, H * 2)
      ctx.closePath()
      const hgr = ctx.createLinearGradient(0, gb - 10, 0, H)
      hgr.addColorStop(0, "#110714")
      hgr.addColorStop(1, "#050207")
      ctx.fillStyle = hgr
      ctx.fill()

      drawGroundLight()
      drawGrass(-W * 0.15, W * 1.2)

      ctx.beginPath()
      ctx.moveTo(-W * 0.35, hillY(-W * 0.35))
      for (let x = -W * 0.35; x <= W * 1.35; x += 10) ctx.lineTo(x, hillY(x) - 0.5)
      ctx.strokeStyle = "rgba(255,150,195,0.16)"
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.globalCompositeOperation = "lighter"
      for (const fl of flowers) {
        const x = fl.x * W
        const y = hillY(x) - 3
        const a = 0.45 + 0.35 * Math.sin(t * 1.4 + fl.ph)
        drawSprite(glowSprites[fl.c], x * lf.z + lf.tx, y * lf.z + lf.ty, 9 * L.k * lf.z, 0, a)
      }
      ctx.globalCompositeOperation = "source-over"
      resetTransform()
    }

    const drawFireflies = (strength: number) => {
      const t = S.clock
      const l = layerAt(DEPTH.front)
      ctx.globalCompositeOperation = "lighter"
      for (const f of fireflies) {
        const x = f.x * W + Math.sin(t * 0.3 * f.sp + f.ph) * 50
        const y = hillY(x) - 18 - (0.5 + 0.5 * Math.sin(t * 0.45 * f.sp + f.ph * 2)) * H * 0.16 * (0.4 + f.h)
        const a = (0.25 + 0.75 * Math.max(0, Math.sin(t * 1.6 * f.sp + f.ph)) ** 2) * strength
        drawSprite(glowSprites[GOLD], x * l.z + l.tx, y * l.z + l.ty, 16 * L.k * l.z, 0, a)
      }
      ctx.globalCompositeOperation = "source-over"
      resetTransform()
    }

    const drawTree = (baseX: number, baseY: number, U: number, p: number) => {
      if (p >= 1) {
        const c = ensureTreeCache()
        ctx.drawImage(
          c,
          baseX + cacheBox.x0 * U, baseY + cacheBox.y0 * U,
          (cacheBox.x1 - cacheBox.x0) * U, (cacheBox.y1 - cacheBox.y0) * U,
        )
      } else {
        const growTips: GrowTip[] = []
        ctx.setTransform(dpr * U, 0, 0, dpr * U, dpr * baseX, dpr * baseY)
        renderTree(ctx, tree, p, U * dpr, growTips)
        resetTransform()
        // each growing shoot carries a small bud of light
        growTips.sort((a, b) => b.s - a.s)
        ctx.globalCompositeOperation = "lighter"
        for (let i = 0; i < Math.min(48, growTips.length); i++) {
          const g = growTips[i]
          const size = clamp(g.s * U * 7, 5, 22) * (0.85 + 0.15 * Math.sin(S.clock * 6 + i))
          drawSprite(glowSprites[i % 3 === 0 ? GOLD : PINK], baseX + g.x * U, baseY + g.y * U, size, 0, 0.75)
        }
        ctx.globalCompositeOperation = "source-over"
        resetTransform()
      }
      // the heart buried at the foot still lights the trunk from below
      if (S.light > 0.01) {
        const r = 0.22 * U
        const g = ctx.createRadialGradient(baseX, baseY, 0, baseX, baseY, r)
        g.addColorStop(0, `rgba(255,120,170,${0.3 * S.light})`)
        g.addColorStop(1, "rgba(255,120,170,0)")
        ctx.globalCompositeOperation = "lighter"
        ctx.fillStyle = g
        ctx.fillRect(baseX - r, baseY - r, r * 2, r * 2)
        ctx.globalCompositeOperation = "source-over"
      }
    }

    const drawLeaves = (baseX: number, baseY: number, U: number, bloom: number | null, sway: number) => {
      const t = S.clock
      for (const lf of leaves) {
        let sc = 1
        if (bloom !== null) {
          const lt = clamp((bloom - lf.bloomAt) / 0.15)
          if (lt <= 0) continue
          sc = easeOutBack(lt)
          if (!lf.popped) {
            lf.popped = true
            const life = 0.5 + Math.random() * 0.4
            spawn({
              kind: "spark", x: baseX + lf.x * U, y: baseY + lf.y * U, vx: (Math.random() - 0.5) * 40,
              vy: -20 - Math.random() * 30, life, max: life, size: 14 * L.k, sprite: Math.random() > 0.4 ? PINK : GOLD,
            })
          }
        }
        const amp = sway * (0.5 - lf.y * 0.8)
        const dx = Math.sin(t * 1.4 + lf.phase) * 0.005 * amp
        const dy = Math.sin(t * 1.1 + lf.phase * 1.7) * 0.0025 * amp
        const rot = lf.angle + Math.sin(t * 1.2 + lf.phase) * 0.12 * amp
        drawSprite(heartSprites[lf.color], baseX + (lf.x + dx) * U, baseY + (lf.y + dy) * U, lf.size * U * sc, rot, 1)
      }
      resetTransform()
    }

    // The heart hits the ground: earth is thrown up, light motes lift off,
    // the grass is pushed by a ring of light travelling over the slope
    const plantImpact = (x: number, y: number) => {
      const k = L.k
      S.shockT = 0
      S.shake = 1
      S.light = 1
      for (let i = 0; i < 26; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.3
        const v = (140 + Math.random() * 300) * k
        spawn({
          kind: "soil", x: x + (Math.random() - 0.5) * 8 * k, y: y - 2, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
          life: 3, max: 3, size: (1.2 + Math.random() * 2.3) * k * 1.3, rot: Math.random() * 3,
        })
      }
      for (let i = 0; i < 16; i++) {
        const life = 2 + Math.random() * 2
        spawn({
          kind: "mote", x: x + (Math.random() - 0.5) * 36 * k, y: y - Math.random() * 10 * k,
          vx: (Math.random() - 0.5) * 50, vy: -(30 + Math.random() * 80), life, max: life,
          size: (6 + Math.random() * 9) * k, sprite: Math.random() > 0.4 ? PINK : GOLD,
        })
      }
      sparkBurst(x, y - 4, 10, 200)
    }

    // Soft streak of light behind the falling heart
    const drawTrail = (x: number, y: number, size: number, v: number) => {
      const len = Math.min(160, v * 0.085) * L.k
      if (len < 2) return
      const g = ctx.createLinearGradient(x, y, x, y - len)
      g.addColorStop(0, "rgba(255,110,160,0.55)")
      g.addColorStop(1, "rgba(255,110,160,0)")
      ctx.save()
      ctx.globalCompositeOperation = "lighter"
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.moveTo(x - size * 0.32, y - size * 0.2)
      ctx.quadraticCurveTo(x, y - len * 0.4, x, y - len)
      ctx.quadraticCurveTo(x, y - len * 0.4, x + size * 0.32, y - size * 0.2)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }

    const drawBaseGlow = (x: number, y: number, alpha: number) => {
      if (alpha <= 0.01) return
      const r = 140 * L.k
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, `rgba(255,170,205,${0.4 * alpha})`)
      g.addColorStop(1, "rgba(255,170,205,0)")
      ctx.fillStyle = g
      ctx.fillRect(x - r, y - r, r * 2, r * 2)
    }

    const fillSpaced = (text: string, cx: number, y: number, spacing: number) => {
      const chars = Array.from(text)
      const widths = chars.map((c) => ctx.measureText(c).width)
      const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1)
      let x = cx - total / 2
      ctx.textAlign = "left"
      chars.forEach((c, i) => {
        ctx.fillText(c, x, y)
        x += widths[i] + spacing
      })
    }

    const introHeartY = () => H * 0.5 + 50 * L.k

    const drawIntroText = (alpha: number) => {
      if (alpha <= 0) return
      const k = L.k
      const cy = H * 0.5
      const rise = (1 - alpha) * 14
      ctx.save()
      ctx.textBaseline = "alphabetic"

      // FELIZ SAN VALENTÍN
      ctx.globalAlpha = alpha * 0.85
      ctx.fillStyle = "#ffd3e0"
      ctx.font = `500 ${Math.round(17 * k + 4)}px ${SERIF}`
      fillSpaced(TITULO.toUpperCase(), W / 2, cy - 190 * k + rise, (17 * k + 4) * 0.34)

      // thin ornament
      const ow = 70 * k
      const oy = cy - 172 * k + rise
      const og = ctx.createLinearGradient(W / 2 - ow, 0, W / 2 + ow, 0)
      og.addColorStop(0, "rgba(255,180,210,0)")
      og.addColorStop(0.5, "rgba(255,180,210,0.7)")
      og.addColorStop(1, "rgba(255,180,210,0)")
      ctx.fillStyle = og
      ctx.fillRect(W / 2 - ow, oy, ow * 2, 1)

      // Nieves
      ctx.globalAlpha = alpha
      const nfs = Math.round(112 * k)
      ctx.font = `${nfs}px ${SCRIPT}`
      ctx.textAlign = "center"
      const ng = ctx.createLinearGradient(W / 2 - nfs * 1.6, 0, W / 2 + nfs * 1.6, 0)
      ng.addColorStop(0, "#ffc2d4")
      ng.addColorStop(0.5, "#ff5c8a")
      ng.addColorStop(1, "#ffcba4")
      ctx.shadowColor = "rgba(255,77,130,0.65)"
      ctx.shadowBlur = 26 * dpr
      ctx.fillStyle = ng
      ctx.fillText(NOMBRE, W / 2, cy - 72 * k + rise)
      ctx.restore()
    }

    const drawIntroHeart = (alpha: number) => {
      const t = S.clock
      const beat1 = Math.max(0, Math.sin(t * 4)) ** 3
      const beat2 = Math.max(0, Math.sin(t * 4 + 0.8)) ** 5
      const s = 72 * L.k * (1 + beat1 * 0.08 + beat2 * 0.04) * (0.85 + 0.15 * alpha)
      const hy = introHeartY()
      ctx.save()
      ctx.globalAlpha = alpha
      // halo rings
      for (let i = 0; i < 2; i++) {
        const rp = ((t * 4) / (Math.PI * 2) + i * 0.5) % 1
        ctx.save()
        ctx.translate(W / 2, hy + s * (1 + rp * 0.9) * 0.25)
        heartPath(ctx, s * (1 + rp * 0.9))
        ctx.strokeStyle = `rgba(255,120,165,${(1 - rp) ** 2 * 0.45 * alpha})`
        ctx.lineWidth = 1.5
        ctx.stroke()
        ctx.restore()
      }
      drawHeartVector(ctx, W / 2, hy, s, "#ff2d55", 38 + beat1 * 20, dpr)
      ctx.restore()
    }

    const drawHint = (text: string, y: number, alpha: number) => {
      if (alpha <= 0) return
      ctx.save()
      ctx.globalAlpha = alpha * (0.45 + 0.25 * Math.sin(S.clock * 2.2))
      ctx.fillStyle = "#ffd3e0"
      ctx.font = `italic 500 ${Math.round(Math.max(14, 17 * L.k))}px ${SERIF}`
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText(text, W / 2, y)
      ctx.restore()
    }

    const drawPoem = () => {
      const pt = S.poemT
      ctx.save()
      ctx.textAlign = "left"
      ctx.textBaseline = "alphabetic"
      ctx.shadowColor = "rgba(255,90,140,0.5)"
      ctx.shadowBlur = 12 * dpr
      L.poem.forEach((line, li) => {
        if (!line.text) return
        const times = POEM_SCHEDULE.sched[li]
        if (!times || times.length === 0 || pt < times[0]) return
        ctx.font = line.font
        if (line.script) {
          const g = ctx.createLinearGradient(line.x, 0, line.x + line.width, 0)
          g.addColorStop(0, "#ff8fab")
          g.addColorStop(0.6, "#ff4d6d")
          g.addColorStop(1, "#ffcba4")
          ctx.fillStyle = g
        } else {
          ctx.fillStyle = "#ffe9f0"
        }
        if (pt >= times[times.length - 1] + CHAR_FADE) {
          ctx.globalAlpha = 1
          ctx.fillText(line.text, line.x, line.y)
        } else {
          for (let j = 0; j < line.chars.length; j++) {
            const a = clamp((pt - times[j]) / CHAR_FADE)
            if (a <= 0) break
            ctx.globalAlpha = a
            ctx.fillText(line.chars[j], line.x + line.charX[j], line.y + (1 - easeOutCubic(a)) * 8)
          }
        }
      })
      ctx.restore()

      const endA = clamp((pt - POEM_SCHEDULE.total) / 0.7)
      if (endA > 0) {
        const pulse = 1 + Math.sin(S.clock * 2.5) * 0.1
        const hx = L.wide ? L.poemX + 14 * L.k : W / 2
        const hy = L.poemEndY + 22 * L.k
        ctx.save()
        ctx.globalAlpha = endA
        drawHeartVector(ctx, hx, hy, 14 * L.k * pulse, "#ff2d55", 16, dpr)
        ctx.restore()
      }

      const sigDone = drawSignature(pt - POEM_SCHEDULE.total - 0.5)
      drawHint("toca la pantalla", H - Math.max(22, (H - L.groundBase) * 0.45), clamp(sigDone * 1.5 - 0.5))
    }

    // Handwritten signature under the heart: revealed left to right as if
    // a pen of light were writing it, then underlined with a flourish.
    // Returns how far along it is (0..1).
    const drawSignature = (st: number) => {
      if (st <= 0) return 0
      const WRITE = 1.6
      const u = clamp(st / WRITE)
      const rev = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2
      const { sigX: x, sigY: y, sigW: w, sigFs: fs } = L
      const pad = fs * 0.6
      const grad = ctx.createLinearGradient(x, 0, x + w, 0)
      grad.addColorStop(0, "#ffd6e0")
      grad.addColorStop(0.5, "#ff9ab5")
      grad.addColorStop(1, "#ffcba4")

      ctx.save()
      ctx.beginPath()
      ctx.rect(x - pad, y - fs * 1.3, (w + pad * 2) * rev, fs * 2)
      ctx.clip()
      ctx.font = `${fs}px ${SCRIPT}`
      ctx.textAlign = "left"
      ctx.textBaseline = "alphabetic"
      ctx.shadowColor = "rgba(255,90,140,0.55)"
      ctx.shadowBlur = 14 * dpr
      ctx.fillStyle = grad
      ctx.fillText(FIRMA, x, y)
      ctx.restore()

      // flourish under the name
      const fu = clamp((st - WRITE * 0.85) / 1.1)
      if (fu > 0) {
        const fl = w * 1.1
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(x + w * 0.04, y + fs * 0.3)
        ctx.bezierCurveTo(x + w * 0.35, y + fs * 0.48, x + w * 0.75, y + fs * 0.12, x + w * 1.03, y + fs * 0.2)
        ctx.setLineDash([fl, fl])
        ctx.lineDashOffset = fl * (1 - easeOutCubic(fu))
        ctx.strokeStyle = grad
        ctx.globalAlpha = 0.75
        ctx.lineWidth = Math.max(1, fs * 0.045)
        ctx.lineCap = "round"
        ctx.shadowColor = "rgba(255,90,140,0.5)"
        ctx.shadowBlur = 8 * dpr
        ctx.stroke()
        ctx.restore()
      }

      // the glowing nib at the writing edge
      if (u < 1) {
        ctx.globalCompositeOperation = "lighter"
        const nx = x - pad + (w + pad * 2) * rev
        const ny = y - fs * 0.3 + Math.sin(st * 13) * fs * 0.18
        drawSprite(glowSprites[GOLD], nx, ny, fs * 0.9, 0, 0.9 * clamp(st * 3) * clamp((1 - u) * 6))
        ctx.globalCompositeOperation = "source-over"
        resetTransform()
      }
      return clamp((st - WRITE * 0.85) / 1.1)
    }

    // ── Input ──
    const start = () => {
      if (S.phase !== "intro") return
      S.phase = "seed"
      S.seedT = 0
      S.seedY = introHeartY()
      S.seedV = 0
      sparkBurst(W / 2, S.seedY, 26, 260)
    }
    const onPointerDown = (e: PointerEvent) => {
      if (S.phase === "intro") {
        start()
        return
      }
      if (S.phase === "poem" || S.phase === "moving") heartBurst(e.clientX, e.clientY)
      else sparkBurst(e.clientX, e.clientY, 12, 140)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") start()
    }
    canvas.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("keydown", onKeyDown)

    // ── Main loop ──
    let last = performance.now()
    let raf = 0

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      S.clock += dt

      // camera: zoomed in on the tree until it has bloomed, then a slow dolly back
      if (S.phase === "moving") {
        S.moveT += dt / 1.8
        if (S.moveT >= 1) {
          S.moveT = 1
          S.phase = "poem"
          S.poemT = 0
        }
      }
      const e = S.phase === "poem" ? 1 : S.phase === "moving" ? easeInOutCubic(S.moveT) : 0
      cam.z = Z0 ** (1 - e)
      cam.x = lerp(P0.x, B.x, e)
      cam.y = lerp(P0.y, B.y, e)
      // a small jolt when the heart hits the ground
      if (S.shake > 0) {
        cam.x += Math.sin(S.clock * 53) * S.shake * 1.5 * L.k
        cam.y += Math.sin(S.clock * 71) * S.shake * 3 * L.k
        S.shake = Math.max(0, S.shake - dt * 3.5)
      }
      if (S.shockT >= 0) S.shockT += dt

      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = "source-over"
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      drawLandscape(dt)
      resetTransform()

      const k = L.k
      // tree base and scale as seen through the camera
      const treeL = layerAt(DEPTH.front)
      const bx = B.x * treeL.z + treeL.tx
      const by = B.y * treeL.z + treeL.ty
      const U = L.maxH * L.treeS * treeL.z

      switch (S.phase) {
        case "intro": {
          if (fontsReady) S.introT += dt
          const a = easeOutCubic(clamp((S.introT - 0.15) / 1.4))
          drawFireflies(0.5 * a)
          drawIntroText(a)
          drawIntroHeart(a)
          drawHint("toca el corazón", introHeartY() + 95 * k, clamp((S.introT - 1.2) / 1))
          break
        }

        case "seed": {
          S.seedT += dt
          drawFireflies(0.5)
          drawIntroText(1 - clamp(S.seedT / 0.5))
          const shrink = easeInOutCubic(clamp(S.seedT / 0.45))
          const size = lerp(72 * k, 13 * k, shrink)
          const ground = surfaceAt(bx)
          let stretch = 1
          if (S.seedT > 0.45) {
            S.seedV += 2400 * dt
            S.seedY += S.seedV * dt
            stretch = 1 + Math.min(0.4, S.seedV / 3600)
            // the ground brightens as the heart approaches it
            S.light = clamp(1 - (ground - S.seedY) / (H * 0.55)) ** 2 * 0.75
            if (Math.random() < 0.25) {
              spawn({
                kind: "spark", x: bx + (Math.random() - 0.5) * 4, y: S.seedY - size * 0.4,
                vx: (Math.random() - 0.5) * 20, vy: -20, life: 0.35, max: 0.35, size: 7 * k,
                sprite: Math.random() > 0.5 ? PINK : GOLD,
              })
            }
          }
          // impact when the tip of the heart digs into the soil
          if (S.seedY >= ground - size * 0.35) {
            S.seedY = ground - size * 0.35
            S.phase = "impact"
            S.impactT = 0
            plantImpact(bx, ground)
          }
          if (S.seedV > 0) drawTrail(bx, S.seedY, size, S.seedV)
          drawParticles()
          ctx.save()
          ctx.translate(bx, S.seedY)
          ctx.scale(1 / Math.sqrt(stretch), stretch)
          drawHeartVector(ctx, 0, 0, size, "#ff2d55", 30, dpr)
          ctx.restore()
          break
        }

        case "impact": {
          S.impactT += dt
          const it = S.impactT
          drawFireflies(clamp(0.5 + it))
          S.light = it < 0.1 ? 1 : lerp(1, 0.55, easeOutCubic(clamp((it - 0.1) / 0.9)))
          const ground = surfaceAt(bx)
          drawBaseGlow(bx, ground, S.light)
          drawParticles()

          // the heart squashes on contact, then sinks into the earth: the
          // ground hides it and the grass in front overlaps it
          const s = 13 * k
          const sinkP = clamp((it - 0.15) / 0.8) ** 2
          if (sinkP < 1) {
            const squash = Math.exp(-it * 9) * Math.cos(it * 30)
            ctx.save()
            ctx.beginPath()
            ctx.moveTo(bx - s * 3, -10)
            ctx.lineTo(bx + s * 3, -10)
            for (let sx = bx + s * 3; sx >= bx - s * 3; sx -= 3) ctx.lineTo(sx, surfaceAt(sx) + 1)
            ctx.closePath()
            ctx.clip()
            ctx.translate(bx, ground - s * 0.35 + sinkP * s * 1.4)
            ctx.scale(1 + squash * 0.28, 1 - squash * 0.28)
            drawHeartVector(ctx, 0, 0, s, "#ff2d55", 30 * (1 - sinkP * 0.6), dpr)
            ctx.restore()
            const half = (s * 1.4) / treeL.z
            setLayer(DEPTH.front)
            drawGrass(B.x - half, B.x + half)
            resetTransform()
          }
          if (it > 1.1) {
            S.phase = "growing"
            S.growT = 0
          }
          break
        }

        case "growing": {
          S.growT += dt
          const p = clamp(S.growT / 3.3)
          S.light = lerp(0.55, 0.16, p)
          drawFireflies(1)
          drawBaseGlow(bx, by, S.light)
          drawTree(bx, by, U, 1 - (1 - p) ** 1.5)
          drawParticles()
          if (p >= 1) {
            S.phase = "blooming"
            S.bloomT = 0
          }
          break
        }

        case "blooming": {
          S.bloomT += dt / 2.1
          S.light = lerp(S.light, 0.13, dt)
          drawFireflies(1)
          drawBaseGlow(bx, by, S.light)
          drawTree(bx, by, U, 1)
          drawLeaves(bx, by, U, S.bloomT, clamp(S.bloomT - 0.5))
          drawParticles()
          if (S.bloomT >= 1.05) {
            S.phase = "moving"
            S.moveT = 0
          }
          break
        }

        case "moving":
        case "poem": {
          if (S.phase === "poem") S.poemT += dt
          S.light = lerp(S.light, 0.13, dt)
          drawFireflies(1)
          drawBaseGlow(bx, by, S.light)
          drawTree(bx, by, U, 1)
          drawLeaves(bx, by, U, null, 1)

          // hearts drifting down from the tree
          if (S.phase === "poem") {
            S.petalAcc += dt * 2.2
            while (S.petalAcc >= 1) {
              S.petalAcc -= 1
              const lf = leaves[Math.floor(Math.random() * leaves.length)]
              spawn({
                kind: "petal", x: bx + lf.x * U, y: by + lf.y * U, vy: 10, life: 12, max: 12,
                size: lf.size * U * 0.85, sprite: lf.color, rot: lf.angle, vr: (Math.random() - 0.5) * 1.5,
              })
            }
          }
          drawParticles()
          if (S.phase === "poem") drawPoem()
          break
        }
      }

      updateParticles(dt)
      raf = requestAnimationFrame(frame)
    }

    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(fontTimeout)
      window.removeEventListener("resize", resize)
      window.removeEventListener("keydown", onKeyDown)
      canvas.removeEventListener("pointerdown", onPointerDown)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-label={`${TITULO} ${NOMBRE}`}
      style={{
        position: "fixed",
        inset: 0,
        display: "block",
        width: "100vw",
        height: "100vh",
        cursor: "pointer",
        touchAction: "manipulation",
        background: "#07040f",
      }}
    />
  )
}
