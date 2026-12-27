export const PALETTE = {
  exo: "#4381cf",
  ego: "#ce811e",
  wear: "#1a9769",
  other: "#cc544b",
  violet: "#846fc6",
  exoInk: "#2b64a8",
  egoInk: "#a26000",
  wearInk: "#00784d",
  otherInk: "#9e423a",
  violetInk: "#6753a3",
  grid: "#cfcbc0",
  ink: "#1b1c1f",
  ink2: "#3d3f45",
  muted: "#6c6e75",
};

const NEIGH_X = [-1, 0, 1, -1, 1, -1, 0, 1];
const NEIGH_Y = [-1, -1, -1, 0, 0, 1, 1, 1];

export const LOOK = {
  refDist: 580,
  fill: 1.4,
  sizeMin: 1.1,
  sizeMax: 3.4,
  sparseLo: 2.4,
  sparseHi: 3.4,
  washLo: 3,
  washHi: 5.8,
  washCell: 3,
  washFill: 3,
  wash: 0.85,
  pointMinPx: 1.1,
  pointMaxPx: 8,
  fog: 0.5,
  fogRange: 1.5,
  frustumPx: 1.3,
  rayPx: 1.6,
  hidden: 0.45,
  veilHides: 0.5,
  planeFill: 0.08,
  tintWear: 0.5,
  tintOther: 0.42,
  wearRgb: [26, 151, 105],
  otherRgb: [204, 84, 75],
  camReach: 0.1,
  camSpan: 0.54,
  candSpan: 0.45,
  zoomMin: 0.5,
  fov: 44,
  frameX: 0.085,
  frameY: 0.1,
  edgeX: 0.03,
  edgeY: 0.04,
  bleed: 0.7,
  frameDirs: 96,
  frameStep: 12,
  frameAlpha: 0.3,
  pinCam: 48,
  pinWear: 90,
  pinOther: 38,
  pinHalf: 10,
  swayAz: 0.26,
  swayEl: 0.04,
  swayRate: 0.34,
  swayRateEl: 0.23,
  swayEase: 2.5,
  elMin: -0.2,
  elMax: 1.48,
  floor: 1.3,
};

const NEAR = 0.05;

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function decodeScene(meta, buf) {
  const n = meta.n_points;
  const a = meta.exo_cam.origin, b = meta.ego_cam.origin;
  const k = Math.min(1, (LOOK.camReach * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])) / meta.cam_d);
  for (const cam of [meta.exo_cam, meta.ego_cam]) {
    const fit = (p) => p.map((v, i) => cam.origin[i] + (v - cam.origin[i]) * k);
    cam.corners = cam.corners.map(fit);
    cam.tip = fit(cam.tip);
  }
  const q = new Int16Array(buf, meta.offsets.pos, n * 3);
  const mn = meta.pos_quant.min, sc = meta.pos_quant.scale;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    pos[j] = mn[0] + (q[j] + 32768) * sc[0];
    pos[j + 1] = mn[1] + (q[j + 1] + 32768) * sc[1];
    pos[j + 2] = mn[2] + (q[j + 2] + 32768) * sc[2];
  }
  const steps = new Float32Array(256);
  for (let v = 0; v < 256; v++) steps[v] = meta.pitch_quant.min * Math.pow(2, v * meta.pitch_quant.step);
  const pq = new Uint8Array(buf, meta.offsets.pitch, n);
  const pitch = new Float32Array(n);
  for (let i = 0; i < n; i++) pitch[i] = steps[pq[i]];
  return {
    meta,
    n,
    pos,
    pitch,
    rgb: new Uint8Array(buf, meta.offsets.rgb, n * 3),
    fade: new Uint8Array(buf, meta.offsets.fade, n),
    cand: new Int8Array(buf, meta.offsets.cand, n),
  };
}

