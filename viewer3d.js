import * as THREE from "./vendor/three/three.module.min.js";
import { OrbitControls } from "./vendor/three/addons/controls/OrbitControls.js";
import { LineSegments2 } from "./vendor/three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "./vendor/three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "./vendor/three/addons/lines/LineMaterial.js";
import { PALETTE, LOOK, cloudColors, loadCloud, fitView, sway, settlePins } from "./cloudfx.js?v=20261227d";

const hex = (s) => parseInt(s.slice(1), 16);
const COL_EXO = hex(PALETTE.exo);
const COL_EGO = hex(PALETTE.ego);
const COL_WEARER = hex(PALETTE.wear);
const COL_OTHER = hex(PALETTE.other);
const FOV = LOOK.fov;

const POINT_VERT = `
attribute vec3 aColor;
attribute float aAlpha;
attribute float aSize;
uniform float uScale;
uniform vec2 uRange;
uniform vec3 uFog;
varying vec3 vColor;
varying float vAlpha;
varying float vSize;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = -mv.z;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uScale > 0.0 ? clamp(aSize * uScale / d, uRange.x, uRange.y) : 1.0;
  vColor = mix(aColor, vec3(1.0), clamp((d - uFog.x) * uFog.y, 0.0, uFog.z));
  vAlpha = aAlpha;
  vSize = gl_PointSize;
}`;

const POINT_FRAG = `
uniform float uOpaque;
uniform float uCut;
varying vec3 vColor;
varying float vAlpha;
varying float vSize;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  if (vAlpha < uCut || (vSize > 3.5 && dot(p, p) > 0.25)) discard;
  gl_FragColor = vec4(vColor, max(vAlpha, uOpaque));
}`;

const WASH_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const WASH_FRAG = `
uniform sampler2D uTex;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(uTex, vUv);
  gl_FragColor = vec4(t.rgb, t.a * uOpacity);
}`;

const FILL_FRAG = `
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uNeed;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(uTex, vUv);
  if (t.a > 0.0) {
    gl_FragColor = t;
    return;
  }
  vec3 sum = vec3(0.0);
  float sa = 0.0;
  float occ = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec4 s = texture2D(uTex, vUv + vec2(float(x), float(y)) * uTexel);
      if (s.a > 0.0) {
        sum += s.rgb * s.a;
        sa += s.a;
        occ += 1.0;
      }
    }
  }
  if (occ < uNeed) {
    gl_FragColor = vec4(1.0, 1.0, 1.0, 0.0);
    return;
  }
  gl_FragColor = vec4(sum / sa, (sa / occ) * clamp((occ - uNeed + 1.0) / 3.0, 0.0, 1.0));
}`;

