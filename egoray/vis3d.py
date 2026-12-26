import base64
import functools
import io
import itertools
import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .geometry import centre, unit

COL_EXO = (47, 125, 225)
COL_EGO = (224, 136, 16)
COL_WEARER = (22, 163, 107)
COL_OTHER = (222, 84, 76)
COL_TEXT = (110, 119, 129)
FADE = (0.08, 0.13)
CUES = dict(Exo=(0.13, 0.17), exo_pts=(0.14, 0.30), ctx_pts=(0.26, 0.38), Ego=(0.30, 0.36), ray=(0.39, 0.54), mark=(0.51, 0.56), tint=(0.57, 0.65), bars=(0.59, 0.69))
STEPS = ("Reconstruct", "Cast the ego ray", "Read out the wearer")
STEP_AT = (0.13, 0.39, 0.57)


def depth_edge(depth, rtol=0.03):
    d = np.asarray(depth, np.float32)
    h, w = d.shape
    mask = np.zeros((h, w), bool)
    for sy, sx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        y0, y1 = max(0, -sy), h - max(0, sy)
        x0, x1 = max(0, -sx), w - max(0, sx)
        a = d[y0:y1, x0:x1]
        b = d[y0 + sy:y1 + sy, x0 + sx:x1 + sx]
        mask[y0:y1, x0:x1] |= np.abs(a - b) > rtol * np.maximum(a, 1e-6)
    return mask


def _valid_box(meta_v, hw_v, H, W, margin=2):
    sx, sy, pl, pt = meta_v
    h, w = hw_v
    x0 = max(0, int(round(pl)) + margin)
    y0 = max(0, int(round(pt)) + margin)
    x1 = min(W, int(round(pl + w * sx)) - margin)
    y1 = min(H, int(round(pt + h * sy)) - margin)
    if x1 <= x0 or y1 <= y0:
        return 0, 0, W, H
    return x0, y0, x1, y1


def unproject_scene(x, meta, hw, geo, regs_c, cands, wearer, conf_thres=20.0, edge_rtol=0.03, max_points=180000, include_ego=True):
    imgs = x.detach().cpu().numpy() if hasattr(x, "detach") else np.asarray(x, np.float32)
    imgs = (np.clip(imgs, 0.0, 1.0).transpose(0, 2, 3, 1) * 255.0).round().astype(np.uint8)
    H, W = imgs.shape[1:3]
    ext = np.asarray(geo["ext"], np.float64)
    intr = np.asarray(geo["intr"], np.float64)
    dep = np.asarray(geo["depth"], np.float32)
    conf = np.asarray(geo["conf"], np.float32)
    R0, t0 = ext[0, :3, :3], ext[0, :3, 3]
    R1, t1 = ext[1, :3, :3], ext[1, :3, 3]
    c_ego = R0 @ centre(ext[1]) + t0
    R_ego = R0 @ R1.T
    cmap = np.full((H, W), -1, np.int32)
    for cid in cands:
        if cid in regs_c:
            ys, xs = regs_c[cid]
            ok = (ys >= 0) & (ys < H) & (xs >= 0) & (xs < W)
            cmap[ys[ok], xs[ok]] = int(cid)
    uu, vv = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
    pts_all, rgb_all, cid_all, vid_all = [], [], [], []
    views = (0, 1) if include_ego else (0,)
    for vi in views:
        d = dep[vi]
        c = conf[vi]
        K = intr[vi]
        x0, y0, x1, y1 = _valid_box(meta[vi], hw[vi], H, W)
        box = np.zeros((H, W), bool)
        box[y0:y1, x0:x1] = True
        ok = box & np.isfinite(d) & (d > 1e-4) & np.isfinite(c) & (c > 1e-5)
        if edge_rtol > 0:
            ok &= ~depth_edge(d, edge_rtol)
        if ok.sum() < 200:
            ok = box & np.isfinite(d) & (d > 1e-4)
        if ok.sum() == 0:
            continue
        if conf_thres > 0:
            thr = float(np.percentile(c[ok], np.clip(conf_thres, 0.0, 95.0)))
            kept = ok & (c >= thr)
            if kept.sum() >= 200:
                ok = kept
        zmax = float(np.percentile(d[ok], 94.0))
        kept = ok & (d <= zmax * 1.08)
        if kept.sum() >= 200:
            ok = kept
        u, v, z = uu[ok], vv[ok], d[ok]
        pc = np.stack([(u - K[0, 2]) / K[0, 0] * z, (v - K[1, 2]) / K[1, 1] * z, z], 1).astype(np.float64)
        if vi == 1:
            pc = pc @ R_ego.T + c_ego[None, :]
        pts_all.append(pc.astype(np.float32))
        rgb_all.append(imgs[vi][ok])
        cid_all.append(cmap[ok] if vi == 0 else np.full(len(pc), -1, np.int32))
        vid_all.append(np.full(len(pc), vi, np.uint8))
    if pts_all:
        pts = np.concatenate(pts_all, 0)
        rgb = np.concatenate(rgb_all, 0)
        cid = np.concatenate(cid_all, 0)
        vid = np.concatenate(vid_all, 0)
    else:
        pts = np.zeros((0, 3), np.float32)
        rgb = np.zeros((0, 3), np.uint8)
        cid = np.zeros((0,), np.int32)
        vid = np.zeros((0,), np.uint8)
    if max_points and len(pts) > max_points:
        rng = np.random.default_rng(0)
        c_idx = np.flatnonzero(cid >= 0)
        b_idx = np.flatnonzero(cid < 0)
        keep_c = c_idx if len(c_idx) <= max_points // 2 else rng.choice(c_idx, max_points // 2, replace=False)
        rem = max_points - len(keep_c)
        keep_b = b_idx if len(b_idx) <= rem else rng.choice(b_idx, rem, replace=False)
        sel = np.sort(np.concatenate([keep_c, keep_b]))
        pts, rgb, cid, vid = pts[sel], rgb[sel], cid[sel], vid[sel]
    cand_pts = {}
    K0 = intr[0]
    for c_val in cands:
        c_int = int(c_val)
        c_pts = pts[cid == c_int]
        if len(c_pts) >= 5:
            cand_pts[c_int] = np.median(c_pts, axis=0).astype(np.float64)
        elif c_int in regs_c and len(regs_c[c_int][0]):
            ys, xs = regs_c[c_int]
            ok_c = (ys >= 0) & (ys < H) & (xs >= 0) & (xs < W)
            ys, xs = ys[ok_c], xs[ok_c]
            if len(ys):
                z_med = float(np.median(dep[0][ys, xs]))
                cand_pts[c_int] = np.array([(float(np.median(xs)) - K0[0, 2]) / K0[0, 0] * z_med,
                                            (float(np.median(ys)) - K0[1, 2]) / K0[1, 1] * z_med, z_med], np.float64)
    wearer_pt = cand_pts.get(int(wearer), c_ego.copy())
    return dict(pts=pts, rgb=rgb, cand=cid, view=vid, c_ego=c_ego.astype(np.float64), R_ego=R_ego.astype(np.float64),
                K_exo=intr[0].astype(np.float64), K_ego=intr[1].astype(np.float64), canvas=(H, W),
                boxes=[_valid_box(meta[v], hw[v], H, W, 0) for v in (0, 1)],
                wearer=int(wearer), wearer_pt=wearer_pt, cand_pts=cand_pts, cands=[int(c) for c in cands])


def colorize_points(rgb, cand, wearer, strength=1.0):
    out = rgb.astype(np.float32).copy()
    if strength <= 0:
        return rgb.copy()
    is_w = cand == int(wearer)
    is_o = (cand >= 0) & ~is_w
    aw = 0.52 * float(strength)
    ao = 0.30 * float(strength)
    if np.any(is_w):
        out[is_w] = (1.0 - aw) * out[is_w] + aw * np.array(COL_WEARER, np.float32)
    if np.any(is_o):
        out[is_o] = (1.0 - ao) * out[is_o] + ao * np.array(COL_OTHER, np.float32)
    return out.clip(0, 255).astype(np.uint8)


