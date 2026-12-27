import { PALETTE, LOOK, CloudRaster, loadCloud, settlePins } from "./cloudfx.js?v=20261227e";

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
const ASSET_V = new URL(import.meta.url).searchParams.get("v") || "";
const withV = (url) => (ASSET_V ? `${url}?v=${ASSET_V}` : url);

const Motion = (() => {
  const reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const pending = new Set();
  let obs = null;
  const show = (el) => {
    pending.delete(el);
    if (el.classList.contains("in-view")) return;
    el.classList.add("in-view");
    el.dispatchEvent(new CustomEvent("inview"));
  };
  const sweep = () => {
    const vh = window.innerHeight || 900;
    for (const el of pending) {
      if (!el.getClientRects().length) continue;
      if (el.getBoundingClientRect().top < vh * 0.96) show(el);
    }
  };
  const watch = (el) => {
    if (!el || el.classList.contains("in-view")) return;
    if (reduced || !("IntersectionObserver" in window)) {
      show(el);
      return;
    }
    if (!obs) {
      obs = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            obs.unobserve(e.target);
            show(e.target);
          }
        },
        { threshold: 0.01, rootMargin: "0px 0px -4% 0px" }
      );
      window.addEventListener("scroll", sweep, { passive: true });
    }
    pending.add(el);
    obs.observe(el);
  };
  const stagger = (container, step = 80, cols = 0) => {
    if (!container) return;
    Array.from(container.children).forEach((c, i) => {
      c.classList.add("reveal");
      c.style.setProperty("--rev-delay", `${(cols ? i % cols : i) * step}ms`);
      watch(c);
    });
  };
  const gridCols = (grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
  const onView = (el, fn) => {
    if (!el) return;
    if (el.classList.contains("in-view")) fn();
    else el.addEventListener("inview", fn, { once: true });
    watch(el);
  };
  return { reduced, watch, show, sweep, stagger, gridCols, onView };
})();

function tabInk(bar, selector = ".tab-btn") {
  if (!bar) return () => {};
  const ink = document.createElement("i");
  ink.className = "tab-ink";
  ink.setAttribute("aria-hidden", "true");
  bar.appendChild(ink);
  bar.classList.add("has-ink");
  const move = () => {
    const a = bar.querySelector(`${selector}.active`);
    if (!a || !a.offsetWidth) return;
    ink.style.width = `${a.offsetWidth}px`;
    ink.style.transform = `translate3d(${a.offsetLeft}px, ${a.offsetTop + a.offsetHeight - 1.5}px, 0)`;
  };
  move();
  window.addEventListener("resize", move);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(move);
  return move;
}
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
  nav: $("lightboxNav"),
  count: $("lightboxCount"),
  set: [],
  at: 0,
  seq: 0,
  size(w, h) {
    const s = Math.min(1.8, (0.92 * window.innerWidth) / w, (0.76 * window.innerHeight) / h);
    this.img.style.width = `${Math.round(w * s)}px`;
  },
  show(el) {
    const src = el.getAttribute("data-lightbox");
    const seq = ++this.seq;
    const th = el.querySelector("img");
    const thSrc = th && th.complete && th.naturalWidth ? th.currentSrc || th.src : "";
    const same = !!thSrc && new URL(thSrc, location.href).pathname === new URL(src, location.href).pathname;
    // The size comes from the element, or from its own picture when that is the same file: no wait, no jump.
    let w = Number(el.dataset.lbW), h = Number(el.dataset.lbH);
    if (!(w && h) && same) {
      w = th.naturalWidth;
      h = th.naturalHeight;
    }
    this.title.textContent = el.getAttribute("data-lb-title") || "";
    this.sub.textContent = el.getAttribute("data-lb-sub") || "";
    this.img.alt = "";
    this.img.onload = () => {
      if (seq !== this.seq) return;
      this.img.alt = this.title.textContent;
      if (!(w && h)) this.size(this.img.naturalWidth, this.img.naturalHeight);
    };
    if (w && h) this.size(w, h);
    const full = new Image();
    full.src = src;
    if (w && h && thSrc && !same && !(full.complete && full.naturalWidth)) {
      // A smaller copy is on the page already: show it at the final size until the full picture has come.
      this.img.src = thSrc;
      full.onload = () => {
        if (seq === this.seq) this.img.src = src;
      };
    } else {
      this.img.src = src;
    }
  },
  // Inside a [data-lb-set] container the pictures that are not filtered out can be paged through.
  open(el) {
    if (!this.el) return;
    const group = el.closest("[data-lb-set]");
    this.set = group ? Array.from(group.querySelectorAll("[data-lightbox]:not(.hidden):not([data-lb-skip])")) : [];
    this.at = Math.max(0, this.set.indexOf(el));
    this.img.style.width = "";
    this.show(el);
    this.page();
    this.el.classList.add("open");
    document.body.style.overflow = "hidden";
  },
  page() {
    const n = this.set.length;
    if (this.nav) this.nav.hidden = n < 2;
    if (n < 2) return;
    if (this.count) this.count.textContent = `${this.at + 1} / ${n}`;
    for (const d of [1, -1]) new Image().src = this.set[(this.at + d + n) % n].getAttribute("data-lightbox");
  },
  step(d) {
    const n = this.set.length;
    if (n < 2 || !this.isOpen()) return;
    this.at = (this.at + d + n) % n;
    this.show(this.set[this.at]);
    this.page();
  },
  isOpen() {
    return !!this.el && this.el.classList.contains("open");
  },
  close() {
    if (!this.el) return;
    this.seq++;
    this.el.classList.remove("open");
    document.body.style.overflow = "";
  },
};

