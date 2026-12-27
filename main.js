import { PALETTE, LOOK, CloudRaster, loadCloud, settlePins } from "./cloudfx.js?v=20261227a";

const DEFAULT_SCENES = [
  { tag: "egohumans", title: "Real Humans · Outdoor Tagging", short: "Real Humans", badge: "Real · L2", isReal: true },
  { tag: "wild_animals", title: "Wild Animals · Lions", short: "Wild Lions", badge: "Unseen Wearer · L3", isReal: false },
  { tag: "indoor_humans", title: "Indoor Multi-Person", short: "Indoor Humans", badge: "Simulated · L1", isReal: false },
  { tag: "robot_vacuum", title: "Robot Vacuums", short: "Robot Vacuums", badge: "Unseen Wearer · L3", isReal: false },
  { tag: "outdoor_humans", title: "Outdoor Forest", short: "Outdoor Forest", badge: "Simulated · L1", isReal: false },
  { tag: "underwater", title: "Underwater Sea Turtles", short: "Sea Turtles", badge: "Unseen Wearer · L3", isReal: false },
];

const SCENE_INFO = {
  egohumans: { label: "Humans", name: "EgoHumans", lvl: "L2" },
  v2xreal: { label: "Vehicles", name: "V2X-Real", lvl: "L3" },
  droid: { label: "Robot arm", name: "DROID", lvl: "L3" },
  egohumans_fencing: { label: "Fencing", name: "EgoHumans · fencing", lvl: "L2" },
  aloha: { label: "Dual arms", name: "ALOHA", lvl: "L3" },
  wild_animals: { label: "Lions", name: "Lions", lvl: "L3" },
  indoor_humans: { label: "Indoor", name: "Indoor room", lvl: "L1" },
  robot_vacuum: { label: "Vacuums", name: "Robot vacuums", lvl: "L3" },
  outdoor_humans: { label: "Forest", name: "Forest", lvl: "L1" },
  underwater: { label: "Sea turtles", name: "Sea turtles", lvl: "L3" },
};

let SCENES = [...DEFAULT_SCENES];

const $ = (id) => document.getElementById(id);
const clamp = (x) => Math.max(0, Math.min(1, x));
const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
const easeInOut = (x) => {
  const c = clamp(x);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};
const sceneInfo = (sc) => SCENE_INFO[sc.tag] || { label: sc.short, name: sc.title, lvl: "" };

const lightbox = {
  el: $("lightbox"),
  img: $("lightboxImg"),
  title: $("lightboxTitle"),
  sub: $("lightboxSub"),
  open(src, title, sub = "") {
    if (!this.el) return;
    this.img.style.width = "";
    this.img.onload = () => {
      const w = this.img.naturalWidth, h = this.img.naturalHeight;
      const s = Math.min(1.8, (0.92 * window.innerWidth) / w, (0.76 * window.innerHeight) / h);
      this.img.style.width = `${Math.round(w * s)}px`;
    };
    this.img.src = src;
    this.title.textContent = title || "";
    this.sub.textContent = sub || "";
    this.el.classList.add("open");
    document.body.style.overflow = "hidden";
  },
  close() {
    if (!this.el) return;
    this.el.classList.remove("open");
    document.body.style.overflow = "";
  },
};

function initLightbox() {
  const closeBtn = $("lightboxClose");
  if (closeBtn) closeBtn.addEventListener("click", () => lightbox.close());
  if (lightbox.el) {
    lightbox.el.addEventListener("click", (e) => {
      if (e.target === lightbox.el) lightbox.close();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") lightbox.close();
  });
  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-lightbox]");
    if (!target) return;
    lightbox.open(
      target.getAttribute("data-lightbox"),
      target.getAttribute("data-lb-title") || "",
      target.getAttribute("data-lb-sub") || ""
    );
  });
}

function buildSceneStrip(container, scenes, onSelect) {
  container.innerHTML = "";
  return scenes.map((sc, idx) => {
    const info = sceneInfo(sc);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "scene-btn";
    btn.setAttribute("aria-label", `Show ${sc.title}`);
    btn.setAttribute("aria-pressed", "false");
    btn.innerHTML = `
      <span class="scene-thumb"><img src="./assets/cards/${sc.tag}_exo_raw.jpg" alt="" loading="lazy">${sc.isReal ? '<i class="real-tag">REAL</i>' : ""}</span>
      <span class="scene-name">${info.label}</span>
    `;
    btn.addEventListener("click", () => onSelect(idx));
    container.appendChild(btn);
    return btn;
  });
}

