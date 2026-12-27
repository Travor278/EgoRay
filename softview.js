import { PALETTE, LOOK, CloudRaster, loadCloud, fitView, sway, settlePins } from "./cloudfx.js?v=20261227d";

const FOV = (LOOK.fov * Math.PI) / 180;
const NEAR = 0.05;
const DPR_MAX = 1.5;
const DPR_STEP = 0.25;
const SLOW_MS = 26;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export class SoftCloudViewer {
  constructor(hostEl, labelsEl, statusEl, onPinSelect = null) {
    this.hostEl = hostEl;
    this.labelsEl = labelsEl;
    this.statusEl = statusEl;
    this.onPinSelect = onPinSelect;
    this.state = {
      redDots: true,
      tint: true,
      cameras: true,
      ray: true,
      autoOrbit: true,
    };
    this.currentMeta = null;
    this.scene = null;
    this.pins = [];
    this.highlightedId = null;
    this.loadSeq = 0;
    this.fly = null;
    this.target = [0, 0, 0];
    this.sph = { r: 4, az: 0, el: 0.3 };
    this.pose = null;
    this.reach = 4;
    this.swayT = 0;
    this.swayAt = [0, 0];
    this.dragging = false;
    this.t = 0;
    this.dprCap = DPR_MAX;
    this.ms = 0;
    this.frames = 0;
    this.slow = 0;
    this.nextAt = 0;
    this.dirty = true;

    this.canvas = document.createElement("canvas");
    this.canvas.style.display = "block";
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.hostEl.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this.raster = new CloudRaster();

    this._bindPointer();
    this._inView = true;
    if (typeof IntersectionObserver !== "undefined") {
      this._io = new IntersectionObserver((es) => {
        this._inView = es.some((e) => e.isIntersecting);
        this.dirty = true;
      }, { threshold: 0.01 });
      this._io.observe(this.hostEl);
    }
    this._last = performance.now();
    requestAnimationFrame((t) => this._loop(t));
  }

  _bindPointer() {
    const c = this.canvas;
    let lx = 0, ly = 0;
    c.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      this.fly = null;
      this.pose = null;
      this._still();
      lx = e.clientX;
      ly = e.clientY;
      c.setPointerCapture?.(e.pointerId);
    });
    c.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX;
      ly = e.clientY;
      this.sph.az -= dx * 0.008;
      this.sph.el = clamp(this.sph.el + dy * 0.008, LOOK.elMin, LOOK.elMax);
      this.dirty = true;
    });
    const end = () => { this.dragging = false; };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
    const onWheel = (e) => {
      if (!this.currentMeta) return;
      e.preventDefault();
      this.fly = null;
      this.pose = null;
      this._still();
      const r0 = this.currentMeta.orbit_r;
      this.sph.r = clamp(this.sph.r * Math.exp(e.deltaY * 0.0012), Math.max(0.25, r0 * 0.22), Math.max(4, r0 * 3.2, this.reach * 1.25));
      this.dirty = true;
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    this.labelsEl.addEventListener("wheel", onWheel, { passive: false });
  }

  _eye() {
    const { r, az, el } = this.sph;
    return [
      this.target[0] + r * Math.cos(el) * Math.sin(az),
      this.target[1] + r * Math.sin(el),
      this.target[2] + r * Math.cos(el) * Math.cos(az),
    ];
  }

  _setView(eye, target) {
    this.target = target.slice();
    const d = sub(eye, target);
    const r = Math.hypot(d[0], d[1], d[2]) || 1;
    this.sph = { r, az: Math.atan2(d[0], d[2]), el: Math.asin(clamp(d[1] / r, -1, 1)) };
    this._still();
    for (const p of this.pins) p.slot = undefined;
    this.dirty = true;
  }

  _still() {
    this.swayT = 0;
    this.swayAt = [0, 0];
  }

  _fit(preset) {
    const v = fitView(this.scene, preset, Math.max(10, this.hostEl.clientWidth), Math.max(10, this.hostEl.clientHeight));
    const d = sub(v.eye, v.target);
    this.reach = Math.hypot(d[0], d[1], d[2]);
    this.pose = preset;
    return v;
  }

  setOption(key, value) {
    this.state[key] = value;
    if (key === "tint") this._build();
    if (key === "autoOrbit") this._still();
    this.dirty = true;
  }

  flyToPreset(preset = "default") {
    if (!this.scene) return;
    const v = this._fit(preset);
    this.fly = { e0: this._eye(), t0: this.target.slice(), e1: v.eye, t1: v.target, start: this.t, dur: 0.7 };
  }

  resetCamera() {
    this.flyToPreset("default");
  }

  highlightCandidate(candId) {
    this.highlightedId = candId;
    for (const p of this.pins) p.el.classList.toggle("highlighted", candId !== null && p.candId === candId);
    this.dirty = true;
  }

  async loadScene(tag) {
    const token = ++this.loadSeq;
    this.statusEl.textContent = "Loading 3D point cloud…";
    this.statusEl.classList.remove("hidden");
    try {
      const scene = await loadCloud(tag);
      if (token !== this.loadSeq) return null;
      this._mount(scene);
      this.statusEl.classList.add("hidden");
      return scene.meta;
    } catch (err) {
      if (token === this.loadSeq) this.statusEl.textContent = "3D scene load error: " + err.message;
      return null;
    }
  }

  _mount(scene) {
    this.scene = scene;
    this.currentMeta = scene.meta;
    this.fly = null;
    this.highlightedId = null;
    this._build();
    const v = this._fit("default");
    this._setView(v.eye, v.target);

    this.labelsEl.innerHTML = "";
    this.pins = [];
    const addPin = (pos, text, cls, groupKey, candId = null) => {
      const el = document.createElement("div");
      el.className = `i3d-pin ${cls}`;
      el.textContent = text;
      if (candId !== null) {
        el.style.pointerEvents = "auto";
        el.style.cursor = "pointer";
        el.addEventListener("mouseenter", () => {
          this.highlightCandidate(candId);
          if (this.onPinSelect) this.onPinSelect(candId);
        });
        el.addEventListener("mouseleave", () => {
          this.highlightCandidate(null);
          if (this.onPinSelect) this.onPinSelect(null);
        });
      }
      this.labelsEl.appendChild(el);
      this.pins.push({ pos, el, groupKey, candId, kind: cls });
    };
    const meta = scene.meta;
    addPin(meta.exo_cam.origin, "Exo", "exo", "cameras");
    addPin(meta.ego_cam.origin, "Ego", "ego", "cameras");
    const w = meta.candidates.find((c) => c.is_wearer && c.pos);
    if (w) addPin(w.pos, `Wearer #${w.id}`, "wearer", "ray", w.id);
    for (const c of meta.candidates) {
      if (c.is_wearer || !c.pos) continue;
      addPin(c.pos, `#${c.id}`, "other", "redDots", c.id);
    }
  }

  _build() {
    if (!this.scene) return;
    this.raster.build(this.scene, { tint: this.state.tint });
    this.dirty = true;
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);
    const cssW = Math.max(10, this.hostEl.clientWidth);
    const cssH = Math.max(10, this.hostEl.clientHeight);
    const B = this.raster.resize(cssW, cssH, dpr);
    if (this.canvas.width !== B.pw || this.canvas.height !== B.ph) {
      this.canvas.width = B.pw;
      this.canvas.height = B.ph;
      this.dirty = true;
    }
    if (this.sized !== cssW * 8192 + cssH) {
      this.sized = cssW * 8192 + cssH;
      if (this.pose && !this.fly) {
        const v = this._fit(this.pose);
        this._setView(v.eye, v.target);
      }
    }
    return B;
  }

  _camera(eye, target, cssW, cssH) {
    const f = norm(sub(target, eye));
    let r = cross(f, [0, 1, 0]);
    if (Math.hypot(r[0], r[1], r[2]) < 1e-6) r = [1, 0, 0];
    r = norm(r);
    const u = cross(r, f);
    const fl = (cssH * 0.5) / Math.tan(FOV / 2);
    return { eye, f, r, u, fl, cx: cssW * 0.5, cy: cssH * 0.5 };
  }

  _proj(cam, p) {
    const d = sub(p, cam.eye);
    const z = dot(d, cam.f);
    if (z <= NEAR) return null;
    return [cam.cx + (dot(d, cam.r) / z) * cam.fl, cam.cy - (dot(d, cam.u) / z) * cam.fl, z];
  }

  _seg(cam, a, b) {
    const za = dot(sub(a, cam.eye), cam.f), zb = dot(sub(b, cam.eye), cam.f);
    if (za <= NEAR && zb <= NEAR) return null;
    let p = a, q = b;
    if (za <= NEAR) p = lerp3(a, b, (NEAR - za) / (zb - za) + 1e-4);
    if (zb <= NEAR) q = lerp3(b, a, (NEAR - zb) / (za - zb) + 1e-4);
    const pa = this._proj(cam, p), pb = this._proj(cam, q);
    return pa && pb ? [pa, pb] : null;
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.1, Math.max(0, (now - this._last) / 1000));
    this._last = now;
    if (!this._inView || !this.raster.draw || document.hidden) return;
    this.t += dt;
    const B = this._resize();

    let eye, target;
    if (this.fly) {
      const raw = Math.min(1, (this.t - this.fly.start) / this.fly.dur);
      const u = 1 - Math.pow(1 - raw, 3);
      eye = lerp3(this.fly.e0, this.fly.e1, u);
      target = lerp3(this.fly.t0, this.fly.t1, u);
      if (raw >= 1) {
        this._setView(this.fly.e1, this.fly.t1);
        this.fly = null;
      }
      this.dirty = true;
    } else {
      if (this.state.autoOrbit && !this.dragging) {
        this.swayT += dt;
        const at = sway(this.swayT);
        this.sph.az += at[0] - this.swayAt[0];
        this.sph.el = clamp(this.sph.el + at[1] - this.swayAt[1], LOOK.elMin, LOOK.elMax);
        this.swayAt = at;
        this.dirty = true;
      }
      eye = this._eye();
      target = this.target;
    }
    if (!this.dirty || now < this.nextAt) return;
    this.dirty = false;
    const t0 = performance.now();
    this._render(eye, target, B);
    this.ms = performance.now() - t0;
    this.nextAt = now + this.ms * 1.5;
    this.frames++;
    if (this.frames <= 12) return;
    if (this.ms > SLOW_MS) this.slow++;
    if (this.frames < 32) return;
    if (this.slow >= 14 && B.dpr > 1) {
      this.dprCap = Math.max(1, B.dpr - DPR_STEP);
      this.dirty = true;
    }
    this.frames = 0;
    this.slow = 0;
  }

  _grid(cam, meta) {
    const ctx = this.ctx;
    const { center, reach } = this.scene.frame;
    const gs = reach * LOOK.floor;
    const gx = center[0], gz = center[2];
    const yf = meta.y_floor;
    const tilt = clamp((Math.abs(cam.eye[1] - yf) / (Math.hypot(cam.eye[0] - gx, cam.eye[1] - yf, cam.eye[2] - gz) || 1) - 0.05) / 0.2, 0, 1);
    if (tilt <= 0) return;
    const N = 10, S = 12;
    const paths = Array.from({ length: 6 }, () => []);
    for (let k = -N; k <= N; k++) {
      const o = (k / N) * gs;
      for (let j = 0; j < S * 2; j++) {
        const u0 = (j / S - 1) * gs, u1 = ((j + 1) / S - 1) * gs;
        const um = (u0 + u1) / 2;
        const a = 1 - clamp((Math.hypot(o, um) / gs - 0.3) / 0.68, 0, 1);
        if (a <= 0.02) continue;
        const b = Math.min(5, Math.floor(a * a * 6));
        const s1 = this._seg(cam, [gx + u0, yf, gz + o], [gx + u1, yf, gz + o]);
        if (s1) paths[b].push(s1);
        const s2 = this._seg(cam, [gx + o, yf, gz + u0], [gx + o, yf, gz + u1]);
        if (s2) paths[b].push(s2);
      }
    }
    ctx.strokeStyle = PALETTE.grid;
    ctx.lineWidth = 0.8;
    for (let b = 0; b < 6; b++) {
      if (!paths[b].length) continue;
      ctx.globalAlpha = (0.14 + 0.62 * ((b + 0.5) / 6)) * tilt;
      ctx.beginPath();
      for (const s of paths[b]) {
        ctx.moveTo(s[0][0], s[0][1]);
        ctx.lineTo(s[1][0], s[1][1]);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  _render(eye, target, B) {
    const { pw, ph, cssW, cssH, dpr } = B;
    const ctx = this.ctx;
    const cam = this._camera(eye, target, cssW, cssH);
    const meta = this.currentMeta;
    const R = meta.orbit_r || 3;
    const slack = R * 0.004;
    const d = sub(eye, target);

    this.raster.render(cam, Math.hypot(d[0], d[1], d[2]), R);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    this._grid(cam, meta);
    this.raster.compose(ctx);

    const line = (a, b, color, width, alpha = 1, dash = null) => {
      const s = this._seg(cam, a, b);
      if (!s) return;
      const [p, q] = s;
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const steps = Math.max(1, Math.min(160, Math.ceil(len / 6)));
      const ip = 1 / p[2], iq = 1 / q[2];
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      let run = 0, state = null;
      const flush = (end) => {
        const t0 = run / steps, t1 = end / steps;
        ctx.globalAlpha = alpha * (state ? LOOK.hidden : 1);
        ctx.beginPath();
        ctx.moveTo(p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0);
        ctx.lineTo(p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1);
        ctx.stroke();
      };
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const h = this.raster.hidden(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, 1 / (ip + (iq - ip) * t), slack);
        if (state === null) state = h;
        if (h !== state) {
          flush(i);
          run = i;
          state = h;
        }
      }
      flush(steps);
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
    };
    const dotAt = (p, fill, r, rim = 1.4) => {
      const q = this._proj(cam, p);
      if (!q) return null;
      ctx.beginPath();
      ctx.arc(q[0], q[1], r + rim, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(q[0], q[1], r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      return q;
    };

    if (this.state.cameras) {
      for (const [spec, color] of [[meta.exo_cam, PALETTE.exo], [meta.ego_cam, PALETTE.ego]]) {
        const o = spec.origin, cs = spec.corners;
        const pc = cs.map((c) => this._proj(cam, c));
        if (pc.every(Boolean)) {
          ctx.globalAlpha = LOOK.planeFill;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(pc[0][0], pc[0][1]);
          for (let i = 1; i < 4; i++) ctx.lineTo(pc[i][0], pc[i][1]);
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        for (let i = 0; i < 4; i++) {
          line(o, cs[i], color, LOOK.frustumPx);
          line(cs[i], cs[(i + 1) % 4], color, LOOK.frustumPx);
        }
        line(lerp3(cs[0], cs[1], 0.5), spec.tip, color, LOOK.frustumPx);
      }
    }

    if (this.state.ray) line(meta.ray.start, meta.ray.end, PALETTE.ego, LOOK.rayPx);

    if (this.state.cameras) {
      dotAt(meta.exo_cam.origin, PALETTE.exo, 2.8);
      dotAt(meta.ego_cam.origin, PALETTE.ego, 2.8);
    }

    const showW = this.state.ray || this.state.redDots;
    for (const c of meta.candidates) {
      if (!c.pos) continue;
      if (c.is_wearer) {
        if (!showW) continue;
        const q = dotAt(c.pos, PALETTE.wear, 3.2);
        if (q) {
          ctx.beginPath();
          ctx.arc(q[0], q[1], 10, 0, Math.PI * 2);
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 3.4;
          ctx.stroke();
          ctx.strokeStyle = PALETTE.wear;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      } else if (this.state.redDots) {
        dotAt(c.pos, PALETTE.other, 2.8);
      }
    }

    if (this.highlightedId !== null) {
      const c = meta.candidates.find((x) => x.id === this.highlightedId && x.pos);
      if (c) {
        const col = c.is_wearer ? PALETTE.wear : PALETTE.other;
        line(meta.exo_cam.origin, c.pos, col, 1.2, 0.95, [5, 4]);
        const q = this._proj(cam, c.pos);
        if (q) {
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(q[0], q[1], 14, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    for (const p of this.pins) {
      let show = true;
      if (p.groupKey === "cameras" && !this.state.cameras) show = false;
      if (p.groupKey === "ray" && !showW) show = false;
      if (p.groupKey === "redDots" && !this.state.redDots) show = false;
      const q = show ? this._proj(cam, p.pos) : null;
      p.at = q && q[0] >= 6 && q[0] <= cssW - 6 && q[1] >= 12 && q[1] <= cssH - 12 ? q : null;
    }
    settlePins(this.pins, cssW, cssH);
  }
}