function makeMarkerTexture(fill, ring = 0) {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const r = size * 0.5;
  if (ring) {
    ctx.beginPath();
    ctx.arc(r, r, r * 0.84, 0, Math.PI * 2);
    ctx.lineWidth = r * ring * 2.3;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.lineWidth = r * ring;
    ctx.strokeStyle = fill;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(r, r, r * 0.96, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r, r, r * 0.64, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeMarker(pos, tex, sizePx) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    size: sizePx,
    sizeAttenuation: false,
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const pts = new THREE.Points(geom, mat);
  pts.renderOrder = 20;
  return pts;
}

export class EgoRay3DViewer {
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
    this.rawScene = null;
    this.sceneGroup = null;
    this.gridObj = null;
    this.cloud = null;
    this.camGroup = null;
    this.rayGroup = null;
    this.otherDotsGroup = null;
    this.wearerGroup = null;
    this.inspectGroup = null;
    this.highlightedId = null;
    this.lineMats = new Set();
    this.pins = [];
    this.loadSeq = 0;
    this._fly = null;
    this._textures = [];
    this.pose = null;
    this.reach = 4;
    this._swayT = 0;
    this._swayAt = [0, 0];
    this._sph = new THREE.Spherical();
    this._off = new THREE.Vector3();
    this._aim = new THREE.Vector3();
    this._lastT = 0;

    this.scene = new THREE.Scene();
    this.backScene = new THREE.Scene();
    this.washScene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 400);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0xffffff, 0);
    this.renderer.autoClear = false;
    this.hostEl.appendChild(this.renderer.domElement);

    this.washRT = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
    this.fillRT = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.fillScene = new THREE.Scene();
    this.fillQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: { uTex: { value: this.washRT.texture }, uTexel: { value: new THREE.Vector2(1, 1) }, uNeed: { value: LOOK.washFill } },
        vertexShader: WASH_VERT,
        fragmentShader: FILL_FRAG,
        depthTest: false,
        depthWrite: false,
      })
    );
    this.fillQuad.frustumCulled = false;
    this.fillScene.add(this.fillQuad);
    this.fog = new THREE.Vector3(0, 0, LOOK.fog);
    this.pointUniforms = { uScale: { value: 1 }, uRange: { value: new THREE.Vector2(1, 4) }, uFog: { value: this.fog } };
    this.washQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: { uTex: { value: this.fillRT.texture }, uOpacity: { value: LOOK.wash } },
        vertexShader: WASH_VERT,
        fragmentShader: WASH_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      })
    );
    this.washQuad.frustumCulled = false;
    this.washQuad.renderOrder = 5;
    this.backScene.add(this.washQuad);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.addEventListener("start", () => {
      this._userInteracting = true;
      this._fly = null;
      this.pose = null;
      this._still();
    });
    this.controls.addEventListener("end", () => {
      this._userInteracting = false;
    });
    this.labelsEl.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.renderer.domElement.dispatchEvent(new WheelEvent("wheel", e));
    }, { passive: false });

    this._onResize = () => this.resize();
    window.addEventListener("resize", this._onResize);
    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.hostEl);
    }
    this._inView = true;
    if (typeof IntersectionObserver !== "undefined") {
      this._io = new IntersectionObserver(
        (entries) => {
          this._inView = entries.some((e) => e.isIntersecting);
        },
        { threshold: 0.01 }
      );
      this._io.observe(this.hostEl);
    }
    this.resize();
    this.clock = new THREE.Clock();
    this._raf = requestAnimationFrame(() => this._loop());
  }

  resize() {
    const w = Math.max(10, this.hostEl.clientWidth);
    const h = Math.max(10, this.hostEl.clientHeight);
    const pr = this.renderer.getPixelRatio();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, true);
    const ww = Math.ceil(w / LOOK.washCell), wh = Math.ceil(h / LOOK.washCell);
    this.washRT.setSize(ww, wh);
    this.fillRT.setSize(ww, wh);
    this.fillQuad.material.uniforms.uTexel.value.set(1 / ww, 1 / wh);
    this.pointUniforms.uScale.value = ((h * 0.5) / Math.tan((FOV * Math.PI) / 360)) * pr;
    this.pointUniforms.uRange.value.set(LOOK.pointMinPx * pr, LOOK.pointMaxPx * pr);
    for (const m of this.lineMats) m.resolution.set(w, h);
    if (this._sized === w * 8192 + h) return;
    this._sized = w * 8192 + h;
    if (this.pose && !this._fly && this.rawScene) this._pose(this._fit(this.pose));
  }

  _still() {
    this._swayT = 0;
    this._swayAt = [0, 0];
  }

  _rest() {
    this._still();
    for (const p of this.pins) p.slot = undefined;
  }

  _fit(preset) {
    const v = fitView(this.rawScene, preset, Math.max(10, this.hostEl.clientWidth), Math.max(10, this.hostEl.clientHeight));
    this.reach = Math.hypot(v.eye[0] - v.target[0], v.eye[1] - v.target[1], v.eye[2] - v.target[2]);
    this.controls.maxDistance = Math.max(4.0, this.currentMeta.orbit_r * 3.2, this.reach * 1.25);
    this.pose = preset;
    return v;
  }

  _calm() {
    const eye = this._off.copy(this.camera.position);
    const target = this._aim.copy(this.controls.target);
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.camera.position.copy(eye);
    this.controls.target.copy(target);
    this.controls.update();
  }

  _pose(v) {
    this._calm();
    this.camera.position.set(...v.eye);
    this.controls.target.set(...v.target);
    this.controls.update();
    this._rest();
  }

  _lines(positions, color, width, opacity = 1.0, xray = LOOK.hidden, dash = 0, lift = 0) {
    const g = new THREE.Group();
    const geom = new LineSegmentsGeometry().setPositions(positions);
    const w = Math.max(10, this.hostEl.clientWidth);
    const h = Math.max(10, this.hostEl.clientHeight);
    const extra = dash ? { dashed: true, dashSize: dash, gapSize: dash * 0.8 } : {};
    const solid = new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthWrite: false, ...extra });
    solid.resolution.set(w, h);
    this.lineMats.add(solid);
    const main = new LineSegments2(geom, solid);
    if (dash) main.computeLineDistances();
    main.renderOrder = 8 + lift;
    g.add(main);
    if (xray > 0) {
      const ghost = new LineMaterial({ color, linewidth: width, transparent: true, opacity: xray * opacity, depthTest: false, depthWrite: false, ...extra });
      ghost.resolution.set(w, h);
      this.lineMats.add(ghost);
      const l = new LineSegments2(geom, ghost);
      if (dash) l.computeLineDistances();
      l.renderOrder = 10 + lift;
      g.add(l);
    }
    return g;
  }

  _marker(pos, fill, sizePx, ring = 0) {
    const tex = makeMarkerTexture(fill, ring);
    this._textures.push(tex);
    return makeMarker(pos, tex, sizePx);
  }

  _frustum(camSpec, color, fill) {
    const o = camSpec.origin;
    const cs = camSpec.corners;
    const tip = camSpec.tip;
    const mid = [0.5 * (cs[0][0] + cs[1][0]), 0.5 * (cs[0][1] + cs[1][1]), 0.5 * (cs[0][2] + cs[1][2])];
    const segs = [
      o, cs[0], o, cs[1], o, cs[2], o, cs[3],
      cs[0], cs[1], cs[1], cs[2], cs[2], cs[3], cs[3], cs[0],
      mid, tip,
    ];
    const g = this._lines(segs.flat(), color, LOOK.frustumPx);
    const planeGeom = new THREE.BufferGeometry();
    planeGeom.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
      ...cs[0], ...cs[1], ...cs[2],
      ...cs[0], ...cs[2], ...cs[3],
    ]), 3));
    const plane = new THREE.Mesh(planeGeom, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: LOOK.planeFill, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
    }));
    plane.renderOrder = 9;
    g.add(plane);
    g.add(this._marker(o, fill, 8.4));
    return g;
  }

  setOption(key, value) {
    this.state[key] = value;
    if (key === "autoOrbit") {
      this._still();
    }
    if (key === "tint") {
      this._rebuildPointCloud();
    }
    this._syncVisibility();
  }

  flyToPreset(preset = "default") {
    if (!this.rawScene) return;
    const v = this._fit(preset);
    this._calm();
    this._fly = {
      startPos: this.camera.position.clone(),
      endPos: new THREE.Vector3(...v.eye),
      startTarget: this.controls.target.clone(),
      endTarget: new THREE.Vector3(...v.target),
      t0: this.clock.getElapsedTime(),
      dur: 0.7,
    };
  }

  resetCamera() {
    this.flyToPreset("default");
  }

  highlightCandidate(candId) {
    this.highlightedId = candId;
    if (this.inspectGroup && this.sceneGroup) {
      this.sceneGroup.remove(this.inspectGroup);
      this.inspectGroup.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          this.lineMats.delete(o.material);
          if (o.material.map) o.material.map.dispose();
          o.material.dispose();
        }
      });
      this.inspectGroup = null;
    }
    for (const p of this.pins) {
      const isHi = candId !== null && p.candId === candId;
      p.el.classList.toggle("highlighted", isHi);
    }
    if (candId === null || !this.currentMeta || !this.sceneGroup) return;
    const c = (this.currentMeta.candidates || []).find((x) => x.id === candId && x.pos);
    if (!c) return;
    const R = this.currentMeta.orbit_r || 3;
    const grp = this._lines([...this.currentMeta.exo_cam.origin, ...c.pos], c.is_wearer ? COL_WEARER : COL_OTHER, 1.2, 0.95, 0.6, R * 0.03);
    grp.add(makeMarker(c.pos, makeMarkerTexture(c.is_wearer ? PALETTE.wear : PALETTE.other, 0.1), 31));
    this.inspectGroup = grp;
    this.sceneGroup.add(grp);
  }

  async loadScene(tag) {
    const token = ++this.loadSeq;
    this.statusEl.textContent = "Loading 3D point cloud…";
    this.statusEl.classList.remove("hidden");

    try {
      const entry = await loadCloud(tag);
      if (token !== this.loadSeq) return null;
      this._mountScene(entry);
      this.statusEl.classList.add("hidden");
      return entry.meta;
    } catch (err) {
      if (token === this.loadSeq) {
        this.statusEl.textContent = "3D scene load error: " + err.message;
      }
      return null;
    }
  }

  _disposeCloud() {
    if (!this.cloud) return;
    for (const o of this.cloud.objects) {
      o.parent.remove(o);
      o.geometry.dispose();
      o.material.dispose();
    }
    this.cloud = null;
  }

  _clearCurrent() {
    this._fly = null;
    this.highlightedId = null;
    this._disposeCloud();
    if (this.gridObj) {
      this.backScene.remove(this.gridObj);
      this.gridObj.geometry.dispose();
      this.gridObj.material.dispose();
      this.gridObj = null;
    }
    if (this.sceneGroup) {
      this.scene.remove(this.sceneGroup);
      this.sceneGroup.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) obj.material.dispose();
      });
      this.sceneGroup = null;
    }
    for (const t of this._textures) t.dispose();
    this._textures = [];
    this.lineMats.clear();
    this.camGroup = null;
    this.rayGroup = null;
    this.otherDotsGroup = null;
    this.wearerGroup = null;
    this.inspectGroup = null;
    this.labelsEl.innerHTML = "";
    this.pins = [];
  }

  _buildGrid(meta) {
    const { center, reach } = this.rawScene.frame;
    const gs = reach * LOOK.floor;
    const yf = meta.y_floor;
    const N = 10, S = 12;
    const base = new THREE.Color(hex(PALETTE.grid));
    const pos = [];
    const col = [];
    const fade = (x, z) => {
      const a = 1 - Math.max(0, Math.min(1, (Math.hypot(x, z) / gs - 0.3) / 0.68));
      return a <= 0.02 ? 0 : 0.14 + 0.62 * a * a;
    };
    const push = (x, z) => {
      pos.push(x, yf, z);
      col.push(base.r, base.g, base.b, fade(x, z));
    };
    for (let k = -N; k <= N; k++) {
      const o = (k / N) * gs;
      for (let j = 0; j < S * 2; j++) {
        const u0 = (j / S - 1) * gs, u1 = ((j + 1) / S - 1) * gs;
        push(u0, o);
        push(u1, o);
        push(o, u0);
        push(o, u1);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
    this.gridObj = new THREE.LineSegments(geom, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: false, depthWrite: false }));
    this.gridObj.position.set(center[0], 0, center[2]);
    this.gridObj.renderOrder = 1;
    this.backScene.add(this.gridObj);
  }

  _mountScene(entry) {
    this._clearCurrent();
    this.currentMeta = entry.meta;
    this.rawScene = entry;

    const meta = entry.meta;
    const root = new THREE.Group();
    this.sceneGroup = root;
    this.scene.add(root);

    this._buildGrid(meta);
    this._rebuildPointCloud();

    this.camGroup = new THREE.Group();
    this.camGroup.add(this._frustum(meta.exo_cam, COL_EXO, PALETTE.exo));
    this.camGroup.add(this._frustum(meta.ego_cam, COL_EGO, PALETTE.ego));
    root.add(this.camGroup);

    this.rayGroup = new THREE.Group();
    this.rayGroup.add(this._lines([...meta.ray.start, ...meta.ray.end], COL_EGO, LOOK.rayPx, 1.0, LOOK.hidden, 0, 3));
    root.add(this.rayGroup);

    this.wearerGroup = new THREE.Group();
    const wCand = meta.candidates.find((c) => c.is_wearer && c.pos);
    if (wCand) {
      this.wearerGroup.add(this._marker(wCand.pos, PALETTE.wear, 23.4, 0.13));
      this.wearerGroup.add(this._marker(wCand.pos, PALETTE.wear, 9.2));
    }
    root.add(this.wearerGroup);

    this.otherDotsGroup = new THREE.Group();
    const redTex = makeMarkerTexture(PALETTE.other);
    this._textures.push(redTex);
    for (const c of meta.candidates) {
      if (c.is_wearer || !c.pos) continue;
      this.otherDotsGroup.add(makeMarker(c.pos, redTex, 8.4));
    }
    root.add(this.otherDotsGroup);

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
      this.pins.push({ pos: new THREE.Vector3(...pos), el, groupKey, candId, kind: cls });
    };
    addPin(meta.exo_cam.origin, "Exo", "exo", "cameras");
    addPin(meta.ego_cam.origin, "Ego", "ego", "cameras");
    if (wCand) {
      addPin(wCand.pos, `Wearer #${wCand.id}`, "wearer", "ray", wCand.id);
    }
    for (const c of meta.candidates) {
      if (c.is_wearer || !c.pos) continue;
      addPin(c.pos, `#${c.id}`, "other", "redDots", c.id);
    }

    this.controls.minDistance = Math.max(0.25, meta.orbit_r * 0.22);
    this._pose(this._fit("default"));
    this._syncVisibility();
  }

  _rebuildPointCloud() {
    if (!this.rawScene || !this.sceneGroup) return;
    this._disposeCloud();
    const s = this.rawScene;
    const { pos, alpha, wash, size, n } = s;
    const rgb = cloudColors(s, this.state.tint);
    const lists = [[], [], []];
    for (let i = 0; i < n; i++) {
      const a = alpha[i];
      if (a < 0.04 && wash[i] < 0.04) continue;
      lists[a >= 0.97 ? 0 : a >= 0.04 ? 1 : 2].push(i);
    }
    const m = lists[0].length + lists[1].length + lists[2].length;
    const p = new Float32Array(m * 3);
    const c = new Uint8Array(m * 3);
    const a = new Float32Array(m);
    const w = new Float32Array(m);
    const z = new Float32Array(m);
    let k = 0;
    for (const list of lists) {
      for (const i of list) {
        const i3 = i * 3, k3 = k * 3;
        p[k3] = pos[i3];
        p[k3 + 1] = pos[i3 + 1];
        p[k3 + 2] = pos[i3 + 2];
        c[k3] = rgb[i3];
        c[k3 + 1] = rgb[i3 + 1];
        c[k3 + 2] = rgb[i3 + 2];
        a[k] = alpha[i];
        w[k] = wash[i];
        z[k] = size[i];
        k++;
      }
    }
    const posAttr = new THREE.BufferAttribute(p, 3);
    const colAttr = new THREE.BufferAttribute(c, 3, true);
    const sizeAttr = new THREE.BufferAttribute(z, 1);
    const part = (alphaAttr, start, count, opts, uniforms) => {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", posAttr);
      geom.setAttribute("aColor", colAttr);
      geom.setAttribute("aAlpha", alphaAttr);
      geom.setAttribute("aSize", sizeAttr);
      geom.setDrawRange(start, count);
      const obj = new THREE.Points(geom, new THREE.ShaderMaterial({ vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, uniforms, ...opts }));
      obj.frustumCulled = false;
      return obj;
    };
    const alphaAttr = new THREE.BufferAttribute(a, 1);
    const nSolid = lists[0].length, nFaded = lists[1].length;
    const u = this.pointUniforms;
    const none = { value: 0 };
    const solid = part(alphaAttr, 0, nSolid, {}, { ...u, uOpaque: { value: 1 }, uCut: none });
    const veil = part(alphaAttr, nSolid, nFaded, { colorWrite: false }, { ...u, uOpaque: { value: 1 }, uCut: { value: LOOK.veilHides } });
    veil.renderOrder = 1;
    const faded = part(alphaAttr, nSolid, nFaded, { transparent: true, depthWrite: false }, { ...u, uOpaque: none, uCut: none });
    faded.renderOrder = 2;
    const under = part(new THREE.BufferAttribute(w, 1), 0, m, {}, { uScale: none, uRange: u.uRange, uFog: u.uFog, uOpaque: none, uCut: none });
    this.sceneGroup.add(solid, veil, faded);
    this.washScene.add(under);
    this.cloud = { objects: [solid, veil, faded, under] };
  }

  _syncVisibility() {
    if (this.camGroup) this.camGroup.visible = Boolean(this.state.cameras);
    if (this.rayGroup) this.rayGroup.visible = Boolean(this.state.ray);
    if (this.wearerGroup) this.wearerGroup.visible = Boolean(this.state.ray || this.state.redDots);
    if (this.otherDotsGroup) this.otherDotsGroup.visible = Boolean(this.state.redDots);
  }

  _updatePins() {
    if (!this.pins.length) return;
    const w = this.hostEl.clientWidth;
    const h = this.hostEl.clientHeight;
    const v = new THREE.Vector3();
    for (const p of this.pins) {
      let show = true;
      if (p.groupKey === "cameras" && !this.state.cameras) show = false;
      if (p.groupKey === "ray" && !(this.state.ray || this.state.redDots)) show = false;
      if (p.groupKey === "redDots" && !this.state.redDots) show = false;
      p.at = null;
      if (!show) continue;
      v.copy(p.pos).project(this.camera);
      if (v.z < -1 || v.z > 1) continue;
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      if (x >= 6 && x <= w - 6 && y >= 12 && y <= h - 12) p.at = [x, y];
    }
    settlePins(this.pins, w, h);
  }

  _loop() {
    this._raf = requestAnimationFrame(() => this._loop());
    if (!this._inView) return;
    const t = this.clock.getElapsedTime();
    const dt = Math.min(0.1, t - this._lastT);
    this._lastT = t;

    if (this._fly) {
      const raw = Math.min(1.0, (t - this._fly.t0) / this._fly.dur);
      const u = 1.0 - Math.pow(1.0 - raw, 3);
      this.camera.position.lerpVectors(this._fly.startPos, this._fly.endPos, u);
      this.controls.target.lerpVectors(this._fly.startTarget, this._fly.endTarget, u);
      if (raw >= 1.0) {
        this._fly = null;
        this._rest();
      }
    } else if (this.state.autoOrbit && !this._userInteracting && this.rawScene) {
      this._swayT += dt;
      const at = sway(this._swayT);
      const off = this._off.copy(this.camera.position).sub(this.controls.target);
      this._sph.setFromVector3(off);
      this._sph.theta += at[0] - this._swayAt[0];
      this._sph.phi = Math.max(Math.PI / 2 - LOOK.elMax, Math.min(Math.PI / 2 - LOOK.elMin, this._sph.phi - (at[1] - this._swayAt[1])));
      this.camera.position.copy(this.controls.target).add(off.setFromSpherical(this._sph));
      this._swayAt = at;
    }
    this.controls.update();

    const meta = this.currentMeta;
    if (meta) {
      const R = meta.orbit_r || 3;
      const eye = this.camera.position;
      this.fog.set(eye.distanceTo(this.controls.target) - 0.1 * R, LOOK.fog / (LOOK.fogRange * R), LOOK.fog);
      if (this.gridObj) {
        const dy = Math.abs(eye.y - meta.y_floor);
        const g = this.gridObj.position;
        const tilt = Math.max(0, Math.min(1, (dy / (Math.hypot(eye.x - g.x, eye.y - meta.y_floor, eye.z - g.z) || 1) - 0.05) / 0.2));
        this.gridObj.material.opacity = tilt;
        this.gridObj.visible = tilt > 0;
      }
    }
    const r = this.renderer;
    r.setRenderTarget(this.washRT);
    r.clear();
    r.render(this.washScene, this.camera);
    r.setRenderTarget(this.fillRT);
    r.clear();
    r.render(this.fillScene, this.camera);
    r.setRenderTarget(null);
    r.clear();
    r.render(this.backScene, this.camera);
    r.render(this.scene, this.camera);
    this._updatePins();
  }
}