export function cloudShape(scene) {
  const { cand, pitch, fade, n, meta } = scene;
  const far = (list) => Math.max(...list.map((p) => Math.hypot(p[0], p[1], p[2])));
  const span = Math.max(far([meta.exo_cam.origin, meta.ego_cam.origin]), LOOK.candSpan * far(meta.candidates.filter((c) => c.pos).map((c) => c.pos)));
  const reach = 1.1 * Math.hypot(meta.init_eye[0], meta.init_eye[1], meta.init_eye[2]);
  const zoom = Math.max(LOOK.zoomMin, Math.min(1, span / (LOOK.camSpan * reach)));
  const unit = ((meta.orbit_r || 3) * zoom) / LOOK.refDist;
  const lo = LOOK.sizeMin * unit, hi = LOOK.sizeMax * unit;
  const alpha = new Float32Array(n);
  const wash = new Float32Array(n);
  const size = new Float32Array(n);
  const sparse = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = pitch[i] / unit;
    const f = fade[i] / 255;
    sparse[i] = s;
    size[i] = Math.max(lo, Math.min(hi, pitch[i] * LOOK.fill));
    if (cand[i] >= 0) {
      alpha[i] = 1;
      wash[i] = 1;
    } else {
      alpha[i] = (1 - smooth(LOOK.sparseLo, LOOK.sparseHi, s)) * f;
      wash[i] = (1 - smooth(LOOK.washLo, LOOK.washHi, s)) * f;
    }
  }
  return { alpha, wash, size, sparse, frame: cloudFrame(scene, alpha) };
}

function cloudFrame(scene, alpha) {
  const { pos, cand, n, meta } = scene;
  const K = LOOK.frameDirs;
  const dirs = new Float32Array(K * 3);
  for (let k = 0; k < K; k++) {
    const y = 1 - (2 * (k + 0.5)) / K;
    const r = Math.sqrt(1 - y * y);
    const a = k * 2.399963229728653;
    dirs[k * 3] = r * Math.cos(a);
    dirs[k * 3 + 1] = y;
    dirs[k * 3 + 2] = r * Math.sin(a);
  }
  const best = new Float32Array(K).fill(-Infinity);
  const pick = new Int32Array(K).fill(-1);
  const drawn = new Set();
  for (let i = 0; i < n; i += LOOK.frameStep) {
    if (alpha[i] < LOOK.frameAlpha) continue;
    if (cand[i] >= 0) drawn.add(cand[i]);
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    for (let k = 0, j = 0; k < K; k++, j += 3) {
      const v = x * dirs[j] + y * dirs[j + 1] + z * dirs[j + 2];
      if (v > best[k]) {
        best[k] = v;
        pick[k] = i;
      }
    }
  }
  const pts = [];
  for (const i of new Set(pick)) {
    if (i >= 0) pts.push([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], 0, 0, 0]);
  }
  const pins = [[...meta.ray.end, 0, 0, 0]];
  for (const cam of [meta.exo_cam, meta.ego_cam]) {
    pins.push([...cam.origin, 0, LOOK.pinCam, LOOK.pinHalf], [...cam.tip, 0, 0, 0]);
    for (const c of cam.corners) pins.push([...c, 0, 0, 0]);
  }
  for (const c of meta.candidates) {
    if (!c.pos) continue;
    if (c.is_wearer) pins.push([...c.pos, LOOK.pinWear, 0, LOOK.pinHalf]);
    else if (drawn.has(c.id)) pins.push([...c.pos, 0, LOOK.pinOther, LOOK.pinHalf]);
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of [...pts, ...pins]) {
    for (let a = 0; a < 3; a++) {
      if (p[a] < lo[a]) lo[a] = p[a];
      if (p[a] > hi[a]) hi[a] = p[a];
    }
  }
  const center = lo.map((v, a) => (v + hi[a]) / 2);
  let radius = 0, reach = 0;
  for (const p of [...pts, ...pins]) {
    radius = Math.max(radius, Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]));
    reach = Math.max(reach, Math.hypot(p[0] - center[0], p[2] - center[2]));
  }
  return { pts, pins, center, radius, reach };
}