function initLightbox() {
  const closeBtn = $("lightboxClose");
  if (closeBtn) closeBtn.addEventListener("click", () => lightbox.close());
  [["lightboxPrev", -1], ["lightboxNext", 1]].forEach(([id, d]) => {
    const b = $(id);
    if (b) b.addEventListener("click", () => lightbox.step(d));
  });
  if (lightbox.el) {
    lightbox.el.addEventListener("click", (e) => {
      if (e.target === lightbox.el) lightbox.close();
    });
    // A sideways swipe pages, as the arrow keys do.
    let x0 = 0, y0 = 0;
    lightbox.el.addEventListener("touchstart", (e) => {
      x0 = e.changedTouches[0].clientX;
      y0 = e.changedTouches[0].clientY;
    }, { passive: true });
    lightbox.el.addEventListener("touchend", (e) => {
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      if (Math.abs(dx) > 44 && Math.abs(dx) > 1.6 * Math.abs(dy)) lightbox.step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }
  document.addEventListener("keydown", (e) => {
    if (!lightbox.isOpen()) return;
    if (e.key === "Escape") lightbox.close();
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      lightbox.step(e.key === "ArrowRight" ? 1 : -1);
    }
  });
  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-lightbox]");
    if (target) lightbox.open(target);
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

    Motion.stagger(mosaic, 55, Motion.gridCols(mosaic));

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
    Motion.stagger(lensGrid, 45);
  }
}

// Track A gallery. dom: who wears the camera (the viewers' filter); real: a real-data set.
const QUAL_ITEMS = [
  { img: "eh_lego_a.jpg", title: "EgoHumans · Lego", badge: "Real", dom: "people", real: 1 },
  { img: "v2x_rsu_b.jpg", title: "V2X-Real · roadside", badge: "Real", dom: "vehicles", real: 1 },
  { img: "droid_a.jpg", title: "DROID · robot arm", badge: "Real", dom: "robots", real: 1 },
  { img: "comind_a.jpg", title: "CoMind · kitchen", badge: "Real", dom: "people", real: 1 },
  { img: "eh_fencing_a.jpg", title: "EgoHumans · fencing", badge: "Real", dom: "people", real: 1 },
  { img: "v2x_v2v_c.jpg", title: "V2X-Real · car to car", badge: "Real", dom: "vehicles", real: 1 },
  { img: "eh_tag_b.jpg", title: "EgoHumans · tagging", badge: "Real", dom: "people", real: 1 },
  { img: "droid_c.jpg", title: "DROID · robot arm", badge: "Real", dom: "robots", real: 1 },
  { img: "indoor_a.jpg", title: "Indoor · living room", badge: "L1", dom: "people" },
  { img: "city_a.jpg", title: "City · street", badge: "L1", dom: "people" },
  { img: "sports_football.jpg", title: "Sports · football", badge: "L2", dom: "people" },
  { img: "thermal_a.jpg", title: "Thermal exo · RGB ego", badge: "IR", dom: "people" },
  { img: "vacuum_a.jpg", title: "Robot vacuums", badge: "L3", dom: "robots" },
  { img: "pets_a.jpg", title: "Pets", badge: "L3", dom: "animals" },
  { img: "wild_a.jpg", title: "Wildlife · zebras", badge: "L3", dom: "animals" },
  { img: "uw_a.jpg", title: "Underwater · ROVs", badge: "L3", dom: "underwater" },
  { img: "birds_a.jpg", title: "Birds · flock", badge: "L3", dom: "air" },
  { img: "air_a.jpg", title: "Air · skydivers", badge: "L3", dom: "air" },
  { img: "air_b.jpg", title: "Air · hot-air balloons", badge: "L3", dom: "air" },
  { img: "uw_b.jpg", title: "Underwater · divers", badge: "L1", dom: "underwater" },
  { img: "sports_hockey.jpg", title: "Sports · ice hockey", badge: "L2", dom: "people" },
  { img: "unreal_b.jpg", title: "Unreal · temple plaza", badge: "L2", dom: "people" },
  { img: "outdoor_a.jpg", title: "Outdoor · riverbank", badge: "L1", dom: "people" },
  { img: "thermal_b.jpg", title: "Thermal exo and ego", badge: "IR", dom: "people" },
  { img: "eh_lego_b.jpg", title: "EgoHumans · Lego", badge: "Real", dom: "people", real: 1 },
  { img: "v2x_rsu_d.jpg", title: "V2X-Real · roadside", badge: "Real", dom: "vehicles", real: 1 },
  { img: "eh_tag_a.jpg", title: "EgoHumans · tagging", badge: "Real", dom: "people", real: 1 },
  { img: "v2x_v2v_a.jpg", title: "V2X-Real · car to car", badge: "Real", dom: "vehicles", real: 1 },
  { img: "comind_b.jpg", title: "CoMind · kitchen", badge: "Real", dom: "people", real: 1 },
  { img: "eh_fencing_b.jpg", title: "EgoHumans · fencing", badge: "Real", dom: "people", real: 1 },
  { img: "droid_b.jpg", title: "DROID · robot arm", badge: "Real", dom: "robots", real: 1 },
  { img: "v2x_rsu_a.jpg", title: "V2X-Real · roadside", badge: "Real", dom: "vehicles", real: 1 },
  { img: "eh_tag_c.jpg", title: "EgoHumans · tagging", badge: "Real", dom: "people", real: 1 },
  { img: "v2x_v2v_d.jpg", title: "V2X-Real · car to car", badge: "Real", dom: "vehicles", real: 1 },
  { img: "eh_lego_c.jpg", title: "EgoHumans · Lego", badge: "Real", dom: "people", real: 1 },
  { img: "comind_c.jpg", title: "CoMind · kitchen", badge: "Real", dom: "people", real: 1 },
  { img: "eh_fencing_d.jpg", title: "EgoHumans · fencing", badge: "Real", dom: "people", real: 1 },
  { img: "v2x_rsu_c.jpg", title: "V2X-Real · roadside", badge: "Real", dom: "vehicles", real: 1 },
  { img: "eh_tag_d.jpg", title: "EgoHumans · tagging", badge: "Real", dom: "people", real: 1 },
  { img: "v2x_v2v_b.jpg", title: "V2X-Real · car to car", badge: "Real", dom: "vehicles", real: 1 },
  { img: "eh_fencing_c.jpg", title: "EgoHumans · fencing", badge: "Real", dom: "people", real: 1 },
  { img: "indoor_b.jpg", title: "Indoor · lounge", badge: "L1", dom: "people" },
  { img: "city_b.jpg", title: "City · sidewalk", badge: "L1", dom: "people" },
  { img: "sports_rugby.jpg", title: "Sports · rugby", badge: "L2", dom: "people" },
  { img: "thermal_c.jpg", title: "Thermal exo and ego", badge: "IR", dom: "people" },
  { img: "vacuum_b.jpg", title: "Robot vacuums · study", badge: "L3", dom: "robots" },
  { img: "pets_b.jpg", title: "Pets · kitchen", badge: "L3", dom: "animals" },
  { img: "wild_b.jpg", title: "Wildlife · mixed herd", badge: "L3", dom: "animals" },
  { img: "uw_c.jpg", title: "Underwater · open sea", badge: "L1", dom: "underwater" },
  { img: "birds_b.jpg", title: "Birds · on a wire", badge: "L3", dom: "air" },
  { img: "air_c.jpg", title: "Air · skydivers", badge: "L3", dom: "air" },
  { img: "unreal_a.jpg", title: "Unreal · temple steps", badge: "L2", dom: "people" },
  { img: "unreal_c.jpg", title: "Unreal · city street", badge: "L2", dom: "people" },
  { img: "indoor_c.jpg", title: "Indoor · office", badge: "L1", dom: "people" },
  { img: "city_c.jpg", title: "City · crossing", badge: "L1", dom: "people" },
  { img: "outdoor_b.jpg", title: "Outdoor · hillside", badge: "L1", dom: "people" },
  { img: "wild_c.jpg", title: "Wildlife · antelopes", badge: "L3", dom: "animals" },
  { img: "vacuum_c.jpg", title: "Robot vacuums · lounge", badge: "L3", dom: "robots" },
  { img: "birds_c.jpg", title: "Birds · open sky", badge: "L3", dom: "air" },
  { img: "indoor_d.jpg", title: "Indoor · study", badge: "L1", dom: "people" },
];

