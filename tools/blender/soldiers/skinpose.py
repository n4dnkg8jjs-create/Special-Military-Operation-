"""Linear-blend skinning of the shipped soldier GLB meshes in any pose of soldier_anims.glb (numpy only), for checks and fixes:
  S = SkinGLB(path); P, N = S.posed(mesh_name, pose)  where pose = S.pose(clip, frame) from the anims GLB.
Bind-pose world joints come from the inverse bind matrices; posed joints from check_anims.Model FK (rest rotations identity)."""
import os, sys, json, struct
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_anims as CA
from camo_tex import accessor
from qmath import qmul

HERE = os.path.dirname(os.path.abspath(__file__))
ANIMS = os.path.join(HERE, '../../../assets/soldiers/soldier_anims.glb')


def qmat(q):
    x, y, z, w = np.moveaxis(q, -1, 0)
    return np.stack([np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], -1),
                     np.stack([2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], -1),
                     np.stack([2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)], -1)], -2)


class SkinGLB:
    def __init__(self, path, anims=ANIMS):
        raw = open(path, 'rb').read(); jl = struct.unpack('<I', raw[12:16])[0]
        self.J = json.loads(raw[20:20 + jl]); self.B = raw[20 + jl + 8:]
        J = self.J; sk = J['skins'][0]
        self.jnames = [J['nodes'][i]['name'] for i in sk['joints']]
        self.ibm = accessor(J, self.B, sk['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)   # (column-major in glTF)
        self.meshes = {m['name']: m for m in J['meshes']}
        self.mats = [m['name'] for m in J['materials']]
        G = CA.read_glb(anims); self.M = CA.Model(G); self.G = G

    def pose(self, clip, frame=0):
        """(nj, 4, 4) skinning matrices for that frame"""
        p = self.M.pose(clip); f = min(frame, p['F'] - 1)
        out = np.zeros((len(self.jnames), 4, 4))
        for k, nm in enumerate(self.jnames):
            i = self.M.idx.get(nm)
            W = np.eye(4)
            if i is not None:
                W[:3, :3] = qmat(p['gq'][f, i]); W[:3, 3] = p['gp'][f, i]
            else:
                W = np.linalg.inv(self.ibm[k])
            out[k] = W @ self.ibm[k]
        return out

    def prim(self, p):
        A = p['attributes']; J, B = self.J, self.B
        P = accessor(J, B, A['POSITION']); N = accessor(J, B, A['NORMAL'])
        Jn = accessor(J, B, A['JOINTS_0']).astype(int); W = accessor(J, B, A['WEIGHTS_0'])
        W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)
        I = accessor(J, B, p['indices']).astype(int).reshape(-1, 3)
        return P, N, Jn, W, I

    @staticmethod
    def skin(P, N, Jn, W, S):
        M = np.einsum('vk,vkij->vij', W, S[Jn])
        Pp = np.einsum('vij,vj->vi', M[:, :3, :3], P) + M[:, :3, 3]
        Np = np.einsum('vij,vj->vi', M[:, :3, :3], N); Np /= np.linalg.norm(Np, axis=1, keepdims=True) + 1e-12
        return Pp, Np

    def bind_check(self):
        """max distance between the IBM bind joints and the anim rest joints (should be ~0)"""
        d = []
        for k, nm in enumerate(self.jnames):
            i = self.M.idx.get(nm)
            if i is not None: d.append(np.linalg.norm(np.linalg.inv(self.ibm[k])[:3, 3] - self.M.rest[i]))
        return max(d)


def closest_on_tris(Q, A, B, C):
    """closest points of points Q (n,3) on triangles (n,3 each) -> (point, barycentric (n,3))  [Ericson, RTCD 5.1.5]"""
    ab, ac, ap = B - A, C - A, Q - A
    d1 = (ab * ap).sum(1); d2 = (ac * ap).sum(1)
    bp = Q - B; d3 = (ab * bp).sum(1); d4 = (ac * bp).sum(1)
    cp = Q - C; d5 = (ab * cp).sum(1); d6 = (ac * cp).sum(1)
    va = d3 * d6 - d5 * d4; vb = d5 * d2 - d1 * d6; vc = d1 * d4 - d3 * d2
    den = np.where(np.abs(va + vb + vc) < 1e-20, 1e-20, va + vb + vc)
    v = vb / den; w = vc / den; bc = np.stack([1 - v - w, v, w], 1)
    # region tests (vertex / edge regions)
    def put(mask, b):
        bc[mask] = b[mask]
    z = np.zeros(len(Q)); o = np.ones(len(Q))
    with np.errstate(divide='ignore', invalid='ignore'):
        tab = np.clip(d1 / (d1 - d3), 0, 1); tac = np.clip(d2 / (d2 - d6), 0, 1); tbc = np.clip((d4 - d3) / ((d4 - d3) + (d5 - d6)), 0, 1)
    put((vc <= 0) & (d1 >= 0) & (d3 <= 0), np.stack([1 - tab, tab, z], 1))
    put((vb <= 0) & (d2 >= 0) & (d6 <= 0), np.stack([1 - tac, z, tac], 1))
    put((va <= 0) & ((d4 - d3) >= 0) & ((d5 - d6) >= 0), np.stack([z, 1 - tbc, tbc], 1))
    put((d1 <= 0) & (d2 <= 0), np.stack([o, z, z], 1))
    put((d3 >= 0) & (d4 <= d3), np.stack([z, o, z], 1))
    put((d6 >= 0) & (d5 <= d6), np.stack([z, z, o], 1))
    bc = np.nan_to_num(bc)
    return bc[:, :1] * A + bc[:, 1:2] * B + bc[:, 2:] * C, bc


def nearest_tri(Q, P, I, k=12):
    """for each point of Q the closest point on the mesh (P, I): (tri index, barycentric, distance)"""
    from scipy.spatial import cKDTree
    cen = P[I].mean(1); _, cand = cKDTree(cen).query(Q, k=min(k, len(I))); cand = cand.reshape(len(Q), -1)
    best = np.full(len(Q), np.inf); bt = np.zeros(len(Q), int); bb = np.zeros((len(Q), 3))
    for j in range(cand.shape[1]):
        t = cand[:, j]; pt, bc = closest_on_tris(Q, P[I[t, 0]], P[I[t, 1]], P[I[t, 2]])
        d = np.linalg.norm(Q - pt, axis=1); m = d < best
        best[m] = d[m]; bt[m] = t[m]; bb[m] = bc[m]
    return bt, bb, best
