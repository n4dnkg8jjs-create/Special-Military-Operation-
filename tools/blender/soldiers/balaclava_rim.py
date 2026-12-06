"""Balaclava v2, mesh half (the shader half is src/game/balaclava.js: knit fragments inside a superellipse round the eyes are
discarded = a smooth slot cut per pixel). The merged combo meshes had two interlocking zigzags at the eyes: the knit opening ends in
spikes pointing in, and the face skin was trimmed under the knit with spikes pointing out (beyond them the head is empty). Neither
could be trimmed smooth on its own (owner: 'sharp triangles on some edges'). The slot curve lies just outside every knit rim vertex,
so outside it the knit is whole; here every face-skin rim vertex inside OUT x the curve is moved radially out to OUT (under the
knit, laid 4 mm behind the knit surface by a ray cast), so inside the curve the skin is whole too.
SLOTS must match balaclava.js. Idempotent (moved vertices already sit at OUT).  python3 balaclava_rim.py [--dry]"""
import os, sys, json, struct
import numpy as np
from scipy.spatial import cKDTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from skinpose import SkinGLB
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../assets/soldiers')
DRY = '--dry' in sys.argv
PW, A, B, OUT, BEHIND = 2.6, 0.06, 0.025, 1.14, 0.004
SLOTS = {'soldier_ua': {'assault_combo_1': 1.6307, 'assault_combo_3': 1.6367},
         'soldier_ru': {'assault_combo_0': 1.6367, 'assault_combo_2': 1.6012, 'assault_combo_3': 1.6367}}


def acc_write(J, raw, off, ai, arr):
    a = J['accessors'][ai]; bv = J['bufferViews'][a['bufferView']]
    base = off + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8, 5120: np.int8, 5122: np.int16}[a['componentType']]
    sz = n * np.dtype(dt).itemsize; stride = bv.get('byteStride') or sz
    arr = np.ascontiguousarray(arr, dt).reshape(a['count'], n)
    for i in range(a['count']):
        raw[base + i * stride: base + i * stride + sz] = arr[i].tobytes()
    if 'min' in a: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()


def rim(I, mask, inv):
    T = np.unique(np.sort(inv[I[mask]], 1), axis=0)
    e = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), 1); eu, cn = np.unique(e, axis=0, return_counts=True)
    rk = np.zeros(inv.max() + 1, bool); rk[eu[cn == 1].ravel()] = True
    return rk[inv]


def zhit(Q, P, T):
    """z of the front-most hit of rays along -z from (x, y) of Q on the triangles T (nan where none)"""
    A_, B_, C_ = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]; out = np.full(len(Q), np.nan)
    for i, (x, y) in enumerate(Q[:, :2]):
        v0, v1, v2 = A_[:, :2] - [x, y], B_[:, :2] - [x, y], C_[:, :2] - [x, y]
        d0 = v0[:, 0] * v1[:, 1] - v0[:, 1] * v1[:, 0]; d1 = v1[:, 0] * v2[:, 1] - v1[:, 1] * v2[:, 0]; d2 = v2[:, 0] * v0[:, 1] - v2[:, 1] * v0[:, 0]
        m = ((d0 >= 0) & (d1 >= 0) & (d2 >= 0)) | ((d0 <= 0) & (d1 <= 0) & (d2 <= 0))
        m &= np.abs(d0 + d1 + d2) > 1e-14
        if not m.any(): continue
        w = np.stack([d1[m], d2[m], d0[m]], 1); w /= w.sum(1, keepdims=True)
        z = w[:, 0] * A_[m, 2] + w[:, 1] * B_[m, 2] + w[:, 2] * C_[m, 2]
        out[i] = z.max()
    return out


def patch(key):
    path = os.path.join(ROOT, key + '.glb'); S = SkinGLB(path); J = S.J
    raw = bytearray(open(path, 'rb').read()); jl = struct.unpack('<I', raw[12:16])[0]; off = 20 + jl + 8
    balT = cKDTree(np.concatenate([S.prim(m['primitives'][0])[0] for nm, m in S.meshes.items() if nm.startswith('balaclava')]))
    skinT = cKDTree(np.concatenate([S.prim(p)[0] for nm, m in S.meshes.items() if nm.startswith('body_')
                                    for p in m['primitives'] if S.mats[p['material']].startswith('skin')]))
    for nm, m in S.meshes.items():
        cy = SLOTS[key].get(nm)                                   # (LOD0 only: LOD1's coarse opening has no spikes to fix)
        if cy is None: continue
        p = m['primitives'][0]; P, N, Jn, W, I = S.prim(p)
        bm = balT.query(P)[0] < 1e-5; sm = (skinT.query(P)[0] < 1e-5) & ~bm
        _, inv = np.unique(np.round(P, 5), axis=0, return_inverse=True); inv = inv.ravel()
        sc = ((np.abs(P[:, 0]) / A) ** PW + (np.abs(P[:, 1] - cy) / B) ** PW) ** (1 / PW)
        face = (P[:, 2] > 0.07) & (P[:, 1] > 1.5)
        kr = rim(I, bm[I].all(1), inv) & bm & face
        sr = rim(I, sm[I].all(1), inv) & sm & face & (sc < OUT - 1e-3)
        print(key, nm, 'knit rim outside the slot:', int((kr & (sc > 1)).sum()), '| skin rim moved out:', int(sr.sum()))
        if not sr.any(): continue
        ix = np.where(sr)[0]; Q = P[ix].copy(); k = OUT / np.maximum(sc[ix], 1e-6)
        Q[:, 0] *= k; Q[:, 1] = cy + (Q[:, 1] - cy) * k
        kt = bm[I].all(1) & (np.linalg.norm(np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]), axis=1) > 1e-12)
        kc = P[I].mean(1); kt &= (kc[:, 2] > 0.05)
        z = zhit(Q, P, I[kt]); ok = ~np.isnan(z)
        Q[ok, 2] = z[ok] - BEHIND; Q[~ok, 2] = P[ix[~ok], 2]
        Pn = P.copy(); Pn[ix] = Q
        acc_write(J, raw, off, p['attributes']['POSITION'], Pn)
    if not DRY:
        js = json.dumps(J, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
        assert len(js) <= jl, 'json grew past its chunk'
        raw[20:20 + jl] = js + b' ' * (jl - len(js))
        open(path, 'wb').write(raw)


for k in SLOTS: patch(k)