const MARK = {
  pred: '<svg viewBox="-17 -17 34 34" aria-hidden="true"><path class="mk-case" d="M-11 0H11M0-11V11"/><path class="mk-ink" d="M-11 0H11M0-11V11"/></svg>',
  true: '<svg viewBox="-17 -17 34 34" aria-hidden="true"><circle class="mk-case" r="9.5"/><circle class="mk-ink" r="9.5"/></svg>',
  off: (deg) => `<svg viewBox="-17 -17 34 34" aria-hidden="true"><g transform="rotate(${deg.toFixed(1)})"><path class="mk-case" d="M-5-9L7 0L-5 9"/><path class="mk-ink" d="M-5-9L7 0L-5 9"/></g></svg>`,
};

function shapePath(sh, W, H) {
  const f = (v) => Math.round(v * 10) / 10;
  if (sh.p && sh.p.length) {
    return sh.p.map((ring) => `M${ring.map(([x, y]) => `${f(x * W)} ${f(y * H)}`).join("L")}Z`).join("");
  }
  const [x0, y0, x1, y1] = sh.b;
  return `M${f(x0 * W)} ${f(y0 * H)}H${f(x1 * W)}V${f(y1 * H)}H${f(x0 * W)}Z`;
}

// Who wears the camera: the examples of a viewer can be narrowed to one of these.
const RV_DOMAINS = [["people", "People"], ["vehicles", "Vehicles"], ["robots", "Robots"], ["animals", "Animals"], ["underwater", "Underwater"], ["air", "Air"]];
const RV_ROW = 14;

