"""Tape bands v3: every vertex of a combo's tape (<combo>_tape and _LOD1) takes EXACTLY the blended skin weights of the point of
the uniform cloth under it (closest point on the combo's own cloth triangles, barycentric blend of their vertices' weights, the
4 strongest joints kept), so in any pose the band moves with the cloth it is taped round.
Why: band_weights.py (v2) gave the bands only their own limb's bones (Arm / ArmTwist, UpLeg) from the 3 nearest cloth vertices,
while the sleeve / trouser under them also follow the shoulder, elbow, twist and hip helpers: posed (skinpose.py), the bands
drifted ~35 mm (p95) off their cloth in a crouch and stood off the arm as stiff crescents. Cloth = combo vertices that are also
vertices of a body_* uniform part. Patches the GLB in place; idempotent.
Usage: python3 band_weights_v3.py <glb> [<glb> ...]"""
import os, sys, json, struct
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from skinpose import SkinGLB, nearest_tri

CLOTH = ('mm14_camo', 'mm14_multicam_camo', 'emr_camo')


def main():
    for path in sys.argv[1:]:
        S = SkinGLB(path); J = S.J; raw = bytearray(open(path, 'rb').read()); jl = struct.unpack('<I', raw[12:16])[0]; boff = 20 + jl + 8
        uni = set()
        for nm, me in S.meshes.items():
            if nm.startswith('body_'):
                for p in me['primitives']:
                    if S.mats[p['material']] in CLOTH: uni.update(map(tuple, np.round(S.prim(p)[0], 4)))
        nj = len(S.jnames); done = set()
        for nm, me in S.meshes.items():
            if '_tape' not in nm: continue
            base = nm.replace('_tape', '')
            if base not in S.meshes: continue
            cp = [S.prim(p) for p in S.meshes[base]['primitives']]; off = np.cumsum([0] + [len(c[0]) for c in cp])
            P = np.concatenate([c[0] for c in cp]); Jn = np.concatenate([c[2] for c in cp]); W = np.concatenate([c[3] for c in cp])
            I = np.concatenate([c[4] + off[k] for k, c in enumerate(cp)])
            m = np.array([tuple(r) in uni for r in np.round(P, 4)]); It = I[m[I].all(1)]
            dense = np.zeros((len(P), nj)); np.add.at(dense, (np.repeat(np.arange(len(P)), 4), Jn.ravel()), W.ravel())
            for p in me['primitives']:
                A = p['attributes']
                if A['JOINTS_0'] in done: continue
                done.add(A['JOINTS_0'])
                T = S.prim(p)[0]; t, bc, d = nearest_tri(T, P, It)
                wv = (bc[:, :, None] * dense[It[t]]).sum(1)
                top = np.argsort(-wv, 1)[:, :4]; tw = np.take_along_axis(wv, top, 1); tw /= tw.sum(1, keepdims=True)
                q = np.floor(tw * 255).astype(int); q[:, 0] += 255 - q.sum(1)
                aj, aw = J['accessors'][A['JOINTS_0']], J['accessors'][A['WEIGHTS_0']]
                assert aj['componentType'] == 5121 and aw['componentType'] == 5121 and aw.get('normalized')
                for acc, val in ((aj, top), (aw, q)):
                    bv = J['bufferViews'][acc['bufferView']]; st = bv.get('byteStride', 0) or 4; o = boff + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
                    arr = np.ndarray((acc['count'], 4), np.uint8, raw, o, (st, 1)); arr[:] = val.astype(np.uint8)
                print(f'  {nm}: {len(T)} vertices re-weighted (cloth {d.min() * 1000:.1f}-{np.percentile(d, 95) * 1000:.1f} mm under them)')
        open(path, 'wb').write(raw); print('written', path)


if __name__ == '__main__':
    main()