async function initDemo() {
  const host = $("i3dCanvasHost");
  const labels = $("i3dLabelsLayer");
  const status = $("i3dStatus");
  const stageWrap = $("i3dStageWrap");
  const strip = $("i3dThumbs");
  const exoImg = $("i3dExoImg");
  const egoImg = $("i3dEgoImg");
  const readoutList = $("i3dReadoutList");
  const sceneTitle = $("i3dSceneTitle");
  const overlayBtn = $("btn2DOverlay");
  if (!host || !strip) return;
  const scenes = SCENES.filter((sc) => sc.cloud !== false);

  const rows = new Map();
  const onPin = (candId) => {
    rows.forEach((el, id) => el.classList.toggle("active-hi", candId !== null && id === candId));
  };
  const hasWebGL = (() => {
    try {
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl2") || c.getContext("webgl"));
    } catch (_) {
      return false;
    }
  })();
  const ver = new URL(import.meta.url).search;
  let viewer = null;
  if (hasWebGL) {
    try {
      const mod = await Promise.race([
        import(`./viewer3d.js${ver}`),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 10000)),
      ]);
      viewer = new mod.EgoRay3DViewer(host, labels, status, onPin);
    } catch (_) {
      host.innerHTML = "";
      viewer = null;
    }
  }
  if (!viewer) {
    const { SoftCloudViewer } = await import(`./softview.js${ver}`);
    viewer = new SoftCloudViewer(host, labels, status, onPin);
  }

  let activeIdx = 0;
  let show2DAnn = true;

  function update2DImages() {
    const sc = scenes[activeIdx];
    const suf = show2DAnn ? "ann" : "raw";
    exoImg.src = `./assets/cards/${sc.tag}_exo_${suf}.jpg`;
    egoImg.src = `./assets/cards/${sc.tag}_ego_${suf}.jpg`;
  }

  function renderReadout(meta) {
    readoutList.innerHTML = "";
    rows.clear();
    const cands = (meta.candidates || []).slice(0, 4);
    const maxScore = Math.max(1.0, ...cands.map((c) => (Number.isFinite(c.score) ? c.score : 0)));
    for (const c of cands) {
      const pct = Math.max(4, Math.min(100, (c.score / maxScore) * 100));
      const row = document.createElement("div");
      row.className = `i3d-row ${c.is_wearer ? "wearer" : "other"}`;
      row.innerHTML = `
        <span class="cid">#${c.id}</span>
        <div class="i3d-bar-track"><div class="i3d-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
        <span class="val">${c.angle.toFixed(1)}° · ${c.score.toFixed(2)}</span>
      `;
      row.addEventListener("mouseenter", () => {
        row.classList.add("active-hi");
        viewer.highlightCandidate(c.id);
      });
      row.addEventListener("mouseleave", () => {
        row.classList.remove("active-hi");
        viewer.highlightCandidate(null);
      });
      readoutList.appendChild(row);
      rows.set(c.id, row);
    }
  }

  const buttons = buildSceneStrip(strip, scenes, (idx) => select(idx));

  async function select(idx) {
    activeIdx = (idx + scenes.length) % scenes.length;
    const sc = scenes[activeIdx];
    const info = sceneInfo(sc);
    if (sceneTitle) {
      sceneTitle.innerHTML = `${info.name}<span>${sc.isReal ? "Real" : "Sim"}${info.lvl ? " · " + info.lvl : ""}</span>`;
    }
    update2DImages();
    buttons.forEach((b, i) => {
      const on = i === activeIdx;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll(".i3d-preset-btn").forEach((b) => b.classList.toggle("active", b.dataset.preset === "default"));
    const meta = await viewer.loadScene(sc.tag);
    if (meta) renderReadout(meta);
  }

  if (overlayBtn) {
    overlayBtn.addEventListener("click", () => {
      show2DAnn = !show2DAnn;
      overlayBtn.classList.toggle("on", show2DAnn);
      overlayBtn.setAttribute("aria-pressed", String(show2DAnn));
      update2DImages();
    });
  }

  document.querySelectorAll(".i3d-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".i3d-preset-btn").forEach((b) => b.classList.toggle("active", b === btn));
      viewer.flyToPreset(btn.dataset.preset);
    });
  });

  for (const def of [
    { id: "togRay", key: "ray" },
    { id: "togCams", key: "cameras" },
    { id: "togOrbit", key: "autoOrbit" },
  ]) {
    const el = $(def.id);
    if (!el) continue;
    el.addEventListener("click", () => {
      const next = !viewer.state[def.key];
      viewer.setOption(def.key, next);
      el.classList.toggle("on", next);
      el.setAttribute("aria-pressed", String(next));
    });
  }

  const resetBtn = $("btnResetView");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      document.querySelectorAll(".i3d-preset-btn").forEach((b) => b.classList.toggle("active", b.dataset.preset === "default"));
      viewer.resetCamera();
    });
  }

  const fsBtn = $("btnFullscreen");
  if (fsBtn && stageWrap) {
    fsBtn.addEventListener("click", () => {
      if (!document.fullscreenElement) {
        stageWrap.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
  }

  select(0);
}

const THEATER_ACTS = [
  { dur: 8.5, title: "VGGT-Ω lifts the image pair to <b>3D</b>" },
  { dur: 10.0, title: "A <b>training-free</b> readout finds the wearer" },
  { dur: 7.0, title: "The lowest score answers <b>all three tracks</b>" },
  { dur: 8.5, title: "<b>Pose labels</b> alone train the LoRA" },
  { dur: 8.0, title: "Test-time adaptation needs <b>no labels</b>" },
];

function loadMathImage(name) {
  const img = new Image();
  img.src = `./assets/math/${name}.svg`;
  img.alt = "";
  return img;
}

const ACTB = {
  target: [0.32, -0.06, 0.32],
  dist: 4.55,
  az: 0.24,
  swing: 0.34,
  el: 0.46,
  nod: 0.06,
  fov: 42,
  arc: 0.556,
  top: 40,
  edge: 8,
};

function actBLens(az, el, D) {
  const t = ACTB.target;
  const eye = [t[0] + D * Math.cos(el) * Math.sin(az), t[1] + D * Math.sin(el), t[2] + D * Math.cos(el) * Math.cos(az)];
  const f = [(t[0] - eye[0]) / D, (t[1] - eye[1]) / D, (t[2] - eye[2]) / D];
  const rl = Math.hypot(f[0], f[2]);
  const r = [-f[2] / rl, 0, f[0] / rl];
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return { eye, f, r, u };
}

function actBCast(cam, q) {
  const dx = q[0] - cam.eye[0], dy = q[1] - cam.eye[1], dz = q[2] - cam.eye[2];
  const z = dx * cam.f[0] + dy * cam.f[1] + dz * cam.f[2];
  return [(dx * cam.r[0] + dy * cam.r[1] + dz * cam.r[2]) / z, -(dx * cam.u[0] + dy * cam.u[1] + dz * cam.u[2]) / z, z];
}

function actBFrame(meta, w, h, fl, k) {
  const { start, end } = meta.ray;
  const marks = [
    [meta.exo_cam.origin, 10, 14 + 40 * k, 14, 14],
    [meta.ego_cam.origin, 18, 18, 16 + 30 * k, 10],
    [start.map((v, i) => (v + end[i]) / 2), 22 + 50 * k, 0, 0, 0],
  ];
  for (const c of meta.candidates) {
    if (c.pos) marks.push(c.is_wearer ? [c.pos, 17 + 82 * k, 14, 14, 14] : [c.pos, 8, 10 + 30 * k, 14, 14]);
  }
  const span = (cam) => {
    const s = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [q, left, right, up, down] of marks) {
      const c = actBCast(cam, q);
      s[0] = Math.min(s[0], c[0] * fl - left);
      s[1] = Math.max(s[1], c[0] * fl + right);
      s[2] = Math.min(s[2], c[1] * fl - up);
      s[3] = Math.max(s[3], c[1] * fl + down);
    }
    return s;
  };
  const spans = (D) => {
    const all = [];
    for (const side of [-1, 0, 1]) {
      for (const tilt of [-1, 0, 1]) all.push(span(actBLens(ACTB.az + side * ACTB.swing, ACTB.el + tilt * ACTB.nod, D)));
    }
    return all;
  };
  const x0 = ACTB.edge, x1 = w - ACTB.edge, y0 = ACTB.top, y1 = h - ACTB.edge;
  const cx = w * 0.5, cy = h * 0.52;
  if (spans(ACTB.dist).every((s) => cx + s[0] >= x0 && cx + s[1] <= x1 && cy + s[2] >= y0 && cy + s[3] <= y1)) {
    return { w, h, D: ACTB.dist, centre: () => [cx, cy] };
  }
  let near = ACTB.dist / 2, far = ACTB.dist * 4;
  for (let i = 0; i < 20; i++) {
    const D = (near + far) / 2;
    if (spans(D).every((s) => s[1] - s[0] <= x1 - x0 && s[3] - s[2] <= y1 - y0)) far = D;
    else near = D;
  }
  return {
    w, h, D: far,
    centre: (cam) => {
      const s = span(cam);
      return [(x0 + x1 - s[0] - s[1]) / 2, (y0 + y1 - s[2] - s[3]) / 2];
    },
  };
}

function createActBPointCloud(canvas, layer) {
  const ctx = canvas.getContext("2d");
  const raster = new CloudRaster();
  const pins = [];
  const pin = {};
  let meta = null;
  let view = null;
  let scale = 0;
  let nextAt = 0;
  let lastKey = "";

  const addPin = (name, kind, cls, body, color) => {
    const el = document.createElement("div");
    el.className = `i3d-pin ${cls}`;
    el.style.display = "none";
    if (color) el.style.setProperty("--pin", color);
    el.append(body);
    layer.appendChild(el);
    pin[name] = { el, kind, at: null, img: cls === "note" ? body : null };
    pins.push(pin[name]);
  };
  const addNote = (name, kind, file, color, height) => {
    const img = loadMathImage(file);
    img.style.setProperty("--h", `${height}px`);
    addPin(name, kind, "note", img, color);
  };
  const drawn = (q) => !q.img || (q.img.complete && q.img.naturalWidth > 0);

  loadCloud("egohumans").then((scene) => {
    raster.build(scene, { fade: 0.34, filter: (x, y, z) => y <= 1.45 && z >= -2.3 && z <= 2.6 });
    for (const c of scene.meta.candidates) {
      if (!c.pos) continue;
      if (c.is_wearer) addPin(`#${c.id}`, "wearer", "wearer", `Wearer #${c.id}`);
      else addPin(`#${c.id}`, "other", "other", `#${c.id}`);
    }
    addPin("exo", "exo", "exo", "Exo");
    addNote("c", "over", "c_hat", PALETTE.ego, 22);
    addNote("e", "aside", "e_exo", PALETTE.ego, 22);
    addNote("phi", "note", "phi_u", PALETTE.violet, 19);
    addNote("d", "note", "d_u", PALETTE.ink2, 22);
    meta = scene.meta;
  }).catch(() => {});

  function render(p, time) {
    const now = performance.now();
    if (now < nextAt) return;
    const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
    if (cssW < 40 || cssH < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const ready = pins.filter(drawn).length;
    const key = [p.toFixed(3), time.toFixed(2), cssW, cssH, dpr, meta ? 1 : 0, ready].join("|");
    if (key === lastKey) return;
    lastKey = key;
    const pw = Math.round(cssW * dpr), ph = Math.round(cssH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!meta) {
      ctx.save();
      ctx.fillStyle = PALETTE.muted;
      ctx.font = '500 13px "Inter Variable", Inter, sans-serif';
      ctx.textAlign = "center";
      ctx.fillText("Loading point cloud…", cssW * 0.5, cssH * 0.5);
      ctx.restore();
      return;
    }

    const k = Math.max(0.74, Math.min(1, cssW / 620));
    if (k !== scale) {
      scale = k;
      layer.style.setProperty("--k", k.toFixed(3));
      for (const q of pins) q.w = 0;
    }
    const fl = (cssH * 0.5) / Math.tan((ACTB.fov * Math.PI) / 360);
    if (!view || view.w !== cssW || view.h !== cssH) view = actBFrame(meta, cssW, cssH, fl, k);
    const D = view.D;
    const cam = actBLens(ACTB.az + ACTB.swing * Math.sin(time * 0.38), ACTB.el + ACTB.nod * Math.sin(time * 0.29 + 0.7), D);
    cam.fl = fl;
    [cam.cx, cam.cy] = view.centre(cam);
    const proj = (q) => {
      const c = actBCast(cam, q);
      return c[2] <= 0.1 ? null : [cam.cx + c[0] * fl, cam.cy + c[1] * fl, c[2]];
    };

    raster.resize(cssW, cssH, dpr);
    raster.render(cam, D, meta.orbit_r || 3);

    const yf = meta.y_floor;
    const G = 2.08, S = 8;
    ctx.strokeStyle = PALETTE.grid;
    ctx.lineWidth = 0.8;
    for (let band = 0; band < 3; band++) {
      ctx.globalAlpha = 0.22 + 0.24 * band;
      ctx.beginPath();
      for (let i = -4; i <= 4; i++) {
        const o = i * 0.52;
        for (let j = 0; j < S; j++) {
          const u0 = (j / S) * 2 * G - G, u1 = ((j + 1) / S) * 2 * G - G;
          const fade = 1 - clamp((Math.hypot(o, (u0 + u1) / 2) / G - 0.3) / 0.7);
          if (fade <= 0.02 || Math.min(2, Math.floor(fade * 3)) !== band) continue;
          const a1 = proj([u0, yf, o]), b1 = proj([u1, yf, o]);
          if (a1 && b1) { ctx.moveTo(a1[0], a1[1]); ctx.lineTo(b1[0], b1[1]); }
          const a2 = proj([o, yf, u0]), b2 = proj([o, yf, u1]);
          if (a2 && b2) { ctx.moveTo(a2[0], a2[1]); ctx.lineTo(b2[0], b2[1]); }
        }
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    raster.compose(ctx);

    const ink = (color, width) => {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = width + 2.2;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };

    const dot = (q, fill, rad) => {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(q[0], q[1], rad + 1.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = fill;
      ctx.beginPath(); ctx.arc(q[0], q[1], rad, 0, Math.PI * 2); ctx.fill();
    };

    const frustum = (spec, color, alpha) => {
      const po = proj(spec.origin);
      const pcs = spec.corners.map(proj);
      const ptip = proj(spec.tip);
      if (alpha <= 0.01 || !po || pcs.some((c) => !c)) return po;
      ctx.save();
      ctx.lineJoin = "round";
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha * LOOK.planeFill;
      ctx.beginPath();
      ctx.moveTo(pcs[0][0], pcs[0][1]);
      for (let i = 1; i < 4; i++) ctx.lineTo(pcs[i][0], pcs[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (const pc of pcs) { ctx.moveTo(po[0], po[1]); ctx.lineTo(pc[0], pc[1]); }
      ctx.moveTo(pcs[0][0], pcs[0][1]);
      for (let i = 1; i <= 4; i++) ctx.lineTo(pcs[i % 4][0], pcs[i % 4][1]);
      if (ptip) {
        ctx.moveTo((pcs[0][0] + pcs[1][0]) * 0.5, (pcs[0][1] + pcs[1][1]) * 0.5);
        ctx.lineTo(ptip[0], ptip[1]);
      }
      ink(color, 1.5);
      dot(po, color, 3.2);
      ctx.restore();
      return po;
    };

    for (const q of pins) q.at = null;
    const place = (q, at, alpha) => {
      if (!at || !drawn(q)) return;
      q.at = at;
      q.el.style.opacity = alpha.toFixed(2);
    };
    const between = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];

    const pExo = frustum(meta.exo_cam, PALETTE.exo, easeOut(p / 0.1));
    const pEgo = frustum(meta.ego_cam, PALETTE.ego, easeOut((p - 0.04) / 0.12));
    place(pin.exo, pExo, easeOut(p / 0.1));
    place(pin.c, pEgo, clamp((p - 0.14) / 0.05));

    const rayProg = easeOut((p - 0.1) / 0.22);
    const rs = meta.ray.start, re = meta.ray.end;
    const ps = proj(rs), pEnd = proj(re);
    if (ps && pEnd) {
      if (rayProg > 0.01) {
        ctx.save();
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(ps[0], ps[1]);
        ctx.lineTo(ps[0] + (pEnd[0] - ps[0]) * rayProg, ps[1] + (pEnd[1] - ps[1]) * rayProg);
        ink(PALETTE.ego, 2);
        ctx.restore();
      }
      place(pin.e, between(ps, pEnd), clamp((rayProg - 0.6) / 0.3));
    }

    const measProg = easeOut((p - 0.26) / 0.22);
    const noteProg = clamp((measProg - 0.7) / 0.3);
    const cands = meta.candidates.filter((c) => c.pos);
    const spot = new Map(cands.map((c) => [c.id, proj(c.pos)]));
    const p1 = spot.get(1), p3 = spot.get(3);
    let arc = null;
    if (pExo && pEgo && p1) {
      const a0 = Math.atan2(pEgo[1] - pExo[1], pEgo[0] - pExo[0]);
      let da = Math.atan2(p1[1] - pExo[1], p1[0] - pExo[0]) - a0;
      if (da > Math.PI) da -= Math.PI * 2;
      if (da < -Math.PI) da += Math.PI * 2;
      arc = { a0, da, r: (ACTB.arc * fl) / D };
      const am = a0 + da * 0.5;
      place(pin.phi, [pExo[0] + arc.r * Math.cos(am), pExo[1] + arc.r * Math.sin(am)], noteProg);
    }
    if (pEgo && p3) place(pin.d, between(pEgo, p3), noteProg);

    if (measProg > 0.01 && pExo) {
      ctx.save();
      ctx.globalAlpha = measProg;
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = "rgba(61, 63, 69, 0.6)";
      ctx.lineWidth = 1.2;
      for (const c of cands) {
        const pc = spot.get(c.id);
        if (c.is_wearer || !pc) continue;
        ctx.beginPath();
        ctx.moveTo(pExo[0], pExo[1]);
        ctx.lineTo(pc[0], pc[1]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (arc) {
        ctx.beginPath();
        ctx.arc(pExo[0], pExo[1], arc.r, arc.a0, arc.a0 + arc.da * measProg, arc.da < 0);
        ink(PALETTE.violet, 1.8);
      }
      if (pEgo && p3) {
        ctx.beginPath();
        ctx.moveTo(pEgo[0], pEgo[1]);
        ctx.lineTo(pEgo[0] + (p3[0] - pEgo[0]) * measProg, pEgo[1] + (p3[1] - pEgo[1]) * measProg);
        ink(PALETTE.ink2, 1.8);
      }
      ctx.restore();
    }

    const lockProg = easeOut((p - 0.44) / 0.16);
    for (const c of cands) {
      const pc = spot.get(c.id);
      if (!pc) continue;
      if (c.is_wearer) {
        if (lockProg > 0.01) {
          ctx.save();
          ctx.globalAlpha = lockProg;
          ctx.beginPath(); ctx.arc(pc[0], pc[1], 12 * k, 0, Math.PI * 2);
          ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3.4; ctx.stroke();
          ctx.strokeStyle = PALETTE.wear; ctx.lineWidth = 1.5; ctx.stroke();
          ctx.restore();
        }
        dot(pc, PALETTE.wear, 4.2);
        place(pin[`#${c.id}`], pc, clamp((lockProg - 0.3) / 0.4));
      } else {
        if (measProg > 0.1) {
          ctx.save();
          ctx.globalAlpha = measProg;
          dot(pc, PALETTE.other, 3.6);
          ctx.restore();
        }
        place(pin[`#${c.id}`], pc, measProg > 0.1 ? measProg : 0);
      }
    }
    settlePins(pins, cssW, cssH);
    nextAt = now + (performance.now() - now) * 1.5;
  }

  return { render };
}

function pointOnPath(path, u) {
  if (!path || !path.getTotalLength) return null;
  const L = path.getTotalLength();
  return path.getPointAtLength(clamp(u) * L);
}

function initMethodExplorer() {
  const shell = $("methodTheater");
  const acts = Array.from(document.querySelectorAll("#theaterStage .theater-act"));
  const steps = Array.from(document.querySelectorAll("#theaterStepper .th-step"));
  const fills = steps.map((s) => s.querySelector(".th-fill"));
  const titleEl = $("theaterTitle");
  const playBtn = $("thPlayPause");
  const playIcon = $("thPlayIcon");
  if (!shell || !acts.length) return;

  const actB = createActBPointCloud($("actBPointCanvas"), $("actBLabels"));
  const actBPhase = $("actBPhaseLbl");
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const aIn = $("aIn");
  const aTokens = $("aTokens");
  const aCols = [0, 1, 2, 3].map((i) => $(`aCol${i}`));
  const aLora = $("aLora");
  const aDots = [0, 1, 2, 3].map((i) => $(`aDot${i}`));
  const aWires = Array.from(document.querySelectorAll('#theaterStage [data-act="0"] path.wire'));
  const aFrExo = $("aFrExo");
  const aFrEgo = $("aFrEgo");
  const aArc = $("aArc");
  const aLabels = [$("aRt"), $("aFexo"), $("aFego")];
  const aDepthReveal = $("aDepthReveal");
  const aDepthScan = $("aDepthScan");

  const bBars = Array.from(document.querySelectorAll("#actBScoreTable .actb-bar i"));
  const bWin = $("actBWinRow");

  const cCards = [0, 1, 2].map((i) => $(`actCCard${i}`));

  const dPred = $("dPred");
  const dPredRay = $("dPredRay");
  const dPredLbl = $("dPredLbl");
  const dErr = $("dErr");
  const dLosses = [0, 1, 2].map((i) => $(`dLoss${i}`));
  const dGradPath = $("dGradPath");
  const dGradDot = $("dGradDot");
  const dLora = $("dLora");
  const dWearers = Array.from(document.querySelectorAll("#dTransfer .d-wearer"));

  const eTrail = $("eTrail");
  const eMarker = $("eMarker");
  const eCards = [$("eCard0"), $("eCard1")];
  const eGain = $("eGain");
  const eWearer = $("eWearer");

  let activeAct = 0;
  let elapsed = 0;
  let globalT = 0;
  let playing = !reduced;
  let inView = true;

  const op = (el, v) => { if (el) el.style.opacity = v.toFixed(3); };
  const moveDot = (dot, path, u, vis) => {
    if (!dot) return;
    const pt = pointOnPath(path, u);
    if (pt) { dot.setAttribute("cx", pt.x.toFixed(1)); dot.setAttribute("cy", pt.y.toFixed(1)); }
    dot.style.opacity = vis.toFixed(3);
  };

  function setAct(idx) {
    activeAct = (idx + THEATER_ACTS.length) % THEATER_ACTS.length;
    elapsed = 0;
    shell.dataset.activeAct = String(activeAct);
    if (titleEl) titleEl.innerHTML = THEATER_ACTS[activeAct].title;
    acts.forEach((a, i) => a.classList.toggle("active", i === activeAct));
    steps.forEach((s, i) => {
      s.classList.toggle("active", i === activeAct);
      s.classList.toggle("done", i < activeAct);
      if (fills[i]) fills[i].style.width = i < activeAct ? "100%" : "0%";
    });
    renderAct(reduced ? 1 : 0);
  }

  function animateA(p) {
    op(aIn, 0.25 + 0.75 * easeOut(p / 0.1));
    const inU = (p - 0.06) / 0.2;
    moveDot(aDots[0], aWires[0], easeInOut(inU), inU > 0 && inU < 1 ? Math.sin(clamp(inU) * Math.PI) : 0);
    moveDot(aDots[1], aWires[1], easeInOut(inU - 0.08), inU > 0.08 && inU < 1.08 ? Math.sin(clamp(inU - 0.08) * Math.PI) : 0);
    op(aTokens, 0.3 + 0.7 * easeOut((p - 0.14) / 0.12));
    aCols.forEach((g, i) => {
      if (!g) return;
      const center = 0.32 + i * 0.085;
      g.classList.toggle("hot", Math.abs(p - center) < 0.05);
      g.classList.toggle("seen", p > center);
    });
    if (aLora) aLora.classList.toggle("hot", (p > 0.36 && p < 0.44) || (p > 0.53 && p < 0.61));
    const outU = (p - 0.62) / 0.16;
    const outVis = outU > 0 && outU < 1 ? Math.sin(clamp(outU) * Math.PI) : 0;
    moveDot(aDots[2], aWires[4], easeInOut(outU), outVis);
    moveDot(aDots[3], aWires[5], easeInOut(outU), outVis);
    const head = easeOut((p - 0.7) / 0.12);
    op(aFrExo, 0.22 + 0.78 * head);
    op(aFrEgo, 0.22 + 0.78 * easeOut((p - 0.74) / 0.12));
    op(aArc, 0.15 + 0.85 * easeOut((p - 0.78) / 0.1));
    aLabels.forEach((l) => op(l, 0.2 + 0.8 * easeOut((p - 0.8) / 0.1)));
    const dw = 248 * easeInOut((p - 0.72) / 0.2);
    if (aDepthReveal) aDepthReveal.setAttribute("width", Math.max(0.01, dw).toFixed(1));
    if (aDepthScan) {
      aDepthScan.setAttribute("x1", (750 + dw).toFixed(1));
      aDepthScan.setAttribute("x2", (750 + dw).toFixed(1));
      aDepthScan.setAttribute("opacity", dw > 2 && dw < 246 ? "0.95" : "0");
    }
  }

  function animateB(p) {
    actB.render(p, reduced ? 0 : globalT);
    if (actBPhase) {
      actBPhase.textContent =
        p < 0.24 ? "camera poses" :
        p < 0.46 ? "epipole ray" :
        p < 0.68 ? "angle & distance" :
                   "wearer found";
    }
    const barU = easeOut((p - 0.2) / 0.3);
    bBars.forEach((b) => { b.style.width = `${(Number(b.dataset.w || 20) * barU).toFixed(1)}%`; });
    if (bWin) bWin.classList.toggle("locked", p >= 0.46);
  }

  function animateC(p) {
    const starts = [0.04, 0.3, 0.56];
    cCards.forEach((c, i) => {
      if (!c) return;
      c.classList.toggle("shown", p >= starts[i]);
      c.classList.toggle("spotlight", p >= starts[i] && (i === 2 || p < starts[i + 1]));
    });
  }

  function animateD(p) {
    const conv = easeInOut((p - 0.12) / 0.6);
    const px = 668 + 48 * conv;
    const py = 96 + 64 * conv;
    if (dPred) dPred.setAttribute("transform", `translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${(-24 * (1 - conv)).toFixed(1)})`);
    if (dPredRay) { dPredRay.setAttribute("x2", px.toFixed(1)); dPredRay.setAttribute("y2", py.toFixed(1)); }
    if (dPredLbl) {
      dPredLbl.setAttribute("x", (px - 140).toFixed(1));
      dPredLbl.setAttribute("y", (py - 50).toFixed(1));
      op(dPredLbl, 1 - clamp((conv - 0.7) / 0.25));
    }
    if (dErr) {
      dErr.textContent = `${(18.4 * Math.pow(1 - conv, 2) + 0.2).toFixed(1)}°`;
      dErr.classList.toggle("ok", conv > 0.85);
    }
    dLosses.forEach((el, i) => el && el.classList.toggle("on", p >= 0.16 + i * 0.12));
    const gU = (p * 3) % 1;
    moveDot(dGradDot, dGradPath, gU, p > 0.22 && p < 0.86 ? Math.sin(gU * Math.PI) : 0);
    if (dLora) dLora.classList.toggle("hot", p > 0.22 && p < 0.86 && gU > 0.8);
    dWearers.forEach((g, i) => op(g, 0.28 + 0.72 * easeOut((p - 0.62 - i * 0.05) / 0.08)));
  }

  function animateE(p) {
    const u = easeInOut((p - 0.12) / 0.56);
    const pt = pointOnPath(eTrail, u);
    if (pt && eMarker) eMarker.setAttribute("transform", `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)})`);
    if (eWearer) eWearer.classList.toggle("hit", u > 0.97);
    if (eCards[0]) eCards[0].classList.toggle("on", p > 0.1 && p < 0.62);
    if (eCards[1]) eCards[1].classList.toggle("on", p > 0.4 && p < 0.92);
    if (eGain) eGain.textContent = `+${(5.5 * easeOut((p - 0.56) / 0.24)).toFixed(1)}`;
  }

  function renderAct(p) {
    if (activeAct === 0) animateA(p);
    else if (activeAct === 1) animateB(p);
    else if (activeAct === 2) animateC(p);
    else if (activeAct === 3) animateD(p);
    else animateE(p);
  }

  const setPlaying = (v) => {
    playing = v;
    if (playIcon) playIcon.setAttribute("href", playing ? "#i-pause" : "#i-play");
    if (playBtn) playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
  };

  steps.forEach((s, i) => s.addEventListener("click", () => setAct(i)));
  $("thPrev")?.addEventListener("click", () => setAct(activeAct - 1));
  $("thNext")?.addEventListener("click", () => setAct(activeAct + 1));
  playBtn?.addEventListener("click", () => setPlaying(!playing));

  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => { inView = es.some((e) => e.isIntersecting); }, { threshold: 0.05 });
    io.observe(shell);
  }

  setPlaying(playing);
  setAct(0);
  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.max(0, Math.min(0.25, (now - last) / 1000));
    last = now;
    if (!inView) return;
    globalT += dt;
    const dur = THEATER_ACTS[activeAct].dur;
    if (playing) {
      elapsed += dt;
      if (elapsed >= dur) {
        setAct(activeAct + 1);
        return;
      }
    }
    const p = reduced ? 1 : clamp(elapsed / dur);
    if (fills[activeAct]) fills[activeAct].style.width = `${(clamp(elapsed / dur) * 100).toFixed(2)}%`;
    renderAct(p);
  }
  requestAnimationFrame(frame);
}

async function initDepthCase() {
  const svg = $("caseSvg");
  const verdict = $("labVerdict");
  const btnAngle = $("labModeAngle");
  const btnDepth = $("labModeEgoRay");
  if (!svg || !btnAngle || !btnDepth) return;

  let meta;
  try {
    meta = await (await fetch("./assets/scenes/wild_animals.json")).json();
  } catch (_) {
    return;
  }
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, parent = svg) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    parent.appendChild(n);
    return n;
  };
  const txt = (x, y, str, cls, parent = svg, anchor = "start") => {
    const t = el("text", { x, y, class: cls, "text-anchor": anchor }, parent);
    t.textContent = str;
    return t;
  };

  const E = meta.exo_cam.origin, C = meta.ego_cam.origin;
  const ux = C[0] - E[0], uz = C[2] - E[2];
  const Lw = Math.hypot(ux, uz);
  const along = (p) => ((p[0] - E[0]) * ux + (p[2] - E[2]) * uz) / Lw;
  const side = (p) => ((p[0] - E[0]) * -uz + (p[2] - E[2]) * ux) / Lw;

  const X0 = 112, Y0 = 250, L = 520;
  const place = (c) => {
    const phi = (c.angle * Math.PI) / 180;
    const d = Math.max(0.02, c.score - 3 * Math.sin(phi));
    const root = Math.sqrt(Math.max(0, Math.cos(phi) ** 2 - 1 + d * d));
    const behind = along(c.pos) > Lw;
    const r = Math.cos(phi) + (behind ? root : -root);
    const sgn = side(c.pos) < 0 ? -1 : 1;
    return { ...c, d, x: X0 + r * L * Math.cos(phi), y: Y0 + sgn * r * L * Math.sin(phi) };
  };
  const cands = meta.candidates.map(place);
  const wearer = cands.find((c) => c.is_wearer);
  const rival = cands.filter((c) => !c.is_wearer).sort((a, b) => a.score - b.score)[0];
  const cx = X0 + L;

  svg.innerHTML = "";
  const defs = el("defs");
  const pat = el("pattern", { id: "caseGrid", width: 28, height: 28, patternUnits: "userSpaceOnUse" }, defs);
  el("path", { d: "M28 0H0V28", fill: "none", stroke: "#f1efe9", "stroke-width": 1 }, pat);
  const clip = el("clipPath", { id: "caseInsetClip" }, defs);
  el("rect", { x: 20, y: 20, width: 224, height: 126, rx: 8 }, clip);
  el("rect", { x: 0, y: 0, width: 1120, height: 420, rx: 10, fill: "url(#caseGrid)" });

  el("image", { href: "./assets/cards/wild_animals_exo_ann.jpg", x: 20, y: 20, width: 224, height: 126, preserveAspectRatio: "xMidYMid slice", "clip-path": "url(#caseInsetClip)" });
  el("rect", { x: 20, y: 20, width: 224, height: 126, rx: 8, fill: "none", stroke: "#e3e0d8" });
  txt(32, 168, "exo view", "case-cap");

  el("line", { x1: X0, y1: Y0, x2: cx, y2: Y0, class: "case-ray" });
  el("line", { x1: cx, y1: Y0, x2: 1100, y2: Y0, class: "case-ray ext" });

  const half = ((Math.max(rival.angle, wearer.angle) + 0.35) * Math.PI) / 180;
  const far = 1100 - X0;
  el("path", { d: `M${X0} ${Y0} L${X0 + far} ${Y0 - far * Math.tan(half)} L${X0 + far} ${Y0 + far * Math.tan(half)} Z`, class: "case-wedge only-angle" });

  const bracket = (c, y, cls) => {
    const g = el("g", { class: `case-dist ${cls} only-depth` });
    el("path", { d: `M${c.x} ${y - 7}V${y + 7}M${c.x} ${y}H${cx}M${cx} ${y - 7}V${y + 7}`, class: "case-dim" }, g);
    el("line", { x1: c.x, y1: Y0 + 18, x2: c.x, y2: y - 9, class: "case-lead" }, g);
    txt((c.x + cx) / 2, y + 27, `d = ${c.d.toFixed(2)}`, "case-dval", g, "middle");
    return g;
  };
  bracket(wearer, Y0 + 72, "good");
  bracket(rival, Y0 + 122, "bad");

  const cam = el("g", { transform: `translate(${X0} ${Y0})` });
  el("path", { d: "M0 0 L-34 -20 L-34 20 Z", class: "case-cam-fill" }, cam);
  el("path", { d: "M0 0 L-34 -20 L-34 20 Z", class: "case-cam" }, cam);
  el("circle", { r: 5, fill: PALETTE.exo }, cam);
  txt(X0 - 18, Y0 + 46, "exo camera", "case-label exo", svg, "middle");

  for (const c of cands) {
    const g = el("g", { class: `case-cand ${c.is_wearer ? "wear" : c === rival ? "rival" : "other"}`, transform: `translate(${c.x.toFixed(1)} ${c.y.toFixed(1)})` });
    const big = c.is_wearer || c === rival;
    el("circle", { r: big ? 24 : 0, class: "case-tie only-angle" }, g);
    el("circle", { r: big ? 15 : 12, class: "case-dot" }, g);
    let lx = 0, ly, anchor = "middle";
    if (c.y < 80) {
      lx = 26; ly = -2; anchor = "start";
    } else if (c.y <= Y0 + 30) {
      ly = big ? -54 : -46;
    } else {
      ly = 46;
    }
    txt(lx, ly, `#${c.id}`, "case-id", g, anchor);
    txt(lx, ly + 21, `${c.angle < 10 ? c.angle.toFixed(2) : c.angle.toFixed(1)}°`, "case-val only-angle", g, anchor);
    txt(lx, ly + 21, c.score.toFixed(2), "case-val only-depth", g, anchor);
  }

  const eg = el("g", { transform: `translate(${cx} ${Y0})` });
  el("circle", { r: 16, class: "case-halo" }, eg);
  el("circle", { r: 7, fill: PALETTE.ego, stroke: "#fff", "stroke-width": 3 }, eg);
  el("image", { href: "./assets/math/c_hat.svg", x: 12, y: -42, width: 15, height: 20 }, eg);
  txt(32, -27, "ego camera", "case-label ego", eg);

  txt(1096, 402, "value: angle θ", "case-legend only-angle", svg, "end");
  txt(1096, 402, "value: score s", "case-legend only-depth", svg, "end");

  function render(mode) {
    svg.dataset.mode = mode;
    btnAngle.classList.toggle("active", mode === "angle");
    btnDepth.classList.toggle("active", mode === "depth");
    if (!verdict) return;
    verdict.className = `case-note ${mode === "depth" ? "ok" : "warn"}`;
    verdict.innerHTML = mode === "depth"
      ? `#${rival.id} sits on the ray but far from the ego camera. Score gap <b>${(rival.score - wearer.score).toFixed(2)}</b>.`
      : `#${rival.id} and the wearer #${wearer.id} are only <b>${(rival.angle - wearer.angle).toFixed(1)}°</b> apart. A small pose error flips the answer.`;
  }
  btnAngle.addEventListener("click", () => render("angle"));
  btnDepth.addEventListener("click", () => render("depth"));
  render("depth");
}

const DATASET_ITEMS = [
  { img: "comind.jpg", name: "CoMind", sub: "Real · indoor collaboration", lvl: "L0", cat: "real" },
  { img: "egohumans.jpg", name: "EgoHumans", sub: "Real · multi-person sports", lvl: "L2", cat: "real" },
  { img: "v2xreal.jpg", name: "V2X-Real", sub: "Real · vehicles", lvl: "L3", cat: "real" },
  { img: "droid.jpg", name: "DROID", sub: "Real · robot arm · CC BY 4.0", lvl: "L3", cat: "real" },
  { img: "miluv.jpg", name: "MILUV", sub: "Real · drones · CC BY 4.0", lvl: "L3", cat: "real" },
  { img: "indoor.jpg", name: "Indoor rooms", sub: "Simulated · Blender rooms", lvl: "L1", cat: "humans" },
  { img: "city.jpg", name: "City streets", sub: "Simulated · city layouts", lvl: "L1", cat: "humans" },
  { img: "football.jpg", name: "Sports arenas", sub: "Simulated · football, hockey, rugby, volleyball", lvl: "L2", cat: "humans" },
  { img: "thermal.jpg", name: "Thermal", sub: "Simulated · thermal exo, RGB ego", lvl: "L1", cat: "humans" },
  { img: "unreal.jpg", name: "Unreal crowds", sub: "Simulated · Unreal maps", lvl: "L2", cat: "humans" },
  { img: "vacuum.jpg", name: "Robot vacuums", sub: "Simulated · floor-level rooms", lvl: "L3", cat: "beyond" },
  { img: "pets.jpg", name: "Pets", sub: "Simulated · collar cameras", lvl: "L3", cat: "beyond" },
  { img: "wild.jpg", name: "Wild animals", sub: "Simulated · savanna herds", lvl: "L3", cat: "beyond" },
  { img: "fish.jpg", name: "Fish", sub: "Simulated · underwater", lvl: "L3", cat: "beyond" },
  { img: "rov.jpg", name: "Underwater ROVs", sub: "Simulated · submersible robots", lvl: "L3", cat: "beyond" },
  { img: "birds.jpg", name: "Birds", sub: "Simulated · canopy and open sky", lvl: "L3", cat: "beyond" },
];

const LENS_ITEMS = [
  { img: "v1_pinhole.jpg", label: "Pinhole (v1)" },
  { img: "aria_fisheye.jpg", label: "Aria fisheye" },
  { img: "gopro_wide.jpg", label: "GoPro wide" },
  { img: "smart_glasses.jpg", label: "XR headset" },
  { img: "animal_collar.jpg", label: "Animal collar" },
  { img: "underwater_dome.jpg", label: "Underwater dome" },
  { img: "drone_fpv.jpg", label: "Drone FPV" },
  { img: "vacuum_floor.jpg", label: "Vacuum" },
];

function initDatasetSection() {
  const mosaic = $("datasetMosaic");
  const filterBtns = document.querySelectorAll("#datasetFilters .filter-pill");
  if (mosaic) {
    mosaic.innerHTML = DATASET_ITEMS.map((d) => `
      <figure class="dom-tile" data-cat="${d.cat}" data-lightbox="./assets/dataset/${d.img}" data-lb-title="FindEgo-1M · ${d.name}" data-lb-sub="${d.sub}">
        <img src="./assets/dataset/${d.img}" alt="${d.name}" loading="lazy">
        <figcaption><span>${d.name}</span><span class="tag">${d.lvl}</span></figcaption>
      </figure>
    `).join("");

    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = btn.dataset.dsFilter;
        filterBtns.forEach((b) => b.classList.toggle("active", b === btn));
        mosaic.querySelectorAll(".dom-tile").forEach((tile) => {
          tile.classList.toggle("hidden", f !== "all" && tile.dataset.cat !== f);
        });
      });
    });
  }

  const lensGrid = $("lensGrid");
  if (lensGrid) {
    lensGrid.innerHTML = LENS_ITEMS.map((l) => `
      <figure class="lens-item" data-lightbox="./assets/lens/${l.img}" data-lb-title="Ego lens · ${l.label}">
        <img src="./assets/lens/${l.img}" alt="${l.label}" loading="lazy">
        <figcaption>${l.label}</figcaption>
      </figure>
    `).join("");
  }
}