function createViewer(root, kind, items) {
  if (!root) return null;
  if (!items || !items.length) {
    root.innerHTML = '<p class="table-note center">Examples could not be loaded.</p>';
    return null;
  }
  const dual = kind === "trackc";
  const src = (it, what) => withV(`./assets/results/${it.id}_${what}.jpg`);
  const boxHtml = (who, extra) => `
    <div class="rv-box">
      <figure class="rv-stage" data-view="${who}">
        <div class="rv-frame"><img class="rv-img" alt="${who === "exo" ? "Exo view" : "Ego view"}"><svg class="rv-ov" aria-hidden="true"></svg><div class="rv-marks"></div></div>
      </figure>
      <span class="rv-chip"><i class="dot ${who}"></i>${who}</span>
      ${extra || ""}
    </div>`;
  const layersHtml = '<button type="button" class="s3-mini rv-layers on" aria-pressed="true" aria-label="Toggle overlay" title="Toggle overlay"><svg class="ic"><use href="#i-layers"/></svg></button>';
  root.innerHTML = `
    <div class="rv-head">
      <div class="rv-title"><b></b><span></span></div>
      <div class="rv-nav">
        <span class="rv-count tnum"></span>
        <button type="button" class="th-btn" data-step="-1" aria-label="Previous example"><svg class="ic"><use href="#i-prev"/></svg></button>
        <button type="button" class="th-btn" data-step="1" aria-label="Next example"><svg class="ic"><use href="#i-next"/></svg></button>
      </div>
    </div>
    <div class="rv-main${dual ? " dual" : ""}">
      ${dual
        ? `<div class="rv-col">${boxHtml("exo", layersHtml)}<p class="rv-cap"><span>Ego camera, seen from exo</span><b data-a="x"></b></p></div>
           <div class="rv-col">${boxHtml("ego")}<p class="rv-cap"><span data-n="g"></span><b data-a="g"></b></p></div>`
        : `<div class="rv-col">${boxHtml("exo", `<span class="rv-verdict"></span>${layersHtml}`)}</div>
           <aside class="rv-side">
             <div class="rv-ego"><img alt="Ego view"><span class="rv-chip"><i class="dot ego"></i>ego</span></div>
             <div class="rv-panel"></div>
           </aside>`}
    </div>
    <div class="rv-browse">
      <div class="filter-row rv-filters" role="group" aria-label="Filter examples by camera wearer"></div>
      <div class="rv-rail" role="group" aria-label="Examples"></div>
    </div>`;

  const q = (sel) => root.querySelector(sel);
  const main = q(".rv-main");
  const views = {};
  root.querySelectorAll(".rv-stage").forEach((fig) => {
    views[fig.dataset.view] = {
      fig,
      frame: fig.querySelector(".rv-frame"),
      img: fig.querySelector(".rv-img"),
      svg: fig.querySelector(".rv-ov"),
      marks: fig.querySelector(".rv-marks"),
    };
  });
  const egoBox = q(".rv-ego");
  const egoImg = q(".rv-ego img");
  const panel = q(".rv-panel");
  const verdict = q(".rv-verdict");
  const rail = q(".rv-rail");
  const filters = q(".rv-filters");
  const layersBtn = q(".rv-layers");
  let idx = -1, seq = 0, timers = [], played = false;
  let shown = items, filter = "all", cur = null;

  const later = (ms, fn) => timers.push(setTimeout(fn, Motion.reduced ? 0 : ms));
  const clearTimers = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  const swapImg = (img, url) => {
    if (!img || img.dataset.src === url) return;
    img.dataset.src = url;
    img.classList.add("swap");
    img.onload = () => img.classList.remove("swap");
    img.src = url;
  };
  const setMark = (layer, key, cls, xy) => {
    let el = layer.querySelector(`.mk[data-k="${key}"]`);
    if (!xy) {
      if (el) el.remove();
      return null;
    }
    const inside = xy[0] >= 0.012 && xy[0] <= 0.988 && xy[1] >= 0.018 && xy[1] <= 0.982;
    if (!el) {
      el = document.createElement("i");
      el.className = `mk ${cls}`;
      el.dataset.k = key;
      layer.appendChild(el);
    }
    const glyph = inside ? cls : `off${Math.round(Math.atan2(xy[1] - 0.5, xy[0] - 0.5) * 20)}`;
    if (el.dataset.g !== glyph) {
      el.innerHTML = inside ? MARK[cls] : MARK.off((Math.atan2(xy[1] - 0.5, xy[0] - 0.5) * 180) / Math.PI);
      el.dataset.g = glyph;
    }
    el.title = inside ? "" : "outside the frame";
    el.style.left = `${Math.max(0.022, Math.min(0.978, xy[0])) * 100}%`;
    el.style.top = `${Math.max(0.035, Math.min(0.965, xy[1])) * 100}%`;
    return el;
  };
  const showMark = (el, ms) => {
    if (el) later(ms, () => el.classList.add("in", "pop"));
  };
  const drawShapes = (view, shapes, W, H, tags) => {
    view.svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    view.svg.innerHTML = shapes.map((sh, i) => {
      const d = shapePath(sh, W, H);
      return `<g class="shape${sh.p ? "" : " box"}" data-i="${i}"><path class="ov-fill" d="${d}"/><path class="ov-case" d="${d}"/><path class="ov-line" d="${d}"/></g>`;
    }).join("");
    view.marks.innerHTML = tags
      ? shapes.map((sh, i) => `<span class="cand-tag" data-i="${i}" style="left:${(((sh.b[0] + sh.b[2]) / 2) * 100).toFixed(2)}%;top:${(Math.max(0.07, sh.b[1]) * 100).toFixed(2)}%">${i + 1}</span>`).join("")
      : "";
    // Candidates that overlap in the image would stack their number tags: slide the later one sideways.
    const fw = view.frame.clientWidth || 800, fh = view.frame.clientHeight || 450;
    const placed = [];
    Array.from(view.marks.querySelectorAll(".cand-tag"))
      .map((tag) => ({ tag, x: (parseFloat(tag.style.left) / 100) * fw, y: (parseFloat(tag.style.top) / 100) * fh }))
      .sort((a, b) => a.x - b.x)
      .forEach((t) => {
        let dx = 0;
        while (placed.some((o) => Math.abs(o.x - (t.x + dx)) < 21 && Math.abs(o.y - t.y) < 19)) dx += 21;
        placed.push({ x: t.x + dx, y: t.y });
        if (dx) t.tag.style.marginLeft = `${dx}px`;
      });
    const els = Array.from(view.svg.querySelectorAll(".shape"));
    els.forEach((el, i) => later(160 + i * 45, () => {
      el.classList.add("in");
      const tag = view.marks.querySelector(`.cand-tag[data-i="${i}"]`);
      if (tag) tag.classList.add("in");
    }));
    return els;
  };
  const facts = (rows) => `<dl class="rv-facts">${rows.map(([k, v, cls]) => `<div${cls ? ` class="${cls}"` : ""}><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
  const deg1 = (v) => `${v < 9.95 ? v.toFixed(1) : v.toFixed(0)}&deg;`;
  const deg2 = (v) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)}&deg;`;
  const OK = "&#10003;", NO = "&#10007;";

  function applyMethod(it, m, first) {
    const exo = views.exo;
    const md = it.methods[m];
    const right = md.pick === it.wearer;
    exo.svg.querySelectorAll(".shape").forEach((el, i) => {
      el.classList.toggle("pick", i === md.pick);
      el.classList.toggle("bad", i === md.pick && !right);
      el.classList.toggle("gt", i === it.wearer && !right);
    });
    exo.marks.querySelectorAll(".cand-tag").forEach((el, i) => {
      el.classList.toggle("pick", i === md.pick);
      el.classList.toggle("bad", i === md.pick && !right);
    });
    const mk = setMark(exo.marks, "pred", "pred", md.epi);
    if (first) showMark(mk, 0);
    else if (mk) mk.classList.add("in");
    verdict.className = `rv-verdict ${right ? "ok" : "no"}`;
    verdict.innerHTML = `${md.name} ${right ? OK : NO}`;
    panel.querySelectorAll(".rv-m").forEach((b, i) => {
      b.classList.toggle("active", i === m);
      b.setAttribute("aria-pressed", String(i === m));
    });
  }

  // The overlay timeline starts once the frame is on screen, so shapes never draw over an empty stage.
  const whenReady = (img, fn) => {
    if (img.complete && img.naturalWidth) {
      fn();
      return;
    }
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      img.removeEventListener("load", go);
      fn();
    };
    img.addEventListener("load", go);
    setTimeout(go, 1600);
  };

  function render(it) {
    clearTimers();
    const my = ++seq;
    q(".rv-title b").textContent = it.title;
    q(".rv-title span").textContent = [it.sim ? "Simulated" : "Real", it.tag].filter(Boolean).join(" \u00b7 ");
    q(".rv-count").textContent = `${idx + 1} / ${shown.length}`;
    const exo = views.exo;
    const W = 1000, H = Math.round((1000 * it.h) / it.w);
    exo.fig.style.setProperty("--ar", `${it.w} / ${it.h}`);
    swapImg(exo.img, src(it, "exo"));
    exo.svg.innerHTML = "";
    exo.marks.innerHTML = "";
    if (verdict) {
      verdict.className = "rv-verdict";
      verdict.textContent = "";
    }
    if (!dual) {
      egoBox.classList.toggle("round", Boolean(it.er));
      egoBox.style.setProperty("--ar", `${it.ew} / ${it.eh}`);
      swapImg(egoImg, src(it, "ego"));
    }

    let start;
    if (kind === "cmp") {
      const ours = it.methods.length - 1;
      let started = false, chosen = null;
      panel.innerHTML = `
        <div class="rv-mhead"><span>3D model</span><span>Pick</span></div>
        <div class="rv-mlist" role="group" aria-label="3D model">
          ${it.methods.map((m, i) => {
            const right = m.pick === it.wearer;
            return `<button type="button" class="rv-m ${right ? "ok" : "no"}${i === ours ? " ours" : ""}" data-m="${i}" aria-pressed="false"><span class="rv-m-name">${m.name}</span><span class="rv-m-pick">#${m.pick + 1} ${right ? OK : NO}</span></button>`;
          }).join("")}
        </div>
        <p class="rv-mfoot"><span>Wearer</span><b>#${it.wearer + 1}</b></p>`;
      panel.querySelectorAll(".rv-m").forEach((b) => b.addEventListener("click", () => {
        chosen = Number(b.dataset.m);
        if (!started) return;
        clearTimers();
        applyMethod(it, chosen, false);
      }));
      start = () => {
        started = true;
        drawShapes(exo, it.cands, W, H, true);
        showMark(setMark(exo.marks, "true", "true", it.true), 420);
        if (chosen != null || Motion.reduced) later(520, () => applyMethod(it, chosen != null ? chosen : ours, true));
        else it.methods.forEach((_, m) => later(620 + m * 1500, () => applyMethod(it, m, m === 0)));
      };
    } else if (kind === "trackb") {
      const present = it.said === "present";
      panel.innerHTML = facts([
        [it.words.length > 1 ? "Category words" : "Category word", it.words.join(", ")],
        ["SAM 3 proposals", String(it.props.length)],
        ["Angular offset", `${deg1(it.near)}<small>${present ? "&le;" : "&gt;"} &theta;*</small>`],
        ["Answer", present ? `present &middot; IoU ${it.iou.toFixed(2)}` : `absent ${OK}`, "ok"],
      ]);
      start = () => {
        const els = drawShapes(exo, it.props, W, H, false);
        later(760, () => {
          if (present && els[it.pick]) els[it.pick].classList.add("pick");
          verdict.className = "rv-verdict ok";
          verdict.innerHTML = present ? `IoU ${it.iou.toFixed(2)}` : `absent ${OK}`;
        });
      };
    } else {
      const ego = views.ego;
      main.style.setProperty("--ar-a", `${(it.w / it.h).toFixed(3)}fr`);
      main.style.setProperty("--ar-b", `${(it.ew / it.eh).toFixed(3)}fr`);
      ego.fig.style.setProperty("--ar", `${it.ew} / ${it.eh}`);
      ego.fig.classList.toggle("round", Boolean(it.er));
      swapImg(ego.img, src(it, "ego"));
      ego.marks.innerHTML = "";
      q('[data-a="x"]').innerHTML = `<small>&alpha;<sub>exo</sub></small>${deg2(it.ax)}`;
      q('[data-a="g"]').innerHTML = `<small>&alpha;<sub>ego</sub></small>${deg2(it.ag)}`;
      q('[data-n="g"]').textContent = it.gn ? `Exo camera, ${it.gn}` : "Exo camera, seen from ego";
      start = () => {
        drawShapes(exo, it.wearer ? [it.wearer] : [], W, H, false);
        showMark(setMark(exo.marks, "true", "true", it.et), 420);
        showMark(setMark(exo.marks, "pred", "pred", it.ep), 780);
        showMark(setMark(ego.marks, "true", "true", it.gt), 560);
        showMark(setMark(ego.marks, "pred", "pred", it.gp), 920);
      };
    }
    whenReady(exo.img, () => {
      if (my === seq) start();
    });

    thumbs.forEach((b, i) => {
      const on = items[i] === it;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
      if (on) centre(b);
    });
    const next = shown[(idx + 1) % shown.length];
    if (next && next !== it) {
      new Image().src = src(next, "exo");
      new Image().src = src(next, "ego");
    }
  }

  // On narrow screens the rail is one scrolling row: bring the current thumbnail to its middle.
  function centre(b) {
    if (rail.scrollWidth <= rail.clientWidth) return;
    const rb = b.getBoundingClientRect();
    const rr = rail.getBoundingClientRect();
    rail.scrollTo({ left: rail.scrollLeft + rb.left + rb.width / 2 - rr.left - rr.width / 2, behavior: Motion.reduced ? "auto" : "smooth" });
  }

  function select(i) {
    const n = shown.length;
    idx = ((i % n) + n) % n;
    cur = shown[idx];
    render(cur);
  }

  const thumbs = items.map((it, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rv-th";
    btn.title = it.title;
    btn.setAttribute("aria-label", `Example ${i + 1}: ${it.title}`);
    btn.setAttribute("aria-pressed", "false");
    btn.innerHTML = `<img src="${src(it, "th")}" alt="" loading="lazy">`;
    btn.addEventListener("click", () => select(shown.indexOf(it)));
    rail.appendChild(btn);
    return btn;
  });

  // Rows of the rail hold the same number of thumbnails (21 -> 11 + 10, not 14 + 7).
  const fitRail = () => {
    const n = shown.length;
    rail.style.setProperty("--per", String(Math.ceil(n / Math.ceil(n / RV_ROW))));
  };
  fitRail();

  const doms = RV_DOMAINS.filter(([k]) => items.some((it) => it.dom === k));
  if (doms.length > 1) {
    filters.innerHTML = [["all", "All"], ...doms].map(([k, label]) => {
      const n = k === "all" ? items.length : items.filter((it) => it.dom === k).length;
      return `<button type="button" class="filter-pill${k === "all" ? " active" : ""}" data-dom="${k}" aria-pressed="${k === "all"}">${label} <span class="cnt">${n}</span></button>`;
    }).join("");
    const pills = Array.from(filters.children);
    let sizing = 0;
    pills.forEach((pill) => pill.addEventListener("click", () => {
      const f = pill.dataset.dom;
      if (f === filter) return;
      const h0 = rail.offsetHeight;
      filter = f;
      shown = f === "all" ? items : items.filter((it) => it.dom === f);
      pills.forEach((b) => {
        b.classList.toggle("active", b === pill);
        b.setAttribute("aria-pressed", String(b === pill));
      });
      let k = 0;
      thumbs.forEach((b, i) => {
        b.hidden = !shown.includes(items[i]);
        if (!b.hidden) b.style.setProperty("--k", String(k++));
      });
      fitRail();
      // The rail changes its number of rows: glide to the new height instead of jumping the page below.
      clearTimeout(sizing);
      rail.style.height = "";
      const h1 = rail.offsetHeight;
      if (h0 !== h1 && !Motion.reduced) {
        rail.classList.add("sizing");
        rail.style.height = `${h0}px`;
        void rail.offsetWidth;
        rail.style.height = `${h1}px`;
        sizing = setTimeout(() => {
          rail.classList.remove("sizing");
          rail.style.height = "";
        }, 480);
      }
      rail.classList.remove("refill");
      void rail.offsetWidth;
      rail.classList.add("refill");
      const at = shown.indexOf(cur);
      if (at < 0) select(0);
      else {
        idx = at;
        q(".rv-count").textContent = `${idx + 1} / ${shown.length}`;
        centre(thumbs[items.indexOf(cur)]);
      }
    }));
  } else {
    filters.hidden = true;
  }
  root.querySelectorAll(".rv-nav .th-btn").forEach((b) => b.addEventListener("click", () => select(idx + Number(b.dataset.step))));
  root.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    select(idx + (e.key === "ArrowRight" ? 1 : -1));
  });
  if (layersBtn) {
    layersBtn.addEventListener("click", () => {
      const on = !layersBtn.classList.contains("on");
      layersBtn.classList.toggle("on", on);
      layersBtn.setAttribute("aria-pressed", String(on));
      root.classList.toggle("plain", !on);
    });
  }

  // Pairs differ in shape (16:9 + fisheye, 16:9 + 16:9): keep the row as tall as the tallest pair so the page does not jump.
  const fitDual = () => {
    if (!dual) return;
    const cs = getComputedStyle(main);
    if (cs.gridTemplateColumns.split(" ").length < 2) {
      main.style.minHeight = "";
      return;
    }
    const gap = parseFloat(cs.columnGap) || 0;
    const cap = q(".rv-cap");
    const capH = cap ? cap.offsetHeight + parseFloat(getComputedStyle(cap).marginTop) : 0;
    const tallest = Math.max(...items.map((it) => (main.clientWidth - gap) / (it.w / it.h + it.ew / it.eh)));
    main.style.minHeight = `${Math.ceil(tallest + capH)}px`;
  };
  if (dual && "ResizeObserver" in window) {
    let seenW = -1;
    new ResizeObserver(() => {
      if (root.clientWidth === seenW) return;
      seenW = root.clientWidth;
      requestAnimationFrame(fitDual);
    }).observe(root);
  }

  return {
    count: items.length,
    play() {
      if (played) return;
      if (!root.getClientRects().length) return;
      played = true;
      fitDual();
      Motion.onView(root, () => {
        if (idx < 0) select(0);
      });
    },
  };
}

