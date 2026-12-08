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
// ============================================================

type Phase = "intro" | "seed" | "impact" | "growing" | "blooming" | "moving" | "poem"

interface Vec {
  x: number
  y: number
}

interface Furrow {
  f: number
  ph: number
  fr: number
}

interface Knot {
  t: number
  f: number
  r: number
}

// The tree is built once in "unit" space: base at (0,0), up is -y,
// a height of ~1 unit. It is scaled to pixels when drawn.
interface Branch {
  pts: Vec[]
  w0: number
  w1: number
  t0: number
  t1: number
  flare: boolean
  furrows: Furrow[]
  knots: Knot[]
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

type ParticleKind = "spark" | "heart" | "petal"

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

// Night-tinted bark, lit by the moon from the upper right
const BARK = {
  dark: "#0d0807",
  base: "#1b1310",
  mid: "#2f241f",
  light: "#4a3a31",
  high: "#6b5647",
  twig: "#3b2d26",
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
function buildTree(seed: number): Tree {
  const r = mulberry32(seed)
  const rand = (a: number, b: number) => a + r() * (b - a)
  const branches: Branch[] = []
  const tips: Tip[] = []

  const barkDetail = (width: number) => {
    const furrows: Furrow[] = []
    if (width > 0.007) {
      const n = clamp(Math.round(width * 190), 2, 9)
      for (let i = 0; i < n; i++) {
        furrows.push({ f: -0.82 + (1.64 * (i + 0.5)) / n + rand(-0.07, 0.07), ph: rand(0, 6.3), fr: rand(0.6, 1.4) })
      }
    }
    const knots: Knot[] = []
    if (width > 0.011 && r() < 0.75) {
      const n = r() < 0.4 ? 2 : 1
      for (let i = 0; i < n; i++) knots.push({ t: rand(0.2, 0.85), f: rand(-0.45, 0.45), r: rand(0.6, 1.1) })
    }
    return { furrows, knots }
  }

  // Roots, spread to both sides of the trunk, growing first
  for (let i = 0; i < 7; i++) {
    const side = i % 2 === 0 ? 1 : -1
    const ra = rand(0.1, 0.9)
    const rl = rand(0.04, 0.11)
    const sx = rand(-0.008, 0.008)
    const cx = side * Math.cos(ra) * rl * 0.6
    const cy = Math.sin(ra) * rl * 0.2 + 0.004
    const ex = side * Math.cos(ra) * rl * 1.1
    const ey = Math.sin(ra) * rl * 0.25 + 0.01
    const pts: Vec[] = []
    for (let j = 0; j <= 8; j++) {
      const t = j / 8
      pts.push({
        x: (1 - t) ** 2 * sx + 2 * t * (1 - t) * cx + t * t * ex,
        y: 2 * t * (1 - t) * cy + t * t * ey,
      })
    }
    branches.push({ pts, w0: rand(0.008, 0.016), w1: 0.0015, t0: 0, t1: 0.12, flare: false, furrows: [], knots: [] })
  }

  const grow = (x: number, y: number, angle: number, len: number, width: number, depth: number, t0: number, flare = false) => {
    if (depth <= 0 || len < 0.006) return
    const segs = Math.max(6, Math.round(len * 90))
    const pts: Vec[] = [{ x, y }]
    let a = angle
    let cx = x
    let cy = y
    const step = len / segs
    for (let i = 1; i <= segs; i++) {
      a += rand(-0.06, 0.06) * (1 + (7 - depth) * 0.15)
      a += (-Math.PI / 2 - a) * 0.006 // reach gently for the light
      cx += Math.cos(a) * step
      cy += Math.sin(a) * step
      pts.push({ x: cx, y: cy })
    }
    const dur = 0.05 + len * 1.1
    const t1 = t0 + dur
    const w1 = width * 0.58
    branches.push({ pts, w0: width, w1, t0, t1, flare, ...barkDetail(width) })

    const end = pts[pts.length - 1]
    if (depth <= 2) tips.push({ x: end.x, y: end.y, t: t1 })
    if (depth === 2) {
      const m = pts[Math.floor(pts.length * 0.5)]
      tips.push({ x: m.x, y: m.y, t: t0 + dur * 0.5 })
    }
    if (depth <= 1) return

    const n = depth > 2 ? Math.floor(rand(2, 4)) : Math.floor(rand(1, 3))
    for (let b = 0; b < n; b++) {
      const spread = rand(0.25, 0.85) * (b % 2 === 0 ? 1 : -1)
      grow(
        end.x, end.y,
        a + spread + rand(-0.12, 0.12),
        len * rand(0.5, 0.72),
        // the first child carries on the parent's thickness, so no blunt ends
        b === 0 ? w1 * 0.98 : Math.min(w1, width * rand(0.5, 0.62)),
        depth - 1,
        t1 + b * 0.025,
      )
    }

    const sideBranch = (from: number, to: number, spreadMin: number, spreadMax: number, lenMin: number, lenMax: number, wMul: number, dDepth: number) => {
      const idx = Math.floor(pts.length * rand(from, to))
      const p = pts[idx]
      const dir = rand(0, 1) > 0.5 ? 1 : -1
      grow(
        p.x, p.y,
        a + rand(spreadMin, spreadMax) * dir,
        len * rand(lenMin, lenMax),
        width * wMul,
        depth - dDepth,
        t0 + dur * (idx / segs) + 0.02,
      )
    }
    if (depth > 3) sideBranch(0.35, 0.55, 0.5, 1.1, 0.28, 0.42, 0.35, 2)
    if (depth > 4) sideBranch(0.15, 0.35, 0.6, 1.3, 0.2, 0.35, 0.3, 3)
  }

  grow(0, 0, -Math.PI / 2 + rand(-0.04, 0.04), 0.38, 0.045, 7, 0.06, true)

  // Normalise growth timeline to 0..1
  let maxT = 0
  for (const b of branches) maxT = Math.max(maxT, b.t1)
  for (const b of branches) {
    b.t0 /= maxT
    b.t1 /= maxT
  }
  for (const tp of tips) tp.t /= maxT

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

// ── Bark rendering ──
interface BranchGeo {
  c: Vec[]
  n: Vec[]
  hw: number[]
  side: number
  dir: Vec
}

// Centre line, normals and half-widths of a (possibly half-grown) branch
function branchGeometry(b: Branch, local: number): BranchGeo | null {
  const pts = b.pts
  const last = pts.length - 1
  const f = local * last
  const k = Math.floor(f)
  const c = pts.slice(0, k + 1)
  if (k < last) {
    const a = pts[k]
    const d = pts[k + 1]
    const fr = f - k
    c.push({ x: a.x + (d.x - a.x) * fr, y: a.y + (d.y - a.y) * fr })
  }
  if (c.length < 2) return null
  const n: Vec[] = []
  const hw: number[] = []
  for (let i = 0; i < c.length; i++) {
    const prev = c[Math.max(i - 1, 0)]
    const next = c[Math.min(i + 1, c.length - 1)]
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    const len = Math.hypot(dx, dy) || 1
    n.push({ x: -dy / len, y: dx / len })
    const t = (i / (c.length - 1)) * local
    let w = b.w0 + (b.w1 - b.w0) * t
    if (b.flare) w *= 1 + 0.75 * Math.exp(-t * 16)
    hw.push(w * 0.5)
  }
  const ex = c[c.length - 1].x - c[0].x
  const ey = c[c.length - 1].y - c[0].y
  const el = Math.hypot(ex, ey) || 1
  // which side of the branch faces the moon
  const side = -ey * LIGHT_DIR.x + ex * LIGHT_DIR.y >= 0 ? 1 : -1
  return { c, n, hw, side, dir: { x: ex / el, y: ey / el } }
}

// Strip of the branch between two signed fractions of its half-width
function bandPath(ctx: CanvasRenderingContext2D, g: BranchGeo, fa: number, fb: number) {
  const { c, n, hw, side } = g
  ctx.beginPath()
  for (let i = 0; i < c.length; i++) {
    const o = hw[i] * fa * side
    const x = c[i].x + n[i].x * o
    const y = c[i].y + n[i].y * o
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  for (let i = c.length - 1; i >= 0; i--) {
    const o = hw[i] * fb * side
    ctx.lineTo(c[i].x + n[i].x * o, c[i].y + n[i].y * o)
  }
  ctx.closePath()
}

function linePath(ctx: CanvasRenderingContext2D, g: BranchGeo, f: number, from = 0) {
  const { c, n, hw, side } = g
  ctx.beginPath()
  for (let i = from; i < c.length; i++) {
    const o = hw[i] * f * side
    const x = c[i].x + n[i].x * o
    const y = c[i].y + n[i].y * o
    if (i === from) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
}

function renderTree(ctx: CanvasRenderingContext2D, tree: Tree, p: number, px: number) {
  ctx.lineJoin = "round"
  ctx.lineCap = "round"
  for (const b of tree.branches) {
    if (p <= b.t0) continue
    const local = Math.min(1, (p - b.t0) / (b.t1 - b.t0))
    const g = branchGeometry(b, local)
    if (!g) continue
    const widthPx = g.hw[0] * 2 * px

    if (widthPx < 2.4) {
      bandPath(ctx, g, -1, 1)
      ctx.fillStyle = BARK.twig
      ctx.fill()
      continue
    }

    // joint with the parent (the trunk sits in the ground instead)
    if (!b.flare) {
      ctx.beginPath()
      ctx.arc(g.c[0].x, g.c[0].y, g.hw[0] * 0.92, 0, Math.PI * 2)
      ctx.fillStyle = BARK.base
      ctx.fill()
    }

    // cylindrical shading: shadow side -> lit side
    bandPath(ctx, g, -1, 1)
    ctx.fillStyle = BARK.base
    ctx.fill()
    bandPath(ctx, g, -0.55, 1)
    ctx.fillStyle = BARK.mid
    ctx.fill()
    if (widthPx > 5) {
      bandPath(ctx, g, -0.1, 0.94)
      ctx.globalAlpha = 0.85
      ctx.fillStyle = BARK.light
      ctx.fill()
      bandPath(ctx, g, 0.22, 0.78)
      ctx.globalAlpha = 0.55
      ctx.fillStyle = BARK.high
      ctx.fill()
      bandPath(ctx, g, -1, -0.72)
      ctx.globalAlpha = 0.6
      ctx.fillStyle = BARK.dark
      ctx.fill()
      ctx.globalAlpha = 1
    } else {
      bandPath(ctx, g, 0.15, 0.85)
      ctx.globalAlpha = 0.7
      ctx.fillStyle = BARK.light
      ctx.fill()
      ctx.globalAlpha = 1
    }

    // bark furrows (broken, wavy grooves with a lit lip)
    if (widthPx > 7) {
      const lw = Math.max(1 / px, b.w0 * 0.045)
      for (const fu of b.furrows) {
        for (let pass = 0; pass < 2; pass++) {
          ctx.beginPath()
          let drawing = false
          for (let i = 0; i < g.c.length; i++) {
            const on = Math.sin(i * 0.41 * fu.fr + fu.ph * 3) > -0.45
            const f = fu.f + 0.07 * Math.sin(i * 0.7 * fu.fr + fu.ph) + (pass === 1 ? 0.07 : 0)
            if (Math.abs(f) > 0.95) {
              drawing = false
              continue
            }
            const o = g.hw[i] * f * g.side
            const x = g.c[i].x + g.n[i].x * o
            const y = g.c[i].y + g.n[i].y * o
            if (on) {
              if (!drawing) ctx.moveTo(x, y)
              else ctx.lineTo(x, y)
              drawing = true
            } else {
              drawing = false
            }
          }
          if (pass === 0) {
            ctx.strokeStyle = "rgba(8,4,3,0.75)"
            ctx.lineWidth = lw
          } else {
            if (fu.f < -0.3) continue
            ctx.strokeStyle = "rgba(255,220,205,0.13)"
            ctx.lineWidth = lw * 0.7
          }
          ctx.stroke()
        }
      }

      // small cross cracks between the furrows
      ctx.beginPath()
      for (let i = 1; i < g.c.length - 1; i++) {
        const hsh = Math.sin((i + b.w0 * 9000) * 12.9898) * 43758.5453
        const rnd = hsh - Math.floor(hsh)
        if (rnd > 0.55) continue
        const f0 = rnd * 3.2 - 0.85
        const f1 = f0 + 0.18 + rnd * 0.15
        if (f1 > 0.92) continue
        const nx = g.n[i].x * g.hw[i] * g.side
        const ny = g.n[i].y * g.hw[i] * g.side
        const along = (rnd - 0.27) * g.hw[i] * 0.5
        ctx.moveTo(g.c[i].x + nx * f0, g.c[i].y + ny * f0)
        ctx.lineTo(g.c[i].x + nx * f1 + g.dir.x * along, g.c[i].y + ny * f1 + g.dir.y * along)
      }
      ctx.strokeStyle = "rgba(8,4,3,0.5)"
      ctx.lineWidth = lw * 0.7
      ctx.stroke()
    }

    // knots
    if (widthPx > 9) {
      for (const kn of b.knots) {
        const idx = Math.floor(kn.t * (b.pts.length - 1))
        if (idx >= g.c.length - 1) continue
        const o = g.hw[idx] * kn.f * g.side
        const kx = g.c[idx].x + g.n[idx].x * o
        const ky = g.c[idx].y + g.n[idx].y * o
        const rx = g.hw[idx] * 0.3 * kn.r
        const ang = Math.atan2(g.dir.y, g.dir.x)
        ctx.beginPath()
        ctx.ellipse(kx, ky, rx, rx * 0.55, ang, 0, Math.PI * 2)
        const kg = ctx.createRadialGradient(kx, ky, 0, kx, ky, rx)
        kg.addColorStop(0, BARK.dark)
        kg.addColorStop(0.6, BARK.base)
        kg.addColorStop(1, "rgba(60,40,32,0.6)")
        ctx.fillStyle = kg
        ctx.fill()
        ctx.strokeStyle = "rgba(160,118,96,0.3)"
        ctx.lineWidth = Math.max(0.6 / px, rx * 0.18)
        ctx.stroke()
      }
    }

    // moonlit rim
    linePath(ctx, g, 0.96)
    ctx.strokeStyle = "rgba(255,206,224,0.32)"
    ctx.lineWidth = 1.1 / px
    ctx.stroke()
  }
}

// Poem reveal timeline (seconds from poem start for every character)
const CHAR_FADE = 0.7
const POEM_SCHEDULE = (() => {
  const sched: number[][] = []
  let t = 0
  for (const line of POEMA) {
    const ts: number[] = []
    if (!line) {
      t += 0.5
      sched.push(ts)
      continue
    }
    for (const ch of Array.from(line)) {
      ts.push(t)
      t += ch === " " ? 0.02 : 0.038
      if (ch === "," || ch === ".") t += 0.18
    }
    t += 0.3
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
      moonX: 0, moonY: 0, moonR: 1,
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
      shootIn: 5,
      shoot: null as null | { x: number; y: number; vx: number; vy: number; life: number },
    }
    const particles: Particle[] = []

    // Front hill, in world coordinates
    const hillY = (x: number) => {
      const t = x / W
      return L.groundBase + 28 - 112 * t * (1 - t)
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

      const widthU = tree.maxX - tree.minX + 0.12
      const centerU = (tree.minX + tree.maxX) / 2
      let treeX: number
      let treeS: number
      let poemX: number
      let poemEndY: number
      if (wide) {
        poemX = W * 0.08
        const top = (H - ph) / 2 - H * 0.03
        for (const ln of poem) {
          ln.x = poemX
          ln.y += top
        }
        poemEndY = top + ph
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
        const available = groundBase - (poemEndY + 40 * k)
        treeS = clamp(available / (heightU * maxH), 0.3, 0.8)
        treeX = W / 2
      }

      const moonR = Math.min(W, H) * (wide ? 0.045 : 0.04)
      const moonX = wide ? W * 0.86 : W * 0.8
      const moonY = wide ? H * 0.17 : poemEndY + (groundBase - poemEndY) * 0.16

      L = { k, groundBase, maxH, wide, treeX, treeS, poem, poemX, poemEndY, moonX, moonY, moonR }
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
      ctx.globalCompositeOperation = "lighter"
      for (const p of particles) {
        if (p.kind !== "spark") continue
        const a = p.life / p.max
        drawSprite(glowSprites[p.sprite], p.x, p.y, p.size * (0.4 + a * 0.6), 0, a)
      }
      ctx.globalCompositeOperation = "source-over"
      for (const p of particles) {
        if (p.kind === "spark") continue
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

      ctx.beginPath()
      const step = Math.max(2.5, 3.2 / lf.z)
      for (let x = -W * 0.15; x <= W * 1.2; x += step) {
        const hsh = Math.sin(x * 12.9898) * 43758.5453
        const rnd = hsh - Math.floor(hsh)
        const bh = (4 + rnd * 9) * L.k
        const lean = Math.sin(t * 1.3 + x * 0.012) * 2 + (rnd - 0.5) * 3
        const y = hillY(x) + 1.5
        ctx.moveTo(x - 1.1, y)
        ctx.quadraticCurveTo(x + lean * 0.4, y - bh * 0.6, x + lean, y - bh)
        ctx.quadraticCurveTo(x + lean * 0.3 + 0.4, y - bh * 0.5, x + 1.1, y)
      }
      ctx.fillStyle = "#110714"
      ctx.fill()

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
        ctx.setTransform(dpr * U, 0, 0, dpr * U, dpr * baseX, dpr * baseY)
        renderTree(ctx, tree, p, U * dpr)
        resetTransform()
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

    const drawBaseGlow = (x: number, y: number, alpha: number) => {
      if (alpha <= 0.01) return
      const r = 140 * L.k
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, `rgba(255,170,205,${0.5 * alpha})`)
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

      const endA = clamp((pt - POEM_SCHEDULE.total) / 1.2)
      if (endA > 0) {
        const pulse = 1 + Math.sin(S.clock * 2.5) * 0.1
        const hx = L.wide ? L.poemX + 14 * L.k : W / 2
        const hy = L.poemEndY + 22 * L.k
        ctx.save()
        ctx.globalAlpha = endA
        drawHeartVector(ctx, hx, hy, 14 * L.k * pulse, "#ff2d55", 16, dpr)
        ctx.restore()
        drawHint("toca la pantalla", H - Math.max(22, (H - L.groundBase) * 0.45), clamp(endA * 1.5 - 0.5))
      }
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
        S.moveT += dt / 3.4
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

      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = "source-over"
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      drawLandscape(dt)
      resetTransform()

      const k = L.k
      const groundCenter = P0.y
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
          if (S.seedT > 0.45) {
            S.seedV += 2400 * dt
            S.seedY += S.seedV * dt
            spawn({
              kind: "spark", x: W / 2 + (Math.random() - 0.5) * 6, y: S.seedY - 6,
              vx: (Math.random() - 0.5) * 30, vy: -40, life: 0.5, max: 0.5, size: 12 * k,
              sprite: Math.random() > 0.5 ? PINK : GOLD,
            })
          }
          const target = groundCenter - 8 * k
          if (S.seedY >= target) {
            S.seedY = target
            S.phase = "impact"
            S.impactT = 0
            sparkBurst(W / 2, target, 42, 380)
          }
          drawParticles()
          drawHeartVector(ctx, W / 2, S.seedY, size, "#ff2d55", 30, dpr)
          break
        }

        case "impact": {
          S.impactT += dt
          const it = S.impactT
          drawFireflies(clamp(0.5 + it))
          drawBaseGlow(W / 2, groundCenter, 1 - it * 0.4)
          // ripples
          for (let j = 0; j < 3; j++) {
            const rt = (it - j * 0.18) / 0.95
            if (rt <= 0 || rt >= 1) continue
            const rx = easeOutCubic(rt) * 170 * k
            ctx.strokeStyle = `rgba(255,185,215,${(1 - rt) * 0.6})`
            ctx.lineWidth = 1.6
            ctx.beginPath()
            ctx.ellipse(W / 2, groundCenter, rx, rx * 0.2, 0, 0, Math.PI * 2)
            ctx.stroke()
          }
          drawParticles()
          const sink = clamp(it / 0.6)
          if (sink < 1) {
            ctx.save()
            ctx.globalAlpha = 1 - sink
            drawHeartVector(ctx, W / 2, groundCenter - 8 * k + sink * 8 * k, 13 * k * (1 - sink * 0.6), "#ff2d55", 30, dpr)
            ctx.restore()
          }
          if (it > 1.0) {
            S.phase = "growing"
            S.growT = 0
          }
          break
        }

        case "growing": {
          S.growT += dt
          const p = clamp(S.growT / 6.5)
          drawFireflies(1)
          drawBaseGlow(bx, by, 0.6 * (1 - p) + 0.15)
          drawTree(bx, by, U, 1 - (1 - p) ** 1.5)
          drawParticles()
          if (p >= 1) {
            S.phase = "blooming"
            S.bloomT = 0
          }
          break
        }

        case "blooming": {
          S.bloomT += dt / 4.2
          drawFireflies(1)
          drawBaseGlow(bx, by, 0.15)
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
          drawFireflies(1)
          drawBaseGlow(bx, by, 0.15)
          drawTree(bx, by, U, 1)
          drawLeaves(bx, by, U, null, 1)

          // hearts drifting down from the tree
          if (S.phase === "poem") {
            S.petalAcc += dt * 1.3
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