const QUAL_ITEMS = [
  { img: "real_gym.jpg", title: "EgoHumans · gym", badge: "Real", cat: "real" },
  { img: "real_trail.jpg", title: "EgoHumans · trail", badge: "Real", cat: "real" },
  { img: "v2x_rsu.jpg", title: "V2X-Real · roadside", badge: "Real", cat: "real" },
  { img: "v2x_v2v.jpg", title: "V2X-Real · car to car", badge: "Real", cat: "real" },
  { img: "droid_arm.jpg", title: "DROID · robot arm", badge: "Real", cat: "real" },
  { img: "thermal_rgb2ir.jpg", title: "RGB ego → thermal exo", badge: "IR", cat: "extreme" },
  { img: "thermal_ir2ir.jpg", title: "Thermal → thermal", badge: "IR", cat: "extreme" },
  { img: "sports_football.jpg", title: "Football", badge: "L2", cat: "extreme" },
  { img: "sports_hockey.jpg", title: "Ice hockey", badge: "L2", cat: "extreme" },
  { img: "indoor_humans.jpg", title: "Indoor room", badge: "L1", cat: "humans" },
  { img: "nature_forest.jpg", title: "Forest", badge: "L1", cat: "humans" },
  { img: "city_street.jpg", title: "City street", badge: "L1", cat: "humans" },
  { img: "unreal_scene.jpg", title: "Unreal scene", badge: "L2", cat: "humans" },
  { img: "robot_vacuum.jpg", title: "Robot vacuums", badge: "L3", cat: "l3" },
  { img: "pets_home.jpg", title: "Pets", badge: "L3", cat: "l3" },
  { img: "wild_savanna.jpg", title: "Savanna herd", badge: "L3", cat: "l3" },
  { img: "underwater_rov.jpg", title: "Underwater ROVs", badge: "L3", cat: "l3" },
  { img: "underwater_divers.jpg", title: "Divers", badge: "L1", cat: "l3" },
  { img: "birds_flock.jpg", title: "Bird flock", badge: "L3", cat: "l3" },
  { img: "drones_air.jpg", title: "Drones", badge: "L3", cat: "l3" },
];