// Track A gallery: pills by camera wearer (and real data), and a few rows until it is opened.
function initGallery() {
  const grid = $("qualGrid"), bar = $("qualFilters"), moreRow = $("qualMoreRow"), more = $("qualMore");
  if (!grid || !bar || !more) return;
  const items = QUAL_ITEMS;
  const base = "./assets/gallery/";
  const sub = "Green: predicted wearer · cyan +: predicted camera position · yellow ○: true camera position · inset: ego view";
  grid.innerHTML = items.map((item) => `
    <figure class="qual-card" data-lightbox="${base}${item.img}" data-lb-w="960" data-lb-h="540" data-lb-title="Track A · ${item.title}" data-lb-sub="${sub}">
      <img src="${base}t/${item.img}" srcset="${base}t/${item.img} 480w, ${base}${item.img} 960w" sizes="(max-width: 600px) 46vw, (max-width: 1100px) 31vw, 300px" width="480" height="270" alt="${item.title}" loading="lazy" decoding="async">
      <figcaption><span>${item.title}</span><span class="tag">${item.badge}</span></figcaption>
    </figure>
  `).join("");
  const cards = Array.from(grid.children);
  const count = $("qualCount");
  if (count) count.textContent = String(items.length);

  const groups = [
    { key: "all", label: "All", test: () => true },
    ...RV_DOMAINS.filter(([k]) => items.some((it) => it.dom === k)).map(([k, label]) => ({ key: k, label, test: (it) => it.dom === k })),
    { key: "real", label: "Real", test: (it) => !!it.real, rule: true },
  ];
  bar.innerHTML = groups.map((g, i) => {
    const pill = `<button type="button" class="filter-pill${i ? "" : " active"}" data-gal="${g.key}" aria-pressed="${!i}">${g.label} <span class="cnt">${items.filter(g.test).length}</span></button>`;
    return g.rule ? `<span class="pill-split"><i class="pill-rule" aria-hidden="true"></i>${pill}</span>` : pill;
  }).join("");
  const pills = Array.from(bar.querySelectorAll(".filter-pill"));

  const mq2 = window.matchMedia("(max-width: 600px)"), mq3 = window.matchMedia("(max-width: 1100px)");
  const cols = () => (mq2.matches ? 2 : mq3.matches ? 3 : 4);
  const label = more.querySelector(".more-label");
  let group = groups[0], open = false, sizing = 0;

  // mode: "init" and "resize" only lay out; "filter" and "more" also bring the new cards in.
  const apply = (mode) => {
    const c = cols(), rows = c > 2 ? 6 : 8;
    const n = items.filter(group.test).length;
    // One or two rows more than the limit are simply shown: a button for them would be noise.
    const lim = n <= c * (rows + 2) ? n : c * rows;
    const fresh = [];
    let k = 0;
    cards.forEach((card, i) => {
      const match = group.test(items[i]);
      const on = match && (open || k < lim);
      if (match) k++;
      card.toggleAttribute("data-lb-skip", !match);
      if (on && (mode === "filter" || (mode === "more" && card.hidden))) fresh.push(card);
      card.hidden = !on;
      card.classList.remove("fresh");
    });
    if (mode === "filter" || mode === "more") {
      void grid.offsetWidth;
      cards.forEach((card) => Motion.show(card));
      if (!Motion.reduced) {
        fresh.forEach((card, j) => {
          card.style.setProperty("--k", String(Math.min(j, 15)));
          card.classList.add("fresh");
        });
      }
    }
    moreRow.hidden = n <= lim;
    more.setAttribute("aria-expanded", String(open));
    label.textContent = open ? "Show fewer" : `Show all ${n}`;
  };
  // The grid changes its number of rows: glide to the new height instead of jumping the page below.
  const settle = () => {
    clearTimeout(sizing);
    grid.classList.remove("sizing");
    grid.style.height = "";
  };
  const glide = (h0) => {
    settle();
    const h1 = grid.offsetHeight;
    if (h0 === h1 || Motion.reduced) return;
    grid.classList.add("sizing");
    grid.style.height = `${h0}px`;
    void grid.offsetWidth;
    grid.style.height = `${h1}px`;
    sizing = setTimeout(settle, 560);
  };

  pills.forEach((pill, i) => pill.addEventListener("click", () => {
    if (groups[i] === group) return;
    const h0 = grid.offsetHeight;
    group = groups[i];
    pills.forEach((b) => {
      b.classList.toggle("active", b === pill);
      b.setAttribute("aria-pressed", String(b === pill));
    });
    apply("filter");
    glide(h0);
  }));
  more.addEventListener("click", () => {
    const y0 = more.getBoundingClientRect().top, h0 = grid.offsetHeight;
    open = !open;
    apply("more");
    if (open) glide(h0);
    else {
      // Closing: the rows above the button go, so keep the button where the pointer is.
      settle();
      window.scrollBy({ top: more.getBoundingClientRect().top - y0, behavior: "instant" });
    }
  });
  [mq2, mq3].forEach((mq) => {
    if (mq.addEventListener) mq.addEventListener("change", () => apply("resize"));
  });

  apply("init");
  Motion.stagger(grid, 55, cols());
}