def _frustum_points(origin, R, K, box, depth):
    x0, y0, x1, y1 = box
    fx, fy, cx, cy = K[0, 0], K[1, 1], K[0, 2], K[1, 2]
    corners_c = np.array([
        [(x0 - cx) / fx * depth, (y0 - cy) / fy * depth, depth],
        [(x1 - cx) / fx * depth, (y0 - cy) / fy * depth, depth],
        [(x1 - cx) / fx * depth, (y1 - cy) / fy * depth, depth],
        [(x0 - cx) / fx * depth, (y1 - cy) / fy * depth, depth],
    ], np.float64)
    corners_w = corners_c @ R.T + origin[None, :]
    top = (y0 - cy) / fy * depth
    up_tip = np.array([(0.5 * (x0 + x1) - cx) / fx * depth, top - 0.16 * (y1 - y0) / fy * depth, depth], np.float64) @ R.T + origin
    return np.asarray(origin, np.float64), corners_w, up_tip


def _tube_mesh(a, b, radius, rgba, sections=8):
    import trimesh

    v = np.asarray(b, np.float64) - np.asarray(a, np.float64)
    length = float(np.linalg.norm(v))
    if length < 1e-6:
        return None
    mesh = trimesh.creation.cylinder(radius=radius, height=length, sections=sections)
    z = v / length
    ref = np.array([0.0, 1.0, 0.0]) if abs(z[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    x = np.cross(ref, z)
    x /= max(np.linalg.norm(x), 1e-9)
    y = np.cross(z, x)
    T = np.eye(4)
    T[:3, 0], T[:3, 1], T[:3, 2], T[:3, 3] = x, y, z, 0.5 * (np.asarray(a) + np.asarray(b))
    mesh.apply_transform(T)
    mesh.visual.vertex_colors = np.tile(np.asarray(rgba, np.uint8), (len(mesh.vertices), 1))
    return mesh


def build_glb(scene_data, out_path=None, highlight=True, show_cameras=True, show_ray=True, include_ego=True):
    import trimesh

    pts = scene_data["pts"]
    rgb = scene_data["rgb"]
    cid = scene_data["cand"]
    vid = scene_data["view"]
    if not include_ego:
        m = vid == 0
        pts, rgb, cid = pts[m], rgb[m], cid[m]
    cols = colorize_points(rgb, cid, scene_data["wearer"], 1.0 if highlight else 0.0)
    sc = trimesh.Scene()
    if len(pts):
        rgba = np.c_[cols, np.full((len(cols), 1), 255, np.uint8)]
        sc.add_geometry(trimesh.PointCloud(vertices=pts.astype(np.float32), colors=rgba), node_name="points")
    span = float(np.linalg.norm(np.percentile(pts, 90, axis=0) - np.percentile(pts, 10, axis=0))) if len(pts) >= 20 else 4.0
    c_ego = scene_data["c_ego"]
    wearer_pt = scene_data["wearer_pt"]
    span = max(span, float(np.linalg.norm(c_ego)), 1.0)
    cam_d = float(np.clip(0.085 * span, 0.12, 0.55))
    rad = cam_d * 0.045
    if show_cameras:
        for name, orig, R, K, box, col in (
            ("exo_cam", np.zeros(3), np.eye(3), scene_data["K_exo"], scene_data["boxes"][0], (*COL_EXO, 255)),
            ("ego_cam", c_ego, scene_data["R_ego"], scene_data["K_ego"], scene_data["boxes"][1], (*COL_EGO, 255)),
        ):
            o, cs, tip = _frustum_points(orig, R, K, box, cam_d)
            segs = [(o, cs[k]) for k in range(4)] + [(cs[k], cs[(k + 1) % 4]) for k in range(4)] + [(0.5 * (cs[0] + cs[1]), tip)]
            parts = [m for a, b in segs if (m := _tube_mesh(a, b, rad, col)) is not None]
            sp = trimesh.creation.icosphere(subdivisions=2, radius=rad * 2.2)
            sp.apply_translation(o)
            sp.visual.vertex_colors = np.tile(np.asarray(col, np.uint8), (len(sp.vertices), 1))
            parts.append(sp)
            sc.add_geometry(trimesh.util.concatenate(parts), node_name=name)
    if show_ray:
        ray_dir = unit(c_ego)
        if np.linalg.norm(c_ego) > 1e-4:
            ray_len = max(float(np.linalg.norm(c_ego)) * 1.15, float(np.dot(wearer_pt, ray_dir)) + 0.15 * cam_d)
            end_pt = ray_dir * ray_len
            beam = _tube_mesh(np.zeros(3), end_pt, rad * 1.35, (*COL_EGO, 255), sections=10)
            if beam is not None:
                sc.add_geometry(beam, node_name="egoray")
            hit = trimesh.creation.icosphere(subdivisions=2, radius=rad * 2.8)
            hit.apply_translation(wearer_pt)
            hit.visual.vertex_colors = np.tile(np.asarray((*COL_WEARER, 255), np.uint8), (len(hit.vertices), 1))
            sc.add_geometry(hit, node_name="wearer_marker")
    if highlight:
        for c_id, c_pt in scene_data.get("cand_pts", {}).items():
            if int(c_id) == int(scene_data["wearer"]):
                continue
            mk = trimesh.creation.icosphere(subdivisions=2, radius=rad * 2.2)
            mk.apply_translation(c_pt)
            mk.visual.vertex_colors = np.tile(np.asarray((*COL_OTHER, 255), np.uint8), (len(mk.vertices), 1))
            sc.add_geometry(mk, node_name=f"candidate_{int(c_id)}")
    center = np.median(pts, axis=0) if len(pts) else np.zeros(3)
    T_align = np.eye(4)
    T_align[:3, :3] = np.diag([1.0, -1.0, -1.0])
    T_align[:3, 3] = -(T_align[:3, :3] @ center)
    sc.apply_transform(T_align)
    if out_path is not None:
        Path(out_path).parent.mkdir(parents=True, exist_ok=True)
        sc.export(str(out_path))
        return str(out_path)
    return sc


def _ease(x):
    x = float(np.clip(x, 0.0, 1.0))
    return x * x * (3.0 - 2.0 * x)


def _ramp(u, a, b):
    return _ease((u - a) / (b - a))


def _look_at(eye, target, up=(0.0, -1.0, 0.0)):
    f = unit(np.asarray(target, np.float64) - np.asarray(eye, np.float64))
    u0 = np.asarray(up, np.float64)
    r = np.cross(f, u0)
    if np.linalg.norm(r) < 1e-6:
        r = np.cross(f, np.array([1.0, 0.0, 0.0]))
    r = unit(r)
    d = np.cross(f, r)
    R = np.stack([r, d, f], 0)
    t = -(R @ np.asarray(eye, np.float64))
    return R, t


def _orbit(rig, rad, u):
    w = 2.0 * math.pi * u
    az = math.radians(8.0 * math.sin(w))
    el = float(np.clip(rig["el0"] + math.radians(14.0 + 3.0 * math.cos(w)), math.radians(-12.0), math.radians(66.0)))
    eye = rig["focus"] + rad * (math.cos(el) * (math.cos(az) * rig["e1"] + math.sin(az) * rig["e2"]) + math.sin(el) * rig["up"])
    return _look_at(eye, rig["focus"], rig["up"])


def _font(size, bold=False):
    names = (("Inter-SemiBold.ttf", "DejaVuSans-Bold.ttf", "LiberationSans-Bold.ttf", "arialbd.ttf", "Arial Bold.ttf") if bold
             else ("Inter-Medium.ttf", "DejaVuSans.ttf", "LiberationSans-Regular.ttf", "arial.ttf", "Arial.ttf"))
    for name in names:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def _over(im, mask, col, x=0, y=0, alpha=1.0):
    h, w = mask.shape[:2]
    x0, y0 = max(x, 0), max(y, 0)
    x1, y1 = min(x + w, im.shape[1]), min(y + h, im.shape[0])
    if x1 <= x0 or y1 <= y0 or alpha <= 0:
        return
    m = mask[y0 - y:y1 - y, x0 - x:x1 - x].astype(np.float32) * (alpha / 255.0)
    c = np.asarray(col, np.float32) / 255.0
    if c.ndim == 3:
        c = c[y0 - y:y1 - y, x0 - x:x1 - x]
    reg = im[y0:y1, x0:x1]
    reg *= 1.0 - m[..., None]
    reg[..., :3] += m[..., None] * c
    reg[..., 3] += m


def _paint(im, mask, col, alpha=1.0):
    x, y, w, h = cv2.boundingRect(mask)
    if w and h:
        _over(im, mask[y:y + h, x:x + w], col, x, y, alpha)


def _rrect(w, h, r):
    im = Image.new("L", (w * 4, h * 4), 0)
    ImageDraw.Draw(im).rounded_rectangle((0, 0, w * 4 - 1, h * 4 - 1), radius=r * 4, fill=255)
    return np.asarray(im.resize((w, h), Image.Resampling.BOX))


def _disc(im, x, y, r, col, alpha=1.0, width=0):
    k = int(math.ceil(r + width)) + 3
    m = np.zeros((2 * k + 1, 2 * k + 1), np.uint8)
    xi, yi = int(math.floor(x)), int(math.floor(y))
    c = (int(round((k + x - xi) * 16)), int(round((k + y - yi) * 16)))
    cv2.circle(m, c, int(round(r * 16)), 255, width if width > 0 else -1, cv2.LINE_AA, 4)
    _over(im, m, col, xi - k, yi - k, alpha)


def _text(im, x, y, txt, font, col, alpha=1.0, anchor="lm"):
    l, t, r, b = font.getbbox(txt, anchor=anchor)
    m = Image.new("L", (r - l + 2, b - t + 2), 0)
    ImageDraw.Draw(m).text((1 - l, 1 - t), txt, fill=255, font=font, anchor=anchor)
    _over(im, np.asarray(m), col, int(round(x)) + l - 1, int(round(y)) + t - 1, alpha)


def _chip_size(txt, font):
    return int(math.ceil(font.getlength(txt))) + 2 * int(round(font.size * 0.62)), int(round(font.size * 1.72))


def _chip(im, x, y, txt, font, col, alpha=1.0):
    w, h = _chip_size(txt, font)
    _over(im, _rrect(w, h, h // 2), col, x, y, alpha)
    _text(im, x + w / 2, y + h / 2, txt, font, (255, 255, 255), alpha, "mm")
    return w, h


def _inner(im):
    h, w = im.shape[:2]
    dark = (im.max(axis=2) < 24).astype(np.uint8)
    corners = ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1))
    out = np.full((h, w), 255, np.uint8)
    if not all(dark[y, x] for x, y in corners):
        return out
    seen = np.zeros((h + 2, w + 2), np.uint8)
    for x, y in corners:
        if dark[y, x] == 1:
            cv2.floodFill(dark, seen, (x, y), 2)
    if (dark == 2).mean() < 0.06:
        return out
    ys, xs = np.nonzero(cv2.morphologyEx((dark != 2).astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)))
    pts = np.stack([xs, ys], 1).astype(np.int32)
    out[:] = 0
    (cx, cy), r = cv2.minEnclosingCircle(pts)
    fit = min(cx, cy, w - 1 - cx, h - 1 - cy)
    cv2.circle(out, _fixed((cx, cy)), int(round((fit if fit > 0.85 * r else r - 1.5) * 16)), 255, -1, cv2.LINE_AA, 4)
    if (dark[out > 127] == 2).mean() > 0.03:
        out[:] = 0
        cv2.fillConvexPoly(out, cv2.convexHull(pts), 255, cv2.LINE_AA)
        out = cv2.erode(out, np.ones((3, 3), np.uint8))
    return out


def _card(im, box_w, box_h, radius):
    h, w = im.shape[:2]
    s = min(box_w / w, box_h / h)
    nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))
    rgb = cv2.resize(im, (nw, nh), interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC)
    mask = np.minimum(_rrect(nw, nh, radius), cv2.resize(_inner(im), (nw, nh), interpolation=cv2.INTER_AREA))
    return rgb, mask, s