function initQualitative(extraManifest) {
  const qBtns = document.querySelectorAll("#qualTabBar .tab-btn");
  const qPanels = document.querySelectorAll("#qualitative .tab-panel");
  qBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.qtab;
      qBtns.forEach((b) => b.classList.toggle("active", b === btn));
      qPanels.forEach((p) => p.classList.toggle("active", p.id === target));
    });
  });

  const grid = $("qualGrid");
  if (grid) {
    grid.innerHTML = QUAL_ITEMS.map((item) => `
      <figure class="qual-card" data-qcat="${item.cat}" data-lightbox="./assets/qual/${item.img}" data-lb-title="Track A · ${item.title}">
        <img src="./assets/qual/${item.img}" alt="${item.title}" loading="lazy">
        <figcaption><span>${item.title}</span><span class="tag">${item.badge}</span></figcaption>
      </figure>
    `).join("");

    const fBtns = document.querySelectorAll("#qualFilters .filter-pill");
    fBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = btn.dataset.qfilter;
        fBtns.forEach((b) => b.classList.toggle("active", b === btn));
        grid.querySelectorAll(".qual-card").forEach((card) => {
          card.classList.toggle("hidden", f !== "all" && card.dataset.qcat !== f);
        });
      });
    });
  }

  const tbGrid = $("trackBGrid");
  if (tbGrid) {
    const names = {
      trackb_present_fencing: "EgoHumans · fencing",
      trackb_present_droid: "DROID · robot arm",
      trackb_absent_egohumans: "EgoHumans · wearer out of view",
      trackb_absent_comind: "CoMind · wearer out of view",
    };
    const cards = (extraManifest?.track_b || []).map((item) => {
      const title = names[item.name] || item.name;
      const badge = item.pred_present
        ? `<span class="tag ok">present</span>`
        : `<span class="tag no">absent</span>`;
      return `
        <figure class="tbc-card" data-lightbox="./assets/tracks/${item.name}.jpg" data-lb-title="Track B · ${title}">
          <img src="./assets/tracks/${item.name}.jpg" alt="${title}" loading="lazy">
          <figcaption><span>${title}</span>${badge}</figcaption>
        </figure>`;
    });
    cards.push(`
      <figure class="tbc-card" data-lightbox="./assets/tracks/dc_q_present.jpg" data-lb-title="Track B · simulated room, wearer visible">
        <div class="pa-pair-grid">
          <img src="./assets/tracks/dc_q_present.jpg" alt="Exo view, wearer visible" loading="lazy">
          <img src="./assets/tracks/dc_q_ego.jpg" alt="Ego view" loading="lazy">
        </div>
        <figcaption><span>Simulated room · exo / ego</span><span class="tag ok">present</span></figcaption>
      </figure>`);
    cards.push(`
      <figure class="tbc-card" data-lightbox="./assets/tracks/dc_q_absent.jpg" data-lb-title="Track B · simulated room, wearer out of view">
        <div class="pa-pair-grid">
          <img src="./assets/tracks/dc_q_absent.jpg" alt="Exo view, wearer not visible" loading="lazy">
          <img src="./assets/tracks/dc_q_absent_ego.jpg" alt="Ego view" loading="lazy">
        </div>
        <figcaption><span>Simulated room · exo / ego</span><span class="tag no">absent</span></figcaption>
      </figure>`);
    tbGrid.innerHTML = cards.join("");
  }

  const tcGrid = $("trackCGrid");
  if (tcGrid) {
    const short = (t) => t.replace(" · Mutual Exo ↔ Ego Epipoles", "");
    tcGrid.innerHTML = (extraManifest?.track_c || []).map((it) => `
      <figure class="tbc-card" data-lightbox="${it.src}" data-lb-title="Track C · ${short(it.title)}" data-lb-sub="${it.sub}">
        <img src="${it.src}" alt="${short(it.title)}" loading="lazy">
        <figcaption><span>${short(it.title)}</span><span class="tag">exo ↔ ego</span></figcaption>
      </figure>
    `).join("");
  }

  const wipeRange = $("wipeRange");
  const wipeClip = $("wipeExoClip");
  const wipeHandle = $("wipeHandle");
  const wipeRaw = $("wipeExoRaw");
  const wipeAnn = $("wipeExoAnn");
  const wipeEgo = $("wipeEgoImg");
  const wipeTitle = $("wipeTitle");
  const wipeThumbs = $("wipeThumbs");
  if (wipeRange && wipeThumbs) {
    const setPos = (pct) => {
      wipeClip.style.clipPath = `inset(0 ${(100 - pct).toFixed(1)}% 0 0)`;
      wipeHandle.style.left = `${pct}%`;
    };
    wipeRange.addEventListener("input", () => setPos(Number(wipeRange.value)));
    setPos(Number(wipeRange.value));

    const wBtns = buildSceneStrip(wipeThumbs, SCENES, (idx) => selectWipe(idx));
    function selectWipe(idx) {
      const sc = SCENES[idx];
      wipeRaw.src = `./assets/cards/${sc.tag}_exo_raw.jpg`;
      wipeAnn.src = `./assets/cards/${sc.tag}_exo_ann.jpg`;
      wipeEgo.src = `./assets/cards/${sc.tag}_ego_ann.jpg`;
      if (wipeTitle) wipeTitle.textContent = sceneInfo(sc).name;
      wBtns.forEach((b, i) => {
        const on = i === idx;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
    }
    selectWipe(0);
  }
}

const RADAR_DOMAINS = [
  "Real (L2)", "Top", "Sports", "Unreal", "Vehicles", "Legged", "Arms",
  "Vacuums", "Pets", "Wild", "Fish", "Birds", "Drones",
];

const RADAR_MODELS = [
  { name: "EgoRay (Ours)", mean: 77.7, color: "#1a9769", fill: "rgba(26,151,105,0.14)", width: 2.4, primary: true,
    vals: [96.4, 99.7, 85.7, 88.6, 84.9, 90.3, 64.6, 94.1, 98.7, 55.9, 46.4, 49.5, 55.0] },
  { name: "EgoRay-ZS", mean: 58.7, color: "#ce811e", fill: "rgba(206,129,30,0.06)", width: 1.7, primary: false,
    vals: [91.1, 83.9, 60.6, 70.5, 50.5, 81.2, 47.1, 88.4, 95.5, 28.3, 14.7, 25.8, 25.4] },
  { name: "Pi3X", mean: 50.1, color: "#846fc6", fill: "none", width: 1.4, primary: false,
    vals: [83.9, 90.9, 39.4, 58.4, 39.2, 69.7, 23.7, 88.7, 92.8, 23.0, 13.1, 21.5, 7.3] },
  { name: "MapAnything", mean: 49.6, color: "#4381cf", fill: "none", width: 1.4, primary: false,
    vals: [79.7, 84.5, 48.9, 56.4, 51.6, 70.3, 29.9, 77.1, 89.8, 16.9, 9.1, 13.7, 17.6] },
  { name: "VGGT", mean: 35.9, color: "#85817a", fill: "none", width: 1.2, primary: false,
    vals: [78.3, 44.5, 25.3, 42.8, 25.7, 58.7, 15.0, 69.1, 71.6, 7.9, 8.6, 10.5, 8.2] },
];

function initRadar() {
  const svg = $("radarSvg");
  const leg = $("radarLegend");
  const tip = $("radarTooltip");
  if (!svg || !leg) return;

  const visible = RADAR_MODELS.map(() => true);
  let hoverIdx = -1;

  const cx = 230, cy = 196, R = 142;
  const N = RADAR_DOMAINS.length;
  const pt = (i, v) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / N;
    const r = (Math.max(0, v) / 100) * R;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };

  function renderSvg() {
    let html = "";
    for (const lv of [20, 40, 60, 80, 100]) {
      const pts = RADAR_DOMAINS.map((_, i) => pt(i, lv).map((n) => n.toFixed(1)).join(",")).join(" ");
      html += `<polygon points="${pts}" fill="none" stroke="#e8e5dd" stroke-width="${lv === 100 ? 1.2 : 1}"/>`;
      if (lv === 40 || lv === 80) {
        html += `<text x="${cx + 4}" y="${(cy - (lv / 100) * R + 10).toFixed(1)}" font-size="9.5" fill="#a8a399" font-family="JetBrains Mono Variable, monospace">${lv}</text>`;
      }
    }
    for (let i = 0; i < N; i++) {
      const [x2, y2] = pt(i, 100);
      const isH = i === hoverIdx;
      html += `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${isH ? "#1b1c1f" : "#e8e5dd"}" stroke-width="${isH ? 1.6 : 1}"/>`;
    }
    for (let m = RADAR_MODELS.length - 1; m >= 0; m--) {
      if (!visible[m]) continue;
      const mod = RADAR_MODELS[m];
      const pts = mod.vals.map((v, i) => pt(i, v).map((n) => n.toFixed(1)).join(",")).join(" ");
      html += `<polygon points="${pts}" fill="${mod.fill}" stroke="${mod.color}" stroke-width="${mod.width}" stroke-linejoin="round"/>`;
      if (m === 0) {
        for (let i = 0; i < N; i++) {
          const [px, py] = pt(i, mod.vals[i]);
          html += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${i === hoverIdx ? 4.5 : 2.6}" fill="${mod.color}" stroke="#ffffff" stroke-width="1.2"/>`;
        }
      }
    }
    for (let i = 0; i < N; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / N;
      const lx = cx + (R + 24) * Math.cos(a);
      const ly = cy + (R + 20) * Math.sin(a);
      const anchor = Math.abs(Math.cos(a)) < 0.18 ? "middle" : Math.cos(a) > 0 ? "start" : "end";
      const isH = i === hoverIdx;
      html += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" font-size="11" font-weight="${isH ? 700 : 600}" fill="${isH ? "#1b1c1f" : "#55575d"}" style="cursor:pointer" data-axis="${i}">${RADAR_DOMAINS[i]}</text>`;
      const [hx, hy] = pt(i, 100);
      html += `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="16" fill="transparent" style="cursor:pointer" data-axis="${i}"/>`;
    }
    svg.innerHTML = html;

    svg.querySelectorAll("[data-axis]").forEach((el) => {
      el.addEventListener("mouseenter", () => {
        hoverIdx = Number(el.getAttribute("data-axis"));
        updateTooltip();
        renderSvg();
      });
    });
  }

  function updateTooltip() {
    if (!tip) return;
    if (hoverIdx < 0) {
      tip.innerHTML = `<span class="rt-empty">Hover an axis to compare.</span>`;
      return;
    }
    const chips = RADAR_MODELS.filter((_, i) => visible[i]).map((m) => {
      const label = m.name.replace(" (Ours)", "");
      return `<span class="rt-chip${m.primary ? " primary" : ""}"><i class="rt-dot" style="background:${m.color}"></i><span class="rt-name">${label}</span><strong>${m.vals[hoverIdx].toFixed(1)}</strong></span>`;
    }).join("");
    tip.innerHTML = `<div class="rt-head"><span class="rt-dom">${RADAR_DOMAINS[hoverIdx]}</span></div><div class="rt-chips">${chips}</div>`;
  }

  leg.innerHTML = "";
  RADAR_MODELS.forEach((m, idx) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `radar-leg-row${m.primary ? " primary" : ""}`;
    row.innerHTML = `
      <span class="radar-leg-left"><span class="radar-swatch" style="background:${m.color}"></span><span>${m.name}</span></span>
      <span class="radar-val">${m.mean.toFixed(1)}</span>
    `;
    row.addEventListener("click", () => {
      visible[idx] = !visible[idx];
      row.classList.toggle("muted", !visible[idx]);
      renderSvg();
      updateTooltip();
    });
    leg.appendChild(row);
  });

  renderSvg();
  updateTooltip();
}