function initQualitative(resultsPromise) {
  const tabs = Array.from(document.querySelectorAll("#trackTabs .track-tab"));
  const panels = Array.from(document.querySelectorAll("#qualitative .tab-panel"));
  const subBtns = Array.from(document.querySelectorAll("#trackASub .seg-btn"));
  const subPanels = Array.from(document.querySelectorAll("#qtab-track-a .sub-panel"));
  const note = $("trackNote");
  const viewers = {};
  const activeSub = () => (subBtns.find((b) => b.classList.contains("active")) || {}).dataset?.sub;
  const play = (id) => {
    if (viewers[id]) viewers[id].play();
  };
  const setNote = (tab) => {
    if (note) note.innerHTML = `${tab.querySelector(".tt-desc").innerHTML}<span>${tab.querySelector(".tt-metric").innerHTML}</span>`;
  };
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.qtab;
      tabs.forEach((t) => {
        t.classList.toggle("active", t === tab);
        t.setAttribute("aria-selected", String(t === tab));
      });
      panels.forEach((p) => p.classList.toggle("active", p.id === target));
      setNote(tab);
      play(target === "qtab-track-a" ? activeSub() : target);
    });
  });
  if (tabs[0]) setNote(tabs[0]);

  let peeked = false;
  const peekWipe = () => {
    const range = $("wipeRange");
    if (peeked || Motion.reduced || !range) return;
    peeked = true;
    const from = Number(range.value), t0 = performance.now();
    const tick = (now) => {
      const x = Math.min(1, (now - t0) / 1500);
      range.value = String(from + Math.sin(x * Math.PI * 2) * 22 * (1 - x * 0.35));
      range.dispatchEvent(new Event("input"));
      if (x < 1) requestAnimationFrame(tick);
      else {
        range.value = String(from);
        range.dispatchEvent(new Event("input"));
      }
    };
    setTimeout(() => requestAnimationFrame(tick), 450);
  };
  subBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      subBtns.forEach((b) => b.classList.toggle("active", b === btn));
      subPanels.forEach((p) => p.classList.toggle("active", p.id === btn.dataset.sub));
      play(btn.dataset.sub);
      if (btn.dataset.sub === "qa-wipe") peekWipe();
    });
  });

  initGallery();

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

    // A fisheye ego frame (near-square, dark outside the image circle) is shown round, like in the viewers.
    const isFisheye = (img) => {
      const w = img.naturalWidth, h = img.naturalHeight;
      if (!w || Math.abs(w - h) > 0.06 * w) return false;
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 16;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0, 16, 16);
        const d = g.getImageData(0, 0, 16, 16).data;
        return [0, 15, 240, 255].every((i) => d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2] < 90);
      } catch (_) {
        return false;
      }
    };
    wipeEgo.addEventListener("load", () => wipeEgo.classList.toggle("round", isFisheye(wipeEgo)));
    const wBtns = buildSceneStrip(wipeThumbs, SCENES, (idx) => selectWipe(idx));
    function selectWipe(idx) {
      const sc = SCENES[idx];
      wipeRaw.src = `./assets/cards/${sc.tag}_exo_raw.jpg`;
      wipeAnn.src = `./assets/cards/${sc.tag}_exo_ann.jpg`;
      wipeEgo.classList.remove("round");
      wipeEgo.src = `./assets/cards/${sc.tag}_ego_ann.jpg`;
      if (wipeTitle) wipeTitle.textContent = sceneInfo(sc).name;
      wBtns.forEach((b, i) => {
        const on = i === idx;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
    }
    selectWipe(0);
    const wc = $("wipeCount");
    if (wc) wc.textContent = String(wBtns.length);
  }

  Promise.resolve(resultsPromise).then((res) => {
    const data = res || {};
    viewers["qa-compare"] = createViewer($("rvCompare"), "cmp", data.cmp);
    viewers["qtab-track-b"] = createViewer($("rvTrackB"), "trackb", data.trackb);
    viewers["qtab-track-c"] = createViewer($("rvTrackC"), "trackc", data.trackc);
    const cc = $("cmpCount");
    if (cc && data.cmp) cc.textContent = String(data.cmp.length);
    const tab = tabs.find((t) => t.classList.contains("active"));
    if (tab) play(tab.dataset.qtab === "qtab-track-a" ? activeSub() : tab.dataset.qtab);
  });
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
  let grow = Motion.reduced ? 1 : 0;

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
      const pts = mod.vals.map((v, i) => pt(i, v * grow).map((n) => n.toFixed(1)).join(",")).join(" ");
      html += `<polygon points="${pts}" fill="${mod.fill}" stroke="${mod.color}" stroke-width="${mod.width}" stroke-linejoin="round"/>`;
      if (m === 0) {
        for (let i = 0; i < N; i++) {
          const [px, py] = pt(i, mod.vals[i] * grow);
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
  if (!Motion.reduced) {
    Motion.onView(svg.closest(".radar-card"), () => {
      const t0 = performance.now();
      const tick = (now) => {
        const x = Math.min(1, (now - t0) / 1200);
        grow = easeOut(x);
        renderSvg();
        if (x < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
}

function initBenchmarkTabs() {
  const bar = $("benchTabBar");
  const btns = document.querySelectorAll("#benchTabBar .tab-btn");
  const panels = document.querySelectorAll("#results .tab-panel");
  const moveInk = tabInk(bar);
  btns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      btns.forEach((b) => b.classList.toggle("active", b === btn));
      panels.forEach((p) => p.classList.toggle("active", p.id === target));
      moveInk();
    });
  });
}

function initScrollSpy() {
  const links = Array.from(document.querySelectorAll("#navLinks .nav-link"));
  const sections = links.map((a) => document.querySelector(a.dataset.spy || a.getAttribute("href")));
  if (!sections.length || !sections.every(Boolean)) return;
  const ink = document.querySelector("#navLinks .nav-ink");
  let queued = false, shownAt = -1, inkW = -1;
  const moveInk = (k) => {
    const l = links[k];
    if (!ink || !l.offsetWidth || (k === shownAt && l.offsetWidth === inkW)) return;
    shownAt = k;
    inkW = l.offsetWidth;
    ink.style.width = `${l.offsetWidth}px`;
    ink.style.transform = `translate3d(${l.offsetLeft}px, 0, 0)`;
  };
  const update = () => {
    queued = false;
    const line = window.innerHeight * 0.35;
    let k = 0;
    sections.forEach((s, i) => {
      if (s.getBoundingClientRect().top <= line) k = i;
    });
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) k = sections.length - 1;
    links.forEach((l, i) => l.classList.toggle("active", i === k));
    moveInk(k);
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("resize", queue);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queue);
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
  const bar = $("navProgress");
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const y = window.scrollY;
    if (nav) nav.classList.toggle("scrolled", y > 18);
    if (bar) {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max).toFixed(4) : 0})`;
    }
  };
  onScroll();
  window.addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(onScroll);
  }, { passive: true });
  window.addEventListener("resize", onScroll);

  const reduced = Motion.reduced;
  document.querySelectorAll("[data-stagger]").forEach((c) => Motion.stagger(c));
  document.querySelectorAll(".reveal, [data-anim]").forEach((el) => {
    if (el.classList.contains("reveal-mount")) requestAnimationFrame(() => Motion.show(el));
    else Motion.watch(el);
  });
  requestAnimationFrame(Motion.sweep);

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
  window.egoReady = true;
  let extraManifest = null;
  const resultsPromise = fetch(withV("./assets/results/results.json"))
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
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
  initQualitative(resultsPromise);
  initRadar();
  initBenchmarkTabs();
  initScrollSpy();
  initCopyBibtex();
}

boot();