def _annotate(rgb, hw, regs, cands, wearer, lw):
    H, W = hw
    nh, nw = rgb.shape[:2]
    out = rgb.astype(np.float32)
    outlines, tags = [], []
    for cid in cands:
        if cid not in regs:
            continue
        p = np.asarray(regs[cid][0]).astype(np.int32)
        p = p[(p[:, 0] >= 0) & (p[:, 0] < W) & (p[:, 1] >= 0) & (p[:, 1] < H)]
        if not len(p):
            continue
        m = np.zeros((H, W), np.uint8)
        m[p[:, 1], p[:, 0]] = 255
        m = cv2.resize(m, (nw, nh), interpolation=cv2.INTER_AREA)
        is_w = int(cid) == int(wearer)
        col = np.array(COL_WEARER if is_w else COL_OTHER, np.float32)
        a = (0.46 if is_w else 0.20) * (m.astype(np.float32) / 255.0)[..., None]
        out = out * (1.0 - a) + a * col
        solid = (m > 96).astype(np.uint8)
        outlines.append((cv2.findContours(solid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], COL_WEARER if is_w else COL_OTHER))
        ys, xs = np.nonzero(solid)
        if len(xs):
            tags.append((int(cid), float(xs.mean()), float(ys.min()), is_w))
    out = out.clip(0, 255).astype(np.uint8)
    for cnts, col in outlines:
        cv2.drawContours(out, cnts, -1, col, lw, cv2.LINE_AA)
    return out, tags


@functools.lru_cache(maxsize=None)
def _offsets(half):
    r = half * 0.5
    k = int(math.floor(r))
    return np.array([(dx, dy) for dy in range(-k, k + 1) for dx in range(-k, k + 1) if dx * dx + dy * dy <= r * r + 0.3], np.int64)


def _splat(u, v, z, rad, rw, rh):
    ui = np.rint(u).astype(np.int64)
    vi = np.rint(v).astype(np.int64)
    half = np.clip(np.rint(rad * 2.0), 1, 9).astype(np.int64)
    lin, zz, ids = [], [], []
    for c in np.unique(half):
        off = _offsets(int(c))
        k = int(np.abs(off).max())
        sel = np.flatnonzero((half == c) & (ui >= k) & (ui < rw - k) & (vi >= k) & (vi < rh - k))
        if not len(sel):
            continue
        lin.append(((vi[sel, None] + off[None, :, 1]) * rw + ui[sel, None] + off[None, :, 0]).ravel())
        zz.append(np.repeat(z[sel].astype(np.float32), len(off)))
        ids.append(np.repeat(sel, len(off)))
    zbuf = np.full(rh * rw, np.inf, np.float32)
    idx = np.full(rh * rw, -1, np.int64)
    if lin:
        lin, zz, ids = np.concatenate(lin), np.concatenate(zz), np.concatenate(ids)
        np.minimum.at(zbuf, lin, zz)
        hit = zz <= zbuf[lin]
        idx[lin[hit]] = ids[hit]
    return idx.reshape(rh, rw), zbuf.reshape(rh, rw)


def _fixed(p):
    return int(round(float(p[0]) * 16.0)), int(round(float(p[1]) * 16.0))