function initBenchmarkTabs() {
  const btns = document.querySelectorAll("#benchTabBar .tab-btn");
  const panels = document.querySelectorAll("#results .tab-panel");
  btns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      btns.forEach((b) => b.classList.toggle("active", b === btn));
      panels.forEach((p) => p.classList.toggle("active", p.id === target));
    });
  });
}

function initScrollSpy() {
  const links = Array.from(document.querySelectorAll("#navLinks .nav-link"));
  const sections = links.map((a) => document.querySelector(a.getAttribute("href")));
  if (!sections.length || !sections.every(Boolean)) return;
  let queued = false;
  const update = () => {
    queued = false;
    const line = window.innerHeight * 0.35;
    let k = 0;
    sections.forEach((s, i) => {
      if (s.getBoundingClientRect().top <= line) k = i;
    });
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) k = sections.length - 1;
    links.forEach((l, i) => l.classList.toggle("active", i === k));
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("resize", queue);
  update();
}

function initCopyBibtex() {
  const btn = $("copyBibBtn");
  const code = $("bibtexCode");
  if (!btn || !code) return;
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent.trim());
      btn.textContent = "Copied";
    } catch (_) {
      btn.textContent = "Copy failed";
    }
    setTimeout(() => { btn.textContent = "Copy"; }, 1600);
  });
}