function viewBasis(az, el) {
  const ce = Math.cos(el);
  const d = [ce * Math.sin(az), Math.sin(el), ce * Math.cos(az)];
  const rl = Math.hypot(d[0], d[2]) || 1;
  const r = [d[2] / rl, 0, -d[0] / rl];
  const u = [r[2] * d[1], r[0] * d[2] - r[2] * d[0], -r[0] * d[1]];
  return { d, r, u };
}

function viewDir(meta, preset) {
  if (preset === "default") return meta.init_eye;
  const exo = meta.exo_cam.origin, ego = meta.ego_cam.origin;
  let x = ego[0] - exo[0], y = ego[1] - exo[1], z = ego[2] - exo[2];
  if (preset === "exo") {
    const l = Math.hypot(x, y, z) || 1;
    return [-x / l, -y / l + 0.29, -z / l];
  }
  const l = Math.hypot(x, z);
  if (l < 1e-2) {
    x = 0;
    z = -1;
  } else {
    x /= l;
    z /= l;
  }
  return preset === "top" ? [-z * 0.22, 1.18, x * 0.22] : [-z * 0.96, 0.24, x * 0.96];
}

function rootOf(f, span) {
  let lo = -span, hi = span;
  for (let i = 0; i < 32; i++) {
    const m = (lo + hi) / 2;
    if (f(m) > 0) hi = m;
    else lo = m;
  }
  return (lo + hi) / 2;
}

export function fitView(scene, preset, w, h) {
  const { pts, pins, center, radius } = scene.frame;
  const dir = viewDir(scene.meta, preset);
  const fl = (h * 0.5) / Math.tan((LOOK.fov * Math.PI) / 360);
  const halfW = w * (0.5 - LOOK.frameX), halfH = h * (0.5 - LOOK.frameY);
  const edgeW = w * (0.5 - LOOK.edgeX), edgeH = h * (0.5 - LOOK.edgeY);
  const bleed = LOOK.bleed;
  const az = Math.atan2(dir[0], dir[2]);
  const el = Math.max(LOOK.elMin, Math.min(LOOK.elMax, Math.asin(dir[1] / (Math.hypot(dir[0], dir[1], dir[2]) || 1))));
  const home = viewBasis(az, el);
  const sides = [];
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) sides.push(viewBasis(az + a * LOOK.swayAz, Math.max(LOOK.elMin, Math.min(LOOK.elMax, el + b * LOOK.swayEl))));
  }
  const all = [...pts, ...pins];
  const n = all.length, first = pts.length;
  const along = (axis) => all.map((p) => (p[0] - center[0]) * axis[0] + (p[1] - center[1]) * axis[1] + (p[2] - center[2]) * axis[2]);
  const X = along(home.r), Y = along(home.u), Z = along(home.d);
  const K = new Float64Array(n);

  const frame = (D) => {
    for (let i = 0; i < n; i++) {
      const z = D - Z[i];
      if (z < D * 0.05) return null;
      K[i] = fl / z;
    }
    const tall = (sy) => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) {
        const y = (Y[i] - sy) * K[i];
        if (y - all[i][5] < lo) lo = y - all[i][5];
        if (y + all[i][5] > hi) hi = y + all[i][5];
      }
      return [lo, hi];
    };
    const wide = (sx) => {
      let lo = Infinity, hi = -Infinity, plo = Infinity, phi = -Infinity;
      for (let i = 0; i < n; i++) {
        const x = (X[i] - sx) * K[i];
        const a = x - all[i][3], b = x + all[i][4];
        if (a < lo) lo = a;
        if (b > hi) hi = b;
        if (i >= first) {
          if (a < plo) plo = a;
          if (b > phi) phi = b;
        }
      }
      return [Math.max(-lo * bleed, -plo), Math.max(hi * bleed, phi)];
    };
    const sy = rootOf((v) => {
      const t = tall(v);
      return -(t[0] + t[1]);
    }, radius * 4);
    const sx = rootOf((v) => {
      const t = wide(v);
      return t[0] - t[1];
    }, radius * 4);
    const t = tall(sy), u = wide(sx);
    let s = Math.max((t[1] - t[0]) / 2 / halfH, u[0] / halfW, u[1] / halfW);
    const c = center.map((v, i) => v + sx * home.r[i] + sy * home.u[i]);
    for (const v of sides) {
      for (let i = 0; i < n; i++) {
        const p = all[i];
        const dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
        const z = D - (dx * v.d[0] + dy * v.d[1] + dz * v.d[2]);
        if (z < D * 0.05) return null;
        const y = ((dx * v.u[0] + dy * v.u[1] + dz * v.u[2]) * fl) / z;
        s = Math.max(s, (p[5] - y) / edgeH, (y + p[5]) / edgeH);
        if (i < first) continue;
        const x = ((dx * v.r[0] + dz * v.r[2]) * fl) / z;
        s = Math.max(s, (p[3] - x) / edgeW, (x + p[4]) / edgeW);
      }
    }
    return { s, c };
  };

  let lo = radius * 0.02, hi = radius * 64;
  let best = frame(hi);
  for (let i = 0; i < 24; i++) {
    const D = Math.sqrt(lo * hi);
    const f = frame(D);
    if (f && f.s <= 1) {
      hi = D;
      best = f;
    } else {
      lo = D;
    }
  }
  const c = best ? best.c : center;
  return { eye: [c[0] + hi * home.d[0], c[1] + hi * home.d[1], c[2] + hi * home.d[2]], target: c };
}