def _segment(vis, hid, zbuf, a, b, cam, width):
    R, t, f, cx, cy, near = cam
    pa, pb = R @ a + t, R @ b + t
    if pa[2] <= near and pb[2] <= near:
        return
    if pa[2] <= near:
        pa = pa + (near - pa[2]) / (pb[2] - pa[2]) * (pb - pa)
    elif pb[2] <= near:
        pb = pb + (near - pb[2]) / (pa[2] - pb[2]) * (pa - pb)
    ua = np.array([pa[0] / pa[2] * f + cx, pa[1] / pa[2] * f + cy])
    ub = np.array([pb[0] / pb[2] * f + cx, pb[1] / pb[2] * f + cy])
    rh, rw = zbuf.shape
    n = int(np.clip(np.linalg.norm(ub - ua) / 4.0, 1, 800))
    ts = (np.arange(n) + 0.5) / n
    us, vs = ua[0] + (ub[0] - ua[0]) * ts, ua[1] + (ub[1] - ua[1]) * ts
    zs = 1.0 / ((1.0 - ts) / pa[2] + ts / pb[2])
    inside = (us >= 0) & (us < rw) & (vs >= 0) & (vs < rh)
    ui = np.clip(us, 0, rw - 1).astype(np.int64)
    vi = np.clip(vs, 0, rh - 1).astype(np.int64)
    hidden = inside & (zs > zbuf[vi, ui] * 1.012)
    cuts = [0, *(np.flatnonzero(hidden[1:] != hidden[:-1]) + 1).tolist(), n]
    for i0, i1 in zip(cuts[:-1], cuts[1:]):
        cv2.line(hid if hidden[i0] else vis, _fixed(ua + (ub - ua) * (i0 / n)), _fixed(ua + (ub - ua) * (i1 / n)), 255, width, cv2.LINE_AA, 4)


def _screen(p, cam):
    R, t, f, cx, cy, near = cam
    q = R @ np.asarray(p, np.float64) + t
    if q[2] <= near:
        return None
    return np.array([q[0] / q[2] * f + cx, q[1] / q[2] * f + cy])


def _draw_camera(im, zbuf, cam, shape, col, alpha, width, dot):
    o, cs, tip = shape
    vis, hid, fill = (np.zeros(zbuf.shape, np.uint8) for _ in range(3))
    for k in range(4):
        _segment(vis, hid, zbuf, o, cs[k], cam, width)
        _segment(vis, hid, zbuf, cs[k], cs[(k + 1) % 4], cam, width)
    quad = [_screen(c, cam) for c in cs]
    if all(q is not None for q in quad):
        cv2.fillConvexPoly(fill, np.array([_fixed(q) for q in quad], np.int32), 255, cv2.LINE_AA, 4)
    top = [_screen(p, cam) for p in (0.72 * cs[0] + 0.28 * cs[1], 0.28 * cs[0] + 0.72 * cs[1], tip)]
    if all(q is not None for q in top):
        cv2.fillConvexPoly(vis, np.array([_fixed(q) for q in top], np.int32), 255, cv2.LINE_AA, 4)
    _paint(im, fill, col, 0.12 * alpha)
    _paint(im, hid, col, 0.34 * alpha)
    _paint(im, vis, col, alpha)
    centre = _screen(o, cam)
    if centre is not None:
        _disc(im, centre[0], centre[1], dot + 0.75 * width, (255, 255, 255), alpha)
        _disc(im, centre[0], centre[1], dot, col, alpha)
    plane = _screen(cs.mean(axis=0), cam)
    return centre, plane


def _scene_rig(scene):
    pts = np.asarray(scene["pts"], np.float64)
    c_ego = np.asarray(scene["c_ego"], np.float64)
    w_pt = np.asarray(scene["wearer_pt"], np.float64)
    others = [np.asarray(p, np.float64) for c, p in scene.get("cand_pts", {}).items() if int(c) != int(scene["wearer"])]
    keys = np.stack([np.zeros(3), c_ego, w_pt] + others, 0)
    med = np.median(pts, axis=0) if len(pts) >= 20 else 0.5 * (c_ego + w_pt)
    focus = 0.34 * w_pt + 0.32 * c_ego + 0.14 * med
    up = np.array([0.0, -1.0, 0.0])
    back = unit(-focus)
    e1 = back - (back @ up) * up
    if np.linalg.norm(e1) < 1e-6:
        e1 = np.array([0.0, 0.0, -1.0])
    e1 = unit(e1)
    return dict(focus=focus, keys=keys, up=up, e1=e1, e2=np.cross(up, e1), el0=math.asin(float(np.clip(back @ up, -0.85, 0.85))))


def _fit_radius(rig, f_rel, aspect):
    q0 = rig["keys"] - rig["focus"][None, :]
    must, rest = 0.0, 0.0
    for u in np.linspace(0.0, 1.0, 9)[:-1]:
        q = q0 @ _orbit(rig, 1.0, float(u))[0].T
        need = np.maximum(np.abs(q[:, 0]) * f_rel / 0.36, np.abs(q[:, 1]) * f_rel * aspect / 0.33) - q[:, 2]
        must = max(must, float(need[:3].max()))
        rest = max(rest, float(need.max()))
    return max(must, min(rest, 1.25 * must))


def _vignette(rw, rh, cx, cy):
    x = np.abs(np.arange(rw, dtype=np.float32) - cx) / (0.5 * rw)
    y = np.abs(np.arange(rh, dtype=np.float32) - cy) / (0.43 * rh)
    v = (x[None, :] ** 4 + y[:, None] ** 4) ** 0.25
    return 1.0 - _fade(v, 0.8, 1.0).astype(np.float32)


