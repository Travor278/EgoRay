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
  fill: 1.3,
  sizeMin: 1.2,
  sizeMax: 2.2,
  sparseLo: 2.4,
  sparseHi: 4.6,
  washLo: 2.8,
  washHi: 5.8,
  washCell: 3,
  washFill: 3,
  wash: 0.85,
  pointMinPx: 1.1,
  pointMaxPx: 2.8,
  fog: 0.5,
  fogRange: 1.5,
  frustumPx: 1.3,
  rayPx: 1.6,
  hidden: 0.45,
  planeFill: 0.08,
  tintWear: 0.5,
  tintOther: 0.42,
  wearRgb: [26, 151, 105],
  otherRgb: [204, 84, 75],
  densityCells: 64,
  falloffStart: 0.42,
  falloffPct: 0.97,
  yStretch: 1.35,
  camReach: 0.1,
  camSpan: 0.54,
  candSpan: 0.45,
  zoomMin: 0.5,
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
  let pos;
  if (meta.pos_quant) {
    const q = new Int16Array(buf, meta.offsets.pos, n * 3);
    const mn = meta.pos_quant.min, sc = meta.pos_quant.scale;
    pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      pos[j] = mn[0] + (q[j] + 32768) * sc[0];
      pos[j + 1] = mn[1] + (q[j + 1] + 32768) * sc[1];
      pos[j + 2] = mn[2] + (q[j + 2] + 32768) * sc[2];
    }
  } else {
    pos = new Float32Array(buf.slice(meta.offsets.pos, meta.offsets.pos + n * 12));
  }
  return {
    meta,
    n,
    pos,
    rgb: new Uint8Array(buf, meta.offsets.rgb, n * 3),
    view: new Uint8Array(buf, meta.offsets.view, n),
    cand: new Int16Array(buf.slice(meta.offsets.cand, meta.offsets.cand + n * 2)),
  };
}

export function cloudShape(scene) {
  const { pos, cand, n, meta } = scene;
  const R = meta.orbit_r || 3;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    const x = pos[j], y = pos[j + 1], z = pos[j + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  let h = R / LOOK.densityCells, nx, ny, nz;
  for (;;) {
    nx = Math.floor((x1 - x0) / h) + 3;
    ny = Math.floor((y1 - y0) / h) + 3;
    nz = Math.floor((z1 - z0) / h) + 3;
    if (nx * ny * nz <= 6e6) break;
    h *= 1.26;
  }
  const grid = new Uint16Array(nx * ny * nz);
  const cell = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    const c = ((Math.floor((pos[j] - x0) / h) + 1) * ny + Math.floor((pos[j + 1] - y0) / h) + 1) * nz + Math.floor((pos[j + 2] - z0) / h) + 1;
    cell[i] = c;
    if (grid[c] < 65535) grid[c]++;
  }
  const sxy = ny * nz;
  const near = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) near.push(a * sxy + b * nz + c);

  const sy = LOOK.yStretch;
  const a = meta.exo_cam.origin, b = meta.ray.end;
  const ax = a[0], ay = a[1] * sy, az = a[2];
  const bx = b[0] - ax, by = b[1] * sy - ay, bz = b[2] - az;
  const bb = bx * bx + by * by + bz * bz || 1;
  const dist = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    const px = pos[j] - ax, py = pos[j + 1] * sy - ay, pz = pos[j + 2] - az;
    const t = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / bb));
    const dx = px - t * bx, dy = py - t * by, dz = pz - t * bz;
    dist[i] = Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  const step = Math.max(1, Math.floor(n / 8192));
  const sample = new Float32Array(Math.ceil(n / step));
  for (let i = 0, k = 0; i < n; i += step, k++) sample[k] = dist[i];
  sample.sort();
  const r1 = sample[Math.min(sample.length - 1, Math.floor(sample.length * LOOK.falloffPct))] || R;
  const r0 = r1 * LOOK.falloffStart;

  const unit = R / LOOK.refDist;
  const lo = LOOK.sizeMin * unit, hi = LOOK.sizeMax * unit;
  const alpha = new Float32Array(n);
  const wash = new Float32Array(n);
  const size = new Float32Array(n);
  const sparse = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = cell[i];
    let k = 0;
    for (let m = 0; m < 27; m++) k += grid[c + near[m]];
    const spacing = (3 * h) / Math.sqrt(k);
    size[i] = Math.max(lo, Math.min(hi, spacing * LOOK.fill));
    sparse[i] = spacing / unit;
    if (cand[i] >= 0) {
      alpha[i] = 1;
      wash[i] = 1;
      continue;
    }
    const radial = 1 - smooth(r0, r1, dist[i]);
    alpha[i] = (1 - smooth(LOOK.sparseLo, LOOK.sparseHi, sparse[i])) * radial;
    wash[i] = (1 - smooth(LOOK.washLo, LOOK.washHi, sparse[i])) * radial;
  }
  const far = (list) => Math.max(...list.map((p) => Math.hypot(p[0], p[1], p[2])));
  const span = Math.max(far([meta.exo_cam.origin, meta.ego_cam.origin]), LOOK.candSpan * far(meta.candidates.filter((c) => c.pos).map((c) => c.pos)));
  const eye = meta.init_eye.map((v) => v * 1.1);
  const zoom = Math.max(LOOK.zoomMin, Math.min(1, span / (LOOK.camSpan * Math.hypot(eye[0], eye[1], eye[2]))));
  return { alpha, wash, size, sparse, cell, home: eye.map((v) => v * zoom) };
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

const clouds = new Map();

