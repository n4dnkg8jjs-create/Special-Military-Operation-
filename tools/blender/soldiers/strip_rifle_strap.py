"""aim v1: the rifles' sling was modelled TAUT along the left side of the gun (front swivel -> stock), right where the support
hand / forearm now hold the handguard (they cut through it). Its triangles are collapsed (degenerate, buffers unchanged) in the
held weapon meshes, LOD0 + LOD1; the slung rifle keeps its runtime shoulder strap (sling_shoulder.json). Safe to re-run (a strap
already collapsed is no longer found). Usage: python3 strip_rifle_strap.py [--dry]"""
import json, struct, sys, os
import numpy as np
from scipy.sparse.csgraph import connected_components
from scipy.sparse import coo_matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from camo_tex import accessor
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../assets/soldiers')
DRY = '--dry' in sys.argv
for f in ['ak74m', 'ak12', 'ak74m_optic', 'pkm']:
    path = os.path.join(ROOT, f + '.glb'); raw = bytearray(open(path, 'rb').read())
    jl = struct.unpack('<I', raw[12:16])[0]; J = json.loads(raw[20:20 + jl]); off = 20 + jl + 8; B = bytes(raw[off:])
    n_tot = 0
    for m in J['meshes']:
        if 'mag' in m['name']: continue
        for p in m['primitives']:
            P = accessor(J, B, p['attributes']['POSITION']); acc = J['accessors'][p['indices']]
            I = accessor(J, B, p['indices']).astype(np.int64).reshape(-1, 3)
            _, inv = np.unique(np.round(P, 5), axis=0, return_inverse=True); inv = inv.ravel()
            e = inv[np.concatenate([I[:, [0, 1]], I[:, [1, 2]]])]; n = inv.max() + 1
            _, lab = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)))
            L = lab[inv]; kill = np.zeros(len(P), bool)
            for c in np.unique(L):
                v = P[L == c]; lo, hi = v.min(0), v.max(0)
                if lo[0] > 0.015 and hi[1] < 0.095 and hi[2] - lo[2] > 0.2 and hi[0] - lo[0] < 0.02:
                    kill |= L == c; print(f, m['name'], 'strap', (L == c).sum(), lo.round(3), hi.round(3))
            tri = kill[I].any(1)
            if not tri.any(): continue
            n_tot += tri.sum(); I2 = I.copy(); I2[tri] = I[tri][:, :1]
            bv = J['bufferViews'][acc['bufferView']]; o = off + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
            dt = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32}[acc['componentType']]
            data = I2.astype(dt).tobytes(); raw[o:o + len(data)] = data
    print(f, 'triangles collapsed', n_tot)
    if n_tot and not DRY: open(path, 'wb').write(raw)