def _fade(x, lo, hi):
    t = np.clip((x - lo) / (hi - lo), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _stretch(scene):
    pts = np.asarray(scene["pts"], np.float64)
    K = scene["K_exo"]
    x0, y0, x1, y1 = scene["boxes"][0]
    exo = np.flatnonzero((np.asarray(scene["view"]) == 0) & (pts[:, 2] > 1e-6))
    pitch = math.sqrt((x1 - x0) * (y1 - y0) / max(len(exo), 1))
    rep = np.ones(len(pts), np.int64)
    span = np.zeros(len(pts))
    if len(exo) > 100:
        z = pts[exo, 2]
        gw, gh = max(2, int((x1 - x0) / pitch)), max(2, int((y1 - y0) / pitch))
        gx = np.clip(((pts[exo, 0] / z * K[0, 0] + K[0, 2] - x0) / (x1 - x0) * gw).astype(np.int64), 0, gw - 1)
        gy = np.clip(((pts[exo, 1] / z * K[1, 1] + K[1, 2] - y0) / (y1 - y0) * gh).astype(np.int64), 0, gh - 1)
        cell = gy * gw + gx
        cnt = np.bincount(cell, minlength=gw * gh)
        D = np.where(cnt > 0, np.bincount(cell, weights=z, minlength=gw * gh) / np.maximum(cnt, 1), np.nan).reshape(gh, gw)
        G = np.zeros((gh, gw))
        dv, du = np.nan_to_num(np.abs(np.diff(D, axis=0))), np.nan_to_num(np.abs(np.diff(D, axis=1)))
        G[:-1] = np.maximum(G[:-1], dv)
        G[1:] = np.maximum(G[1:], dv)
        G[:, :-1] = np.maximum(G[:, :-1], du)
        G[:, 1:] = np.maximum(G[:, 1:], du)
        g = G.ravel()[cell]
        g[g > 0.06 * z] = 0.0
        rep[exo] = np.clip(np.ceil(g / (1.1 * pitch / K[0, 0] * z)), 1, 6)
        span[exo] = g / z
    idx = np.repeat(np.arange(len(pts)), rep)
    t = (np.arange(len(idx)) - np.repeat(np.cumsum(rep) - rep, rep) + 0.5) / rep[idx] - 0.5
    return pts[idx] * (1.0 + t * span[idx])[:, None], idx, pitch / K[0, 0]


def _crop(pts, is_exo, scene, rig):
    K = scene["K_exo"]
    x0, y0, x1, y1 = scene["boxes"][0]
    z = pts[:, 2]
    zs = np.maximum(z, 1e-9)
    xn = np.abs(pts[:, 0] / zs * K[0, 0] + K[0, 2] - 0.5 * (x0 + x1)) / (0.5 * (x1 - x0))
    yn = np.abs(pts[:, 1] / zs * K[1, 1] + K[1, 2] - 0.5 * (y0 + y1)) / (0.5 * (y1 - y0))
    reach = float(max(rig["keys"][:, 2].max(), np.linalg.norm(rig["focus"])))
    far = float(np.clip(np.percentile(z[is_exo], 90), 1.5 * reach, 2.6 * reach)) if is_exo.any() else 2.0 * reach
    a = 1.0 - _fade(np.maximum(xn, yn), 0.95, 1.12)
    a *= 1.0 - _fade(z, 0.8 * far, far)
    return a * _fade(z, 0.10 * reach, 0.22 * reach)


def _prepare(scene, rig):
    pts, idx, pitch = _stretch(scene)
    rgb, cand, is_exo = np.asarray(scene["rgb"])[idx], np.asarray(scene["cand"])[idx], np.asarray(scene["view"])[idx] == 0
    rank = np.zeros(len(pts))
    for m, d in ((is_exo, np.linalg.norm(pts, axis=1)), (~is_exo, np.linalg.norm(pts - scene["c_ego"][None, :], axis=1))):
        if m.any():
            rank[m] = np.argsort(np.argsort(d[m])) / max(int(m.sum()) - 1, 1)
    return dict(pts=pts, rgb=rgb.astype(np.float32), tint=colorize_points(rgb, cand, scene["wearer"], 1.0).astype(np.float32), is_exo=is_exo, rank=rank,
                worn=cand == int(scene["wearer"]), alpha=_crop(pts, is_exo, scene, rig), rnd=np.random.default_rng(0).random(len(pts)),
                size=0.78 * pitch * np.maximum(pts[:, 2], 0.0))


def _close(layers, cover, zbuf):
    cov = cv2.blur(cover.astype(np.float32), (7, 7))
    hole = ~cover & (cov > 0.42)
    for layer in layers:
        layer[hole] = cv2.blur(layer, (7, 7))[hole] / cov[hole, None]
    zbuf[hole] = cv2.erode(zbuf, np.ones((7, 7), np.uint8))[hole]


def _project(S, cam, V):
    pc = S["pts"] @ cam[0].T + cam[1]
    z = np.maximum(pc[:, 2], 1e-9)
    size = np.clip(S["size"] * V["f"] / z, 0.6, 6.5 * V["ss"])
    alpha = S["alpha"] * np.clip((z / V["rad"] - 0.22) / 0.18, 0.0, 1.0) * (pc[:, 2] > cam[5])
    return (pc[:, 0] / z * V["f"] + V["cx"], pc[:, 1] / z * V["f"] + V["cy"], z, size), alpha


def _cloud(P, alpha, cols, rw, rh):
    u, v, z, size = P
    outs = [np.zeros((rh, rw, 4), np.float32) for _ in cols]
    zbuf = np.full((rh, rw), np.inf, np.float32)
    for part in (alpha >= 0.98, (alpha > 0.02) & (alpha < 0.98)):
        k = np.flatnonzero(part)
        idx, zb = _splat(u[k], v[k], z[k], size[k], rw, rh)
        m = idx >= 0
        hit = k[idx[m]]
        tops = []
        for c in cols:
            top = np.zeros((rh, rw, 4), np.float32)
            top[m, 3] = alpha[hit]
            top[m, :3] = c[hit] / 255.0 * alpha[hit][:, None]
            tops.append(top)
        _close(tops, m, zb)
        front = zb < zbuf
        for im, top in zip(outs, tops):
            im[front] = top[front] + im[front] * (1.0 - top[front][:, 3:4])
        zbuf = np.minimum(zbuf, np.where(tops[0][..., 3] > 0.5, zb, np.inf))
    return outs, zbuf


def _glyphs(scene, cam, V):
    out = []
    for name, col, origin, Rf, K, box in (("Exo", COL_EXO, np.zeros(3), np.eye(3), scene["K_exo"], scene["boxes"][0]),
                                          ("Ego", COL_EGO, np.asarray(scene["c_ego"], np.float64), scene["R_ego"], scene["K_ego"], scene["boxes"][1])):
        z = float((cam[0] @ origin + cam[1])[2])
        if z > cam[5]:
            depth = 0.095 * V["rw"] / V["f"] * z / max((box[2] - box[0]) / K[0, 0], (box[3] - box[1]) / K[1, 1])
            out.append((name, col, z, _frustum_points(origin, Rf, K, box, depth)))
    return out


def _label(centre, plane, dist):
    away = centre - plane if plane is not None else np.array([0.0, -1.0])
    return centre + away / max(float(np.linalg.norm(away)), 1e-6) * dist


def _view(scene, L, ss):
    rw, rh = int(round(L["vw"] * ss)), int(round(L["vh"] * ss))
    rig = _scene_rig(scene)
    rad = _fit_radius(rig, 1.5, rw / rh)
    S = _prepare(scene, rig)
    R, t = _orbit(rig, rad, 0.0)
    kc = rig["keys"][:3] @ R.T + t
    k0, k1 = (g(kc[:, :2] / kc[:, 2:3], axis=0) for g in (np.min, np.max))
    pc = S["pts"] @ R.T + t
    ok = (S["alpha"] > 0.35) & (pc[:, 2] > 0.25 * rad)
    xy = pc[:, :2] / np.maximum(pc[:, 2:3], 1e-9)
    if (ok & S["worn"]).sum() > 50:
        k0, k1 = np.minimum(k0, np.percentile(xy[ok & S["worn"]], 4.0, axis=0)), np.maximum(k1, np.percentile(xy[ok & S["worn"]], 96.0, axis=0))
    c0, c1 = (np.percentile(xy[ok], q, axis=0) for q in (4.0, 96.0)) if ok.sum() > 50 else (k0, k1)
    c0, c1 = np.minimum(c0, k0), np.maximum(c1, k1)
    box = np.array([rw, rh], np.float64)
    fk = float(np.min(np.array([0.64, 0.58]) * box / np.maximum(k1 - k0, 1e-6)))
    f = float(np.clip(np.min(np.array([0.80, 0.69]) * box / np.maximum(c1 - c0, 1e-6)), 0.6 * fk, fk))
    c = np.array([0.5, 0.45]) * box - f * 0.5 * (c0 + c1)
    c += np.maximum(np.array([0.14, 0.13]) * box - (f * k0 + c), 0.0) - np.maximum(f * k1 + c - np.array([0.86, 0.77]) * box, 0.0)
    return dict(rw=rw, rh=rh, ss=ss, s=L["s"], size=(L["vw"], L["vh"]), f=f, cx=float(c[0]), cy=float(c[1]), rig=rig, rad=rad, S=S,
                mask=_vignette(rw, rh, 0.5 * rw, 0.46 * rh), lw=max(1.0, 1.8 * L["s"] * ss), dot=3.6 * L["s"] * ss)


def _render_view(scene, V, T, u):
    S, rw, rh, ss = V["S"], V["rw"], V["rh"], V["ss"]
    R, t = _orbit(V["rig"], V["rad"], u)
    cam = (R, t, V["f"], V["cx"], V["cy"], 0.03 * V["rad"])
    P, alpha = _project(S, cam, V)
    rev = np.where(S["is_exo"], T["exo_pts"], T["ctx_pts"])
    alpha = alpha * (np.clip((rev * 1.25 - S["rank"]) / 0.25, 0.0, 1.0) > S["rnd"])
    (im,), zbuf = _cloud(P, alpha, (S["rgb"] + T["tint"] * (S["tint"] - S["rgb"]),), rw, rh)
    im *= (V["mask"] * T["fade"])[..., None]
    lw = int(round(V["lw"]))
    tip = np.asarray(scene["c_ego"], np.float64) * T["ray"]
    if np.linalg.norm(tip) > 1e-6:
        vis, hid = np.zeros((rh, rw), np.uint8), np.zeros((rh, rw), np.uint8)
        _segment(vis, hid, zbuf, np.zeros(3), tip, cam, max(1, int(round(1.33 * V["lw"]))))
        _paint(im, hid, COL_EGO, 0.42 * T["fade"])
        _paint(im, vis, COL_EGO, T["fade"])
        head = _screen(tip, cam)
        if head is not None and T["ray"] < 1.0:
            _disc(im, head[0], head[1], V["dot"] + lw, (255, 255, 255), T["fade"])
            _disc(im, head[0], head[1], V["dot"], COL_EGO, T["fade"])
    labels = []
    for name, col, _, shape in _glyphs(scene, cam, V):
        a = T[name] * T["fade"]
        if a > 0.01:
            centre, plane = _draw_camera(im, zbuf, cam, shape, col, a, lw, V["dot"])
            if centre is not None:
                labels.append((name, col, _label(centre, plane, 19.0 * V["s"] * ss) / ss, a))
    return cv2.resize(im, V["size"], interpolation=cv2.INTER_AREA), labels


def _layout(width, height):
    s = height / 800.0
    m = max(4, int(round(8 * s)))
    gap = max(6, int(round(18 * s)))
    row = max(14, int(round(37 * s)))
    lw = int(round(min(0.33 * width, (height - 2 * m - 2 * gap - 4 * row) / 2 * 16 / 9)))
    ch = (height - 2 * m - 2 * gap - 4 * row) // 2
    vx = m + lw + max(8, int(round(24 * s)))
    return dict(w=width, h=height, s=s, m=m, gap=gap, row=row, lw=lw, ch=ch, vx=vx, vy=0, vw=width - vx, vh=height)


def _panel(cards, L, scene, scores, F):
    s, m = L["s"], L["m"]
    items = []

    def chip(x, y, txt, key, col, chan=None):
        w, h = _chip_size(txt, F[key][0])
        items.extend([("box", chan, 1.0, x, y, w, h, col, False), ("txt", chan, 1.0, x + w / 2, y + h / 2, txt, key, (255, 255, 255), "mm")])
        return h

    inset = int(round(12 * s))
    for name, col, key in (("Exo", COL_EXO, "exo"), ("Ego", COL_EGO, "ego")):
        c = cards[key]
        ch, cw = c["rgba"].shape[:2]
        items.append(("img", None, 1.0, c["x"], c["y"], c["rgba"]))
        if c["ann"] is not None:
            items.append(("img", "tint", 1.0, c["x"], c["y"], c["ann"]))
        chip(c["x"] + inset, c["y"] + inset, name, "chip", col)
        for cid, tx, ty, is_w in c["tags"]:
            tw, th = _chip_size(f"#{cid}", F["tag"][0])
            x = int(np.clip(c["x"] + tx - tw / 2, c["x"] + 2, c["x"] + cw - tw - 2))
            y = int(np.clip(c["y"] + ty - th - 4 * s, c["y"] + 2, c["y"] + ch - th - 2))
            chip(x, y, f"#{cid}", "tag", COL_WEARER if is_w else COL_OTHER, "tint")
        if c["mark"] is not None:
            x, y = c["x"] + c["mark"][0], c["y"] + c["mark"][1]
            items.extend([("dot", "mark", 0.9, x, y, 10.0 * s, (255, 255, 255), 5.0 * s), ("dot", "mark", 1.0, x, y, 10.0 * s, c["mark_col"], 2.4 * s),
                          ("dot", "mark", 0.9, x, y, 5.6 * s, (255, 255, 255), 0.0), ("dot", "mark", 1.0, x, y, 3.6 * s, c["mark_col"], 0.0)])
    ranked = sorted(zip(scene["cands"], scores["angle"], scores["score"]), key=lambda r: r[2])[:4]
    top = max([float(r[2]) for r in ranked if np.isfinite(r[2])] + [1e-6])
    x0, y0 = m, L["h"] - m - L["row"] * 4
    bx0 = x0 + max([_chip_size(f"#{int(r[0])}", F["chip"][0])[0] for r in ranked] + [0]) + int(round(14 * s))
    bx1 = x0 + L["lw"] - int(math.ceil(F["num"][0].getlength("00.00°"))) - int(round(14 * s))
    bh = max(3, int(round(8 * s)))
    for i, (cid, ang, sc) in enumerate(ranked if bx1 - bx0 >= 8 else ()):
        yc = y0 + i * L["row"] + L["row"] // 2
        is_w = int(cid) == int(scene["wearer"])
        col = COL_WEARER if is_w else COL_OTHER
        chip(x0, yc - _chip_size("#", F["chip"][0])[1] // 2, f"#{int(cid)}", "chip", col, "bars")
        frac = math.sqrt(float(np.clip(sc / top, 0.0, 1.0))) if np.isfinite(sc) else 1.0
        items.extend([("box", "bars", 0.22, bx0, yc - bh // 2, bx1 - bx0, bh, COL_TEXT, False),
                      ("box", "bars", 1.0 if is_w else 0.8, bx0, yc - bh // 2, max(bh, (bx1 - bx0) * frac), bh, col, True),
                      ("txt", "bars", 1.0, x0 + L["lw"], yc, f"{ang:.2f}°" if ang < 9.995 else f"{ang:.1f}°", "num", col if is_w else COL_TEXT, "rm")])
    r_n = 12.5 * s
    widths = [2 * r_n + 9 * s + F["step"][0].getlength(t) for t in STEPS]
    sep = 34 * s
    x = L["vx"] + (L["vw"] - sum(widths) - sep * (len(STEPS) - 1)) / 2
    yc = L["h"] - m - 16 * s
    for i, txt in enumerate(STEPS):
        items.extend([("dot", f"step{i}", 1.0, x + r_n, yc, r_n, COL_TEXT, 0.0), ("txt", f"step{i}", 1.0, x + r_n, yc, str(i + 1), "tag", (255, 255, 255), "mm"),
                      ("txt", f"step{i}", 1.0, x + 2 * r_n + 9 * s, yc, txt, "step", COL_TEXT, "lm")])
        x += widths[i] + sep
    return items


def _draw(im, items, T, F):
    for kind, chan, alpha, *g in items:
        a = alpha * (T[chan] * (T["fade"] if chan in CUES else 1.0) if chan else 1.0)
        if a <= 0:
            continue
        if kind == "img":
            _over(im, g[2][..., 3], g[2][..., :3], g[0], g[1], a)
        elif kind == "box":
            x, y, w, h, col, grow = g
            w, h = int(round(max(h, w * T[chan]) if grow else w)), int(round(h))
            _over(im, _rrect(w, h, h // 2), col, int(round(x)), int(round(y)), a)
        elif kind == "txt":
            x, y, txt, key, col, anchor = g
            _text(im, x, y, txt, F[key][0], col, a, anchor)
        else:
            x, y, r, col, width = g
            _disc(im, x, y, r, col, a, max(1, int(round(width))) if width else 0)


def _place(labels, L, font):
    placed = []
    for txt, col, pos, a in labels:
        w, h = _chip_size(txt, font)
        x = int(np.clip(L["vx"] + pos[0] - w / 2, L["vx"] + 2, L["w"] - w - 2))
        y = int(np.clip(L["vy"] + pos[1] - h / 2, 2, L["h"] - h - 2))
        for px, py, pw, ph, *_ in placed:
            if x < px + pw + 3 and px < x + w + 3 and y < py + ph + 3 and py < y + h + 3:
                y = py - h - 3 if py - h - 3 > 2 else py + ph + 3
        placed.append((x, y, w, h, txt, col, a))
    return placed


def _to_rgba(im):
    a = np.clip(im[..., 3:4], 0.0, 1.0)
    rgb = np.where(a > 1e-4, im[..., :3] / np.maximum(a, 1e-4), 0.0)
    return (np.concatenate([np.clip(rgb, 0.0, 1.0), a], 2) * 255.0 + 0.5).astype(np.uint8)


def _to_rgb(im, background):
    bg = np.asarray(background, np.float32) / 255.0
    return (np.clip(im[..., :3] + (1.0 - im[..., 3:4]) * bg, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)


def _timeline(u):
    live = u >= FADE[1]
    T = {k: _ramp(u, a, b) if live else 1.0 for k, (a, b) in CUES.items()}
    T["fade"] = 1.0 if live else 1.0 - _ramp(u, *FADE)
    step = (int(np.searchsorted(STEP_AT, u, side="right")) - 1) % 3
    T.update({f"step{i}": 1.0 if i == step else 0.5 for i in range(3)})
    return T


def _cue(a, b):
    return (0.0, 1.0), (FADE[0], 1.0), (FADE[1], 0.0), (a, 0.0), (b, 1.0), (1.0, 1.0)


def _hex(col):
    return "#%02x%02x%02x" % tuple(col)


def _uri(rgba, quality=84):
    buf = io.BytesIO()
    Image.fromarray(rgba).save(buf, "WEBP", quality=quality)
    return "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()


def _emit(items, F):
    out = []
    for chan, run in itertools.groupby(items, key=lambda it: it[1]):
        out.append(f'<g class="c-{chan}">' if chan else "<g>")
        for kind, _, alpha, *g in run:
            if kind == "img":
                x, y, rgba = g
                out.append(f'<image x="{x}" y="{y}" width="{rgba.shape[1]}" height="{rgba.shape[0]}" href="{_uri(rgba, 88)}"/>')
            elif kind == "box":
                x, y, w, h, col, grow = g
                rect = f'width="{w:.1f}" height="{h:.1f}" rx="{h / 2:.1f}" fill="{_hex(col)}"' + (f' fill-opacity="{alpha:g}"' if alpha < 1 else "")
                out.append(f'<g transform="translate({x:.1f} {y:.1f})"><rect class="g-{chan}" {rect}/></g>' if grow else f'<rect x="{x:.1f}" y="{y:.1f}" {rect}/>')
            elif kind == "txt":
                x, y, txt, key, col, anchor = g
                font, weight = F[key]
                out.append(f'<text x="{x:.1f}" y="{y + 0.36 * font.size:.1f}" font-size="{font.size:g}" font-weight="{weight}" fill="{_hex(col)}" '
                           f'text-anchor="{dict(l="start", m="middle", r="end")[anchor[0]]}">{txt}</text>')
            else:
                x, y, r, col, width = g
                paint = f'fill="none" stroke="{_hex(col)}" stroke-width="{width:.1f}"' if width else f'fill="{_hex(col)}"'
                paint += f' {"stroke" if width else "fill"}-opacity="{alpha:g}"' if alpha < 1 else ""
                out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" {paint}/>')
        out.append("</g>")
    return "".join(out)


def _svg(scene, V, L, items, F, dur, layers=10):
    S, rw, rh, ss = V["S"], V["rw"], V["rh"], V["ss"]
    R, t = _orbit(V["rig"], V["rad"], 0.0)
    cam = (R, t, V["f"], V["cx"], V["cy"], 0.03 * V["rad"])
    P, alpha = _project(S, cam, V)
    d = 1.0 / P[2]
    seen = alpha > 0.02
    lo, hi = np.percentile(d[seen], (1.0, 99.0)) if seen.any() else (0.0, 1.0)
    step = max((hi - lo) / layers, 1e-9)
    off = np.array([L["vx"], L["vy"]], np.float64)
    glyphs = _glyphs(scene, cam, V)
    d_f = 1.0 / V["rad"]
    amp = 0.0135 * L["vw"] / max([abs(d_f - lo), abs(d_f - hi)] + [abs(d_f - 1.0 / g[2]) for g in glyphs])
    css, body = [], []
    swing = f"{dur / 2:g}s cubic-bezier(.37,0,.63,1) {{:g}}s infinite alternate"
    opacity = lambda v: f"opacity:{v:g}"

    def key(name, knots, decl, timing=f"{dur:g}s cubic-bezier(.45,0,.55,1) infinite"):
        css.append(f"@keyframes {name}{{" + "".join(f"{100 * u:.4g}%{{{decl(v)}}}" for u, v in knots) + f"}}.{name}{{animation:{name} {timing}}}")

    def sway(name, dk):
        sx = amp * (d_f - dk)
        key(f"x{name}", ((0, -sx), (1, sx)), lambda v: f"transform:translate({v:.2f}px)", swing.format(-dur / 4))
        key(f"y{name}", ((0, 0.3 * sx), (1, -0.3 * sx)), lambda v: f"transform:translate(0,{v:.2f}px)", swing.format(0))
        return f'<g class="x{name}"><g class="y{name}">'

    def image(rgba):
        ys, xs = np.nonzero(rgba[..., 3])
        if not len(xs):
            return ""
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        return f'<image x="{L["vx"] + x0}" y="{L["vy"] + y0}" width="{x1 - x0}" height="{y1 - y0}" href="{_uri(rgba[y0:y1, x0:x1])}"/>'

    for chan in ("Exo", "Ego", "mark", "tint", "bars"):
        key(f"c-{chan}", _cue(*CUES[chan]), opacity)
    key("g-bars", ((0, 1), (FADE[1], 1), (FADE[1] + 0.001, 0), (CUES["bars"][0], 0), (CUES["bars"][1], 1), (1, 1)), lambda v: f"transform:scaleX({v:g})")
    for i in range(3):
        a0, b0 = STEP_AT[i], STEP_AT[(i + 1) % 3]
        key(f"c-step{i}", ((0, 0.5), (a0 - 0.02, 0.5), (a0 + 0.02, 1), (b0 - 0.02, 1), (b0 + 0.02, 0.5), (1, 0.5)) if a0 < b0 else
            ((0, 1), (b0 - 0.02, 1), (b0 + 0.02, 0.5), (a0 - 0.02, 0.5), (a0 + 0.02, 1), (1, 1)), opacity)
    first, last = CUES["exo_pts"][0], CUES["ctx_pts"][1] - 0.08
    for k in range(layers):
        a = alpha * (d < lo + (k + 1) * step) if k < layers - 1 else alpha
        if k:
            a = a * np.clip((d - lo - k * step) / (0.35 * step) + 1.0, 0.0, 1.0)
        if not (a > 0.02).any():
            continue
        base, tint = (_to_rgba(cv2.resize(im * V["mask"][..., None], V["size"], interpolation=cv2.INTER_AREA)) for im in _cloud(P, a, (S["rgb"], S["tint"]), rw, rh)[0])
        tint[(tint == base).all(axis=2)] = 0
        start = first + (last - first) * (layers - 1 - k) / max(layers - 1, 1)
        key(f"l{k}", _cue(start, start + 0.08), opacity)
        body.append(f'<g class="l{k}">' + sway(k, lo + (k + 0.5) * step) + image(base) + f'<g class="c-tint">{image(tint)}</g></g></g></g>')
    lw, dot = V["lw"] / ss, V["dot"] / ss
    if len(glyphs) == 2:
        A, B = (_screen(g[3][0], cam) / ss + off for g in glyphs)
        sa, sb = (amp * (d_f - 1.0 / g[2]) for g in glyphs)
        n = (B - A) / max(float((B - A) @ (B - A)), 1e-9)
        e = sa - (sb - sa) * float(A @ n)
        key("xr", ((0, -1.0), (1, 1.0)), lambda v: f"transform:matrix({1 + v * (sb - sa) * n[0]:.5f},0,{v * (sb - sa) * n[1]:.5f},1,{v * e:.2f},0)", swing.format(-dur / 4))
        key("yr", ((0, 0.3), (1, -0.3)), lambda v: f"transform:matrix(1,{v * (sb - sa) * n[0]:.5f},0,{1 + v * (sb - sa) * n[1]:.5f},0,{v * e:.2f})", swing.format(0))
        length = float(np.linalg.norm(B - A)) + 40.0
        a0, b0 = CUES["ray"]
        key("c-ray", ((0, 1), (FADE[0], 1), (FADE[1], 0), (a0 - 0.004, 0), (a0, 1), (1, 1)), opacity)
        key("d-ray", ((0, 0), (FADE[1], 0), (FADE[1] + 0.001, 1), (a0, 1), (b0, 0), (1, 0)), lambda v: f"stroke-dashoffset:{v * length:.1f}px")
        key("h-ray", ((0, (0, 0)), (a0 - 0.004, (0, 0)), (a0, (0, 1)), (b0, (1, 1)), (b0 + 0.02, (1, 0)), (1, (1, 0))),
            lambda v: f"transform:translate({v[0] * (B[0] - A[0]):.1f}px,{v[0] * (B[1] - A[1]):.1f}px);opacity:{v[1]:g}")
        body.append(f'<g class="c-ray"><g class="xr"><g class="yr"><path class="d-ray" d="M{A[0]:.1f} {A[1]:.1f}L{B[0]:.1f} {B[1]:.1f}" fill="none" '
                    f'stroke="{_hex(COL_EGO)}" stroke-width="{1.33 * lw:.2f}" stroke-dasharray="{length:.1f}"/><g class="h-ray" opacity="0">'
                    f'<circle cx="{A[0]:.1f}" cy="{A[1]:.1f}" r="{dot + lw:.1f}" fill="#fff"/><circle cx="{A[0]:.1f}" cy="{A[1]:.1f}" r="{dot:.1f}" fill="{_hex(COL_EGO)}"/></g></g></g></g>')
    marks = []
    for name, col, z, (o, cs, tip) in glyphs:
        p = [_screen(q, cam) for q in (o, *cs, 0.72 * cs[0] + 0.28 * cs[1], 0.28 * cs[0] + 0.72 * cs[1], tip)]
        if all(q is not None for q in p):
            marks.append((name, col, z, [q / ss for q in p]))
    chips = _place([(name, col, _label(p[0], np.mean(p[1:5], axis=0), 19.0 * L["s"]), 1.0) for name, col, z, p in marks], L, F["chip"][0])
    for (name, col, z, p), (x, y, w, h, *_) in zip(marks, chips):
        c = _hex(col)
        xy = [f"{q[0] + off[0]:.1f} {q[1] + off[1]:.1f}" for q in p]
        cx, cy = p[0] + off
        body.append(f'<g class="c-{name}">' + sway(name, 1.0 / z)
                    + f'<path d="M{"L".join(xy[1:5])}Z" fill="{c}" fill-opacity=".12" stroke="{c}" stroke-width="{lw:.2f}" stroke-linejoin="round"/>'
                    + f'<path d="{"".join(f"M{xy[0]}L{q}" for q in xy[1:5])}" fill="none" stroke="{c}" stroke-width="{lw:.2f}" stroke-linecap="round"/>'
                    + f'<path d="M{"L".join(xy[5:8])}Z" fill="{c}"/>'
                    + f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{dot + 0.75 * lw:.1f}" fill="#fff"/><circle cx="{cx:.1f}" cy="{cy:.1f}" r="{dot:.1f}" fill="{c}"/>'
                    + _emit([("box", None, 1.0, x, y, w, h, col, False), ("txt", None, 1.0, x + w / 2, y + h / 2, name, "chip", (255, 255, 255), "mm")], F)
                    + "</g></g></g>")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {L["w"]} {L["h"]}" width="{L["w"]}" height="{L["h"]}">'
            f"<style>svg{{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif}}" + "".join(css)
            + "@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>" + "".join(body) + _emit(items, F) + "</svg>")


def render_animation(scene, exo, ego, q, regs, scores, uv_exo, uv_ego, out_path, width=1200, height=600, frames=96, fps=12, ss=2.0, still_path=None, background=None):
    L = _layout(width, height)
    s = L["s"]
    F = dict(chip=(_font(max(8, int(round(21 * s))), True), 600), num=(_font(max(8, int(round(24 * s)))), 500),
             step=(_font(max(8, int(round(23 * s)))), 500), tag=(_font(max(7, int(round(17 * s))), True), 600))
    cards = {}
    for key, im, uv, col, y in (("exo", exo, uv_exo, COL_EGO, L["m"]), ("ego", ego, uv_ego, COL_EXO, L["m"] + L["ch"] + L["gap"])):
        rgb, mask, sc = _card(im, L["lw"], L["ch"], max(2, int(round(14 * s))))
        ann, tags = _annotate(rgb, im.shape[:2], regs, q["cands"], scene["wearer"], max(1, int(round(2 * s)))) if key == "exo" else (None, [])
        edge = 0.38 / 255.0 * cv2.subtract(mask, cv2.erode(mask, np.ones((3, 3), np.uint8)))[..., None]
        framed = [None if a is None else np.dstack([(a * (1.0 - edge) + edge * np.array(COL_TEXT, np.float32) + 0.5).astype(np.uint8), mask]) for a in (rgb, ann)]
        mx, my = float(uv[0]) * sc, float(uv[1]) * sc
        inside = 0 <= mx < rgb.shape[1] and 0 <= my < rgb.shape[0] and mask[int(my), int(mx)] > 0
        cards[key] = dict(rgba=framed[0], ann=framed[1], tags=tags, x=L["m"] + (L["lw"] - rgb.shape[1]) // 2, y=y, mark=(mx, my) if inside else None, mark_col=col)
    items = _panel(cards, L, scene, scores, F)
    V = _view(scene, L, ss)
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    suffix = out.suffix.lower()
    out_frames = []
    for k in range(frames if suffix != ".svg" else int(bool(still_path))):
        T = _timeline(k / max(frames, 1))
        view, labels = _render_view(scene, V, T, k / max(frames, 1))
        im = np.zeros((height, width, 4), np.float32)
        im[L["vy"]:L["vy"] + L["vh"], L["vx"]:L["vx"] + L["vw"]] = view
        _draw(im, items, T, F)
        for x, y, w, h, txt, col, a in _place(labels, L, F["chip"][0]):
            _chip(im, x, y, txt, F["chip"][0], col, a)
        out_frames.append(im)
    if still_path:
        Path(still_path).parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(_to_rgba(out_frames[0]) if background is None else _to_rgb(out_frames[0], background)).save(str(still_path))
    ms = int(round(1000 / fps))
    if suffix == ".svg":
        out.write_text(_svg(scene, V, L, items, F, max(frames / fps, 12.0)), encoding="utf-8")
    elif suffix in (".webp", ".png") and background is None:
        ims = [Image.fromarray(_to_rgba(fr)) for fr in out_frames]
        opts = dict(quality=82, method=4, minimize_size=True) if suffix == ".webp" else {}
        ims[0].save(str(out), save_all=True, append_images=ims[1:], duration=ms, loop=0, **opts)
    else:
        rgb_frames = [_to_rgb(fr, background or (255, 255, 255)) for fr in out_frames]
        if suffix in (".webp", ".png"):
            ims = [Image.fromarray(fr) for fr in rgb_frames]
            ims[0].save(str(out), save_all=True, append_images=ims[1:], duration=ms, loop=0)
        elif suffix == ".gif":
            ims = [Image.fromarray(fr).quantize(colors=160, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE) for fr in rgb_frames]
            ims[0].save(str(out), save_all=True, append_images=ims[1:], duration=ms, loop=0, optimize=True)
        else:
            try:
                import imageio.v2 as imageio

                imageio.mimsave(str(out), rgb_frames, fps=fps, macro_block_size=8)
            except Exception:
                wr = cv2.VideoWriter(str(out), cv2.VideoWriter_fourcc(*"mp4v"), float(fps), (width, height))
                for fr in rgb_frames:
                    wr.write(cv2.cvtColor(fr, cv2.COLOR_RGB2BGR))
                wr.release()
    return str(out)