function initScrollEffects() {
  const nav = document.querySelector(".top-nav");
  if (nav) {
    const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 18);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  const revealEls = Array.from(document.querySelectorAll(".reveal"));
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const showEl = (el) => {
    if (el.classList.contains("in-view")) return;
    el.classList.add("in-view");
    setTimeout(() => el.classList.add("settled"), 900);
  };

  if (reduced || !("IntersectionObserver" in window)) {
    revealEls.forEach(showEl);
  } else {
    revealEls.filter((el) => el.classList.contains("reveal-mount")).forEach((el) => {
      requestAnimationFrame(() => showEl(el));
    });
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            showEl(e.target);
            obs.unobserve(e.target);
          }
        }
      },
      { threshold: 0.01, rootMargin: "0px 0px -4% 0px" }
    );
    const pending = revealEls.filter((el) => !el.classList.contains("reveal-mount"));
    pending.forEach((el) => obs.observe(el));
    const sweepVisible = () => {
      const vh = window.innerHeight || 900;
      for (const el of pending) {
        if (el.classList.contains("in-view")) continue;
        const r = el.getBoundingClientRect();
        if (r.top < vh * 0.96) showEl(el);
      }
    };
    window.addEventListener("scroll", sweepVisible, { passive: true });
    requestAnimationFrame(sweepVisible);
  }

  const countEls = Array.from(document.querySelectorAll("[data-count]"));
  const animateCount = (el) => {
    const target = el.dataset.count;
    if (!target || el.dataset.counted) return;
    el.dataset.counted = "1";
    if (reduced) {
      el.textContent = target;
      return;
    }
    const ms = 1150;
    const t0 = performance.now();
    const tick = (now) => {
      const x = Math.max(0, Math.min(1, (now - t0) / ms));
      const p = 1 - Math.pow(1 - x, 4);
      el.textContent = target.replace(/\d[\d,]*(\.\d+)?/g, (n) => {
        const decimals = n.split(".")[1]?.length ?? 0;
        const v = Number(n.replace(/,/g, "")) * p;
        return n.includes(",") ? Math.round(v).toLocaleString("en-US") : v.toFixed(decimals);
      });
      if (x < 1) requestAnimationFrame(tick);
      else el.textContent = target;
    };
    requestAnimationFrame(tick);
  };
  if (countEls.length) {
    const cObs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            animateCount(e.target);
            cObs.unobserve(e.target);
          }
        }
      },
      { threshold: 0.2 }
    );
    countEls.forEach((el) => cObs.observe(el));
  }
}

async function boot() {
  let extraManifest = null;
  try {
    const res = await fetch("./assets/site_catalog.json");
    if (res.ok) {
      extraManifest = await res.json();
      if (Array.isArray(extraManifest.scenes) && extraManifest.scenes.length) {
        SCENES = extraManifest.scenes;
      }
    }
  } catch (_) {}

  initLightbox();
  initScrollEffects();
  initDemo();
  initMethodExplorer();
  initDepthCase();
  initDatasetSection();
  initQualitative(extraManifest);
  initRadar();
  initBenchmarkTabs();
  initScrollSpy();
  initCopyBibtex();
}

boot();