export function loadCloud(tag) {
  let p = clouds.get(tag);
  if (!p) {
    p = (async () => {
      const [m, b] = await Promise.all([fetch(`./assets/scenes/${tag}.json`), fetch(`./assets/scenes/${tag}.bin`)]);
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
    const r2 = n === 3 ? 1 : (n / 2) * (n / 2) + 0.3;
    for (let y = s; y < s + n; y++) {
      for (let x = s; x < s + n; x++) {
        if (n < 3 || (x - c) * (x - c) + (y - c) * (y - c) <= r2) o.push(x, y);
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
    this.wash = document.createElement("canvas");
    this.washCtx = this.wash.getContext("2d");
    this.buf = null;
    this.draw = null;
  }

  build(scene, { tint = true, includeEgo = true, keep = 1, filter = null, fade = 0 } = {}) {
    const { pos, view, cand, alpha, wash, size, sparse, cell, n } = scene;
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
    let acc = 0;
    for (let i = 0; i < n; i++) {
      if (!includeEgo && view[i] !== 0) continue;
      const a = alpha[i];
      if (a < 0.04 && wash[i] < 0.04) continue;
      if (filter && !filter(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])) continue;
      if (keep < 1 && cand[i] < 0) {
        acc += keep;
        if (acc < 1) continue;
        acc -= 1;
      }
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
      list.sort((p, q) => cell[p] - cell[q]);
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
    const img = this.layerCtx.createImageData(pw, ph);
    const ws = Math.max(2, Math.round(LOOK.washCell * dpr));
    const ww = Math.ceil(pw / ws), wh = Math.ceil(ph / ws);
    this.wash.width = ww;
    this.wash.height = wh;
    const wimg = this.washCtx.createImageData(ww, wh);
    this.buf = {
      pw, ph, cssW, cssH, dpr, img,
      px: new Int32Array(img.data.buffer),
      z: new Float32Array(pw * ph),
      ws, ww, wh, wimg,
      wpx: new Int32Array(wimg.data.buffer),
      wz: new Float32Array(ww * wh),
      wacc: new Int32Array(ww * wh * 5),
    };
    return this.buf;
  }

  render(cam, eyeDist, R) {
    const { pw, ph, dpr, px, z, ws, ww, wpx, wz, wacc } = this.buf;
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
          const o = DISCS[n];
          const len = o.length;
          for (let j = 0; j < len; j += 2) {
            const idx = base + o[j + 1] * pw + o[j];
            if (zz < z[idx]) {
              z[idx] = zz;
              px[idx] = c;
            }
          }
        }
      } else {
        const o = DISCS[n];
        const len = o.length;
        const av = al[i], ia = 255 - av;
        const cr = c & 255, cg = (c >> 8) & 255, cb = (c >> 16) & 255;
        for (let j = 0; j < len; j += 2) {
          const idx = base + o[j + 1] * pw + o[j];
          if (zz >= z[idx]) continue;
          const d = px[idx];
          const da = d >>> 24;
          if (da === 0) {
            px[idx] = (av << 24) | (c & 0xffffff);
          } else {
            const r = (cr * av + (d & 255) * ia) >> 8;
            const g = (cg * av + ((d >> 8) & 255) * ia) >> 8;
            const b = (cb * av + ((d >> 16) & 255) * ia) >> 8;
            px[idx] = ((da + (((255 - da) * av) >> 8)) << 24) | (b << 16) | (g << 8) | r;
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
        continue;
      }
      wpx[ci] = (((sa / wacc[j + 4]) | 0) << 24) | (((wacc[j + 2] / sa) | 0) << 16) | (((wacc[j + 1] / sa) | 0) << 8) | ((wacc[j] / sa) | 0);
    }
    const need = LOOK.washFill;
    if (need > 0) {
      const wh = this.buf.wh;
      const span = need + 2;
      for (let y = 1; y < wh - 1; y++) {
        for (let x = 1; x < ww - 1; x++) {
          const ci = y * ww + x;
          if (wacc[ci * 5 + 3] !== 0) continue;
          let r = 0, g = 0, b = 0, sa = 0, sn = 0, occ = 0;
          for (let k = 0; k < 8; k++) {
            const j = (ci + NEIGH_Y[k] * ww + NEIGH_X[k]) * 5;
            const a = wacc[j + 3];
            if (a === 0) continue;
            r += wacc[j];
            g += wacc[j + 1];
            b += wacc[j + 2];
            sa += a;
            sn += wacc[j + 4];
            occ++;
          }
          if (occ < need) continue;
          const cover = occ >= span ? 1 : (occ - need + 1) / (span - need + 1);
          wpx[ci] = (((sa / sn) * cover) << 24) | (((b / sa) | 0) << 16) | (((g / sa) | 0) << 8) | ((r / sa) | 0);
        }
      }
    }
    this.layerCtx.putImageData(this.buf.img, 0, 0);
    this.washCtx.putImageData(this.buf.wimg, 0, 0);
  }

  compose(ctx) {
    const B = this.buf;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (LOOK.wash > 0) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.globalAlpha = LOOK.wash;
      ctx.drawImage(this.wash, 0, 0, B.ww * B.ws, B.wh * B.ws);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(this.layer, 0, 0);
    ctx.restore();
  }

  hidden(x, y, depth, slack) {
    const { pw, ph, dpr, z } = this.buf;
    const cx = (x * dpr) | 0, cy = (y * dpr) | 0;
    const w = dpr > 1.4 ? 3 : 2;
    if (cx < w || cx >= pw - w || cy < w || cy >= ph - w) return false;
    let zm = 1e9;
    for (let oy = -w; oy <= w; oy++) {
      const row = (cy + oy) * pw + cx;
      for (let ox = -w; ox <= w; ox++) {
        const v = z[row + ox];
        if (v < zm) zm = v;
      }
    }
    return depth > zm * 1.01 + slack;
  }
}