export function sway(t) {
  const k = Math.max(0, Math.min(1, t / LOOK.swayEase));
  const e = k * k * (3 - 2 * k);
  return [e * LOOK.swayAz * Math.sin(t * LOOK.swayRate), e * LOOK.swayEl * Math.sin(t * LOOK.swayRateEl)];
}

const PIN_SIDE = [[1, 0], [1, -1], [1, 1], [-1, 0], [-1, -1], [-1, 1], [0, -1], [0, 1]];
const PIN_OVER = [[0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [1, 1], [-1, 1]];
const PIN_KIND = {
  wearer: { rank: 0, slots: PIN_SIDE, side: -1, gap: 15, dot: 6 },
  ego: { rank: 1, slots: PIN_SIDE, side: 1, gap: 11, dot: 4 },
  over: { rank: 1, slots: PIN_OVER, side: 1, gap: 14, dot: 4 },
  exo: { rank: 2, slots: PIN_SIDE, side: 1, gap: 11, dot: 4 },
  other: { rank: 3, slots: PIN_SIDE, side: 1, gap: 8, dot: 5 },
  aside: { rank: 4, slots: PIN_SIDE, side: -1, gap: 20, dot: 0 },
  note: { rank: 4, slots: PIN_OVER, side: 1, gap: 9, dot: 0 },
};
const PIN_EDGE = 4;
const PIN_EASE = 4;
const PIN_KEEP = 0.7;

export function settlePins(pins, w, h) {
  const taken = [];
  const live = [];
  for (const p of pins) {
    p.el.style.display = p.at ? "" : "none";
    if (!p.at) continue;
    if (!p.w) {
      p.w = p.el.offsetWidth;
      p.h = p.el.offsetHeight;
    }
    const k = PIN_KIND[p.kind];
    taken.push([p.at[0] - k.dot, p.at[1] - k.dot, p.at[0] + k.dot, p.at[1] + k.dot, p]);
    live.push(p);
  }
  live.sort((a, b) => PIN_KIND[a.kind].rank - PIN_KIND[b.kind].rank);
  for (const p of live) {
    const k = PIN_KIND[p.kind];
    const [x, y] = p.at;
    const side = (s) => [k.slots[s][0] * k.side, k.slots[s][1], k.slots[s][0] ? 2 : k.gap];
    const box = (s) => {
      const [sx, sy, lift] = side(s);
      const x0 = x + (sx > 0 ? k.gap : sx < 0 ? -k.gap - p.w : -p.w / 2);
      const y0 = y + (sy < 0 ? -lift - p.h : sy > 0 ? lift : -p.h / 2);
      return [x0, y0, x0 + p.w, y0 + p.h, p];
    };
    const cost = (s, pad) => {
      const b = box(s);
      let c = (Math.max(0, PIN_EDGE - b[0]) + Math.max(0, b[2] - w + PIN_EDGE) + Math.max(0, PIN_EDGE - b[1]) + Math.max(0, b[3] - h + PIN_EDGE)) * p.h;
      for (const t of taken) {
        if (t[4] === p) continue;
        const ox = Math.min(b[2], t[2]) - Math.max(b[0], t[0]) + pad;
        const oy = Math.min(b[3], t[3]) - Math.max(b[1], t[1]) + pad;
        if (ox > 0 && oy > 0) c += ox * oy;
      }
      return c;
    };
    const now = p.slot === undefined ? Infinity : cost(p.slot, 0);
    let s = p.slot;
    if (now > 0) {
      let low = now * PIN_KEEP;
      search: for (const pad of [PIN_EASE, 0]) {
        for (let i = 0; i < k.slots.length; i++) {
          const c = cost(i, i ? pad : 0);
          if (c < low) {
            low = c;
            s = i;
          }
          if (c === 0) break search;
        }
      }
    }
    taken.push(box(s));
    p.el.style.left = `${x.toFixed(1)}px`;
    p.el.style.top = `${y.toFixed(1)}px`;
    if (s === p.slot) continue;
    p.slot = s;
    const [sx, sy, lift] = side(s);
    const tx = sx > 0 ? `${k.gap}px` : sx < 0 ? `calc(-100% - ${k.gap}px)` : "-50%";
    const ty = sy < 0 ? `calc(-100% - ${lift}px)` : sy > 0 ? `${lift}px` : "-50%";
    p.el.style.transform = `translate(${tx}, ${ty})`;
  }
}

export function cloudColors(scene, tint = true) {
  const { rgb, cand, n, meta } = scene;
  const out = new Uint8Array(n * 3);
  const w = meta.wearer;
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    let r = rgb[j], g = rgb[j + 1], b = rgb[j + 2];
    const c = cand[i];
    if (tint && c >= 0) {
      const t = c === w ? LOOK.wearRgb : LOOK.otherRgb;
      const k = c === w ? LOOK.tintWear : LOOK.tintOther;
      r += (t[0] - r) * k;
      g += (t[1] - g) * k;
      b += (t[2] - b) * k;
    }
    out[j] = r;
    out[j + 1] = g;
    out[j + 2] = b;
  }
  return out;
}

const VER = new URL(import.meta.url).search;
const clouds = new Map();

export function loadCloud(tag) {
  let p = clouds.get(tag);
  if (!p) {
    p = (async () => {
      const boot = globalThis.sceneBoot;
      const early = boot && boot.tag === tag;
      if (early) globalThis.sceneBoot = null;
      const [m, b] = await Promise.all(early ? boot.files : ["json", "bin"].map((ext) => fetch(`./assets/scenes/${tag}.${ext}${VER}`)));
      if (!m.ok || !b.ok) throw new Error("Failed to fetch 3D scene");
      const scene = decodeScene(await m.json(), await b.arrayBuffer());
      return Object.assign(scene, cloudShape(scene));
    })();
    p.catch(() => clouds.delete(tag));
    clouds.set(tag, p);
  }
  return p;
}

const DISCS = (() => {
  const out = [new Int8Array(0)];
  for (let n = 1; n <= 12; n++) {
    const o = [];
    const s = -((n - 1) >> 1);
    const c = s + (n - 1) / 2;
    const r2 = (n / 2) * (n / 2) + 0.3;
    for (let y = s; y < s + n; y++) {
      for (let x = s; x < s + n; x++) {
        if (n < 4 || (x - c) * (x - c) + (y - c) * (y - c) <= r2) o.push(x, y);
      }
    }
    out.push(Int8Array.from(o));
  }
  return out;
})();

export class CloudRaster {
  constructor() {
    this.layer = document.createElement("canvas");
    this.layerCtx = this.layer.getContext("2d");
    this.veil = document.createElement("canvas");
    this.veilCtx = this.veil.getContext("2d");
    this.wash = document.createElement("canvas");
    this.washCtx = this.wash.getContext("2d");
    this.buf = null;
    this.draw = null;
  }

  build(scene, { tint = true, filter = null, fade = 0 } = {}) {
    const { pos, cand, alpha, wash, size, sparse, n } = scene;
    const rgb = cloudColors(scene, tint);
    if (fade > 0) {
      for (let i = 0; i < n; i++) {
        if (cand[i] >= 0) continue;
        const j = i * 3;
        rgb[j] += (255 - rgb[j]) * fade;
        rgb[j + 1] += (255 - rgb[j + 1]) * fade;
        rgb[j + 2] += (255 - rgb[j + 2]) * fade;
      }
    }
    const lists = [[], [], []];
    for (let i = 0; i < n; i++) {
      const a = alpha[i];
      if (a < 0.04 && wash[i] < 0.04) continue;
      if (filter && !filter(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])) continue;
      lists[a >= 0.97 ? 0 : a >= 0.04 ? 1 : 2].push(i);
    }
    const m = lists[0].length + lists[1].length + lists[2].length;
    const dp = new Float32Array(m * 3);
    const col = new Int32Array(m);
    const al = new Uint8Array(m);
    const wl = new Uint8Array(m);
    const sz = new Float32Array(m);
    let k = 0;
    for (const list of lists) {
      for (const i of list) {
        const i3 = i * 3, k3 = k * 3;
        dp[k3] = pos[i3];
        dp[k3 + 1] = pos[i3 + 1];
        dp[k3 + 2] = pos[i3 + 2];
        col[k] = (255 << 24) | (rgb[i3 + 2] << 16) | (rgb[i3 + 1] << 8) | rgb[i3];
        al[k] = Math.round(alpha[i] * 255);
        wl[k] = sparse[i] < 1.2 && i % 3 ? 0 : Math.round(wash[i] * 255);
        sz[k] = size[i];
        k++;
      }
    }
    this.draw = {
      pos: dp, col, al, wl, sz,
      solid: lists[0].length,
      splat: lists[0].length + lists[1].length,
      count: m,
      wc: new Int32Array(m),
      wd: new Float32Array(m),
      wk: new Int32Array(m),
      wa: new Uint8Array(m),
    };
  }

  resize(cssW, cssH, dpr) {
    const pw = Math.round(cssW * dpr), ph = Math.round(cssH * dpr);
    const B = this.buf;
    if (B && B.pw === pw && B.ph === ph) return B;
    this.layer.width = pw;
    this.layer.height = ph;
    this.veil.width = pw;
    this.veil.height = ph;
    const img = this.layerCtx.createImageData(pw, ph);
    const vimg = this.veilCtx.createImageData(pw, ph);
    const ws = Math.max(2, Math.round(LOOK.washCell * dpr));
    const ww = Math.ceil(pw / ws), wh = Math.ceil(ph / ws);
    this.wash.width = ww;
    this.wash.height = wh;
    const wimg = this.washCtx.createImageData(ww, wh);
    this.buf = {
      pw, ph, cssW, cssH, dpr, img, vimg,
      discs: DISCS.map((o) => Int32Array.from({ length: o.length >> 1 }, (_, j) => o[j * 2 + 1] * pw + o[j * 2])),
      px: new Int32Array(img.data.buffer),
      z: new Float32Array(pw * ph),
      vpx: new Int32Array(vimg.data.buffer),
      vz: new Float32Array(pw * ph),
      ws, ww, wh, wimg,
      wpx: new Int32Array(wimg.data.buffer),
      wz: new Float32Array(ww * wh),
      wacc: new Int32Array(ww * wh * 5),
      wocc: new Uint8Array(ww * wh),
    };
    return this.buf;
  }

  render(cam, eyeDist, R) {
    const { pw, ph, dpr, px, z, vpx, vz, ws, ww, wpx, wz, wacc, wocc, discs } = this.buf;
    const { pos, col, al, wl, sz, solid, splat, count, wc, wd, wk, wa } = this.draw;
    const fx = cam.f[0], fy = cam.f[1], fz = cam.f[2];
    const rx = cam.r[0], ry = cam.r[1], rz = cam.r[2];
    const ux = cam.u[0], uy = cam.u[1], uz = cam.u[2];
    const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
    const flP = cam.fl * dpr, cxP = cam.cx * dpr, cyP = cam.cy * dpr;
    const lo = LOOK.pointMinPx * dpr, hi = Math.min(12, LOOK.pointMaxPx * dpr);
    const fogMax = LOOK.fog;
    const fogK = fogMax / (LOOK.fogRange * R);
    const fog0 = eyeDist - 0.1 * R;
    const iws = 1 / ws;
    let wn = 0;
    px.fill(0);
    z.fill(1e9);
    vpx.fill(0);
    vz.fill(1e9);
    wz.fill(1e9);
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const dx = pos[i3] - ex, dy = pos[i3 + 1] - ey, dz = pos[i3 + 2] - ez;
      const zz = dx * fx + dy * fy + dz * fz;
      if (zz <= NEAR) continue;
      const k = flP / zz;
      const sx = (cxP + (dx * rx + dy * ry + dz * rz) * k) | 0;
      const sy = (cyP - (dx * ux + dy * uy + dz * uz) * k) | 0;
      if (sx < 0 || sx >= pw || sy < 0 || sy >= ph) continue;
      let c = col[i];
      if (zz > fog0) {
        let f = (zz - fog0) * fogK;
        if (f > fogMax) f = fogMax;
        const g = 1 - f, w = 255 * f;
        c = (255 << 24) | ((((c >> 16) & 255) * g + w) << 16) | ((((c >> 8) & 255) * g + w) << 8) | ((c & 255) * g + w);
      }
      const a = wl[i];
      if (a !== 0) {
        const ci = ((sy * iws) | 0) * ww + ((sx * iws) | 0);
        wc[wn] = ci;
        wd[wn] = zz;
        wk[wn] = c;
        wa[wn] = a;
        wn++;
        if (zz < wz[ci]) wz[ci] = zz;
      }
      if (i >= splat) continue;
      let s = sz[i] * k;
      s = s < lo ? lo : s > hi ? hi : s;
      const n = (s + 0.5) | 0 || 1;
      if (sx < n || sx >= pw - n || sy < n || sy >= ph - n) continue;
      const base = sy * pw + sx;
      if (i < solid) {
        if (n === 1) {
          if (zz < z[base]) {
            z[base] = zz;
            px[base] = c;
          }
        } else if (n === 2) {
          let idx = base;
          if (zz < z[idx]) {
            z[idx] = zz;
            px[idx] = c;
          }
          idx = base + 1;
          if (zz < z[idx]) {
            z[idx] = zz;
            px[idx] = c;
          }
          idx = base + pw;
          if (zz < z[idx]) {
            z[idx] = zz;
            px[idx] = c;
          }
          idx = base + pw + 1;
          if (zz < z[idx]) {
            z[idx] = zz;
            px[idx] = c;
          }
        } else {
          const o = discs[n];
          const len = o.length;
          for (let j = 0; j < len; j++) {
            const idx = base + o[j];
            if (zz < z[idx]) {
              z[idx] = zz;
              px[idx] = c;
            }
          }
        }
      } else {
        const o = discs[n];
        const len = o.length;
        const v = (al[i] << 24) | (c & 0xffffff);
        for (let j = 0; j < len; j++) {
          const idx = base + o[j];
          if (zz < vz[idx] && zz < z[idx]) {
            vz[idx] = zz;
            vpx[idx] = v;
          }
        }
      }
    }

    wacc.fill(0);
    const tol = R * 0.02;
    for (let i = 0; i < wn; i++) {
      const ci = wc[i];
      if (wd[i] > wz[ci] * 1.02 + tol) continue;
      const c = wk[i], a = wa[i], j = ci * 5;
      wacc[j] += (c & 255) * a;
      wacc[j + 1] += ((c >> 8) & 255) * a;
      wacc[j + 2] += ((c >> 16) & 255) * a;
      wacc[j + 3] += a;
      wacc[j + 4] += 1;
    }
    const cells = wpx.length;
    for (let ci = 0, j = 0; ci < cells; ci++, j += 5) {
      const sa = wacc[j + 3];
      if (sa === 0) {
        wpx[ci] = 0;
        wocc[ci] = 0;
        continue;
      }
      wocc[ci] = 1;
      wpx[ci] = (((sa / wacc[j + 4]) | 0) << 24) | (((wacc[j + 2] / sa) | 0) << 16) | (((wacc[j + 1] / sa) | 0) << 8) | ((wacc[j] / sa) | 0);
    }
    const need = LOOK.washFill;
    if (need > 0) {
      const wh = this.buf.wh;
      const span = need + 2;
      for (let y = 1; y < wh - 1; y++) {
        for (let x = 1; x < ww - 1; x++) {
          const ci = y * ww + x;
          if (wocc[ci] !== 0) continue;
          const up = ci - ww, dn = ci + ww;
          const occ = wocc[up - 1] + wocc[up] + wocc[up + 1] + wocc[ci - 1] + wocc[ci + 1] + wocc[dn - 1] + wocc[dn] + wocc[dn + 1];
          if (occ < need) continue;
          let r = 0, g = 0, b = 0, sa = 0, sn = 0;
          for (let k = 0; k < 8; k++) {
            const j = (ci + NEIGH_Y[k] * ww + NEIGH_X[k]) * 5;
            const a = wacc[j + 3];
            if (a === 0) continue;
            r += wacc[j];
            g += wacc[j + 1];
            b += wacc[j + 2];
            sa += a;
            sn += wacc[j + 4];
          }
          const cover = occ >= span ? 1 : (occ - need + 1) / (span - need + 1);
          wpx[ci] = (((sa / sn) * cover) << 24) | (((b / sa) | 0) << 16) | (((g / sa) | 0) << 8) | ((r / sa) | 0);
        }
      }
    }
    this.layerCtx.putImageData(this.buf.img, 0, 0);
    this.veilCtx.putImageData(this.buf.vimg, 0, 0);
    this.washCtx.putImageData(this.buf.wimg, 0, 0);
  }

  compose(ctx) {
    const B = this.buf;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (LOOK.wash > 0) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "low";
      ctx.globalAlpha = LOOK.wash;
      ctx.drawImage(this.wash, 0, 0, B.ww * B.ws, B.wh * B.ws);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(this.layer, 0, 0);
    ctx.drawImage(this.veil, 0, 0);
    ctx.restore();
  }

  hidden(x, y, depth, slack) {
    const { pw, ph, dpr, z, vz, vpx } = this.buf;
    const strong = LOOK.veilHides * 255;
    const cx = (x * dpr) | 0, cy = (y * dpr) | 0;
    const w = dpr > 1.4 ? 3 : 2;
    if (cx < w || cx >= pw - w || cy < w || cy >= ph - w) return false;
    let zm = 1e9;
    for (let oy = -w; oy <= w; oy++) {
      const row = (cy + oy) * pw + cx;
      for (let ox = -w; ox <= w; ox++) {
        const v = z[row + ox];
        if (v < zm) zm = v;
        const t = vz[row + ox];
        if (t < zm && vpx[row + ox] >>> 24 >= strong) zm = t;
      }
    }
    return depth > zm * 1.01 + slack;
  }
}
