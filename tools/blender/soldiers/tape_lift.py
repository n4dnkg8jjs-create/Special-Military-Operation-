"""Tape lift: the identification tape bands (combo_*_tape meshes, all LODs) lifted out of the sleeve / trouser cloth they sat inside
(up to 1.3 cm in, 3 cm on the assault LOD1s): the cloth poked through the tape in patches. Each tape vertex is compared with the
nearest UNIFORM cloth of its own outfit (vertices of the combo that are also vertices of a body_* uniform part, so the arm armour /
kneepads are not taken for cloth) and, where it is less than CLEAR outside it, moved out along the cloth normal to CLEAR.
Bind-pose positions only (the bands carry the cloth's skin weights since band_weights.py, so they stay on it when posed).
Patches the GLB in place - run it ONCE (a second run still nudges ~5 % of the vertices by a fraction of a mm).
Usage: python3 tape_lift.py <glb> [<glb> ...]"""
import os, sys, json, struct
import numpy as np
from scipy.spatial import cKDTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from camo_tex import accessor

CLEAR = 0.0035
CLOTH = ('mm14_camo', 'mm14_multicam_camo', 'emr_camo')


def main():
    for path in sys.argv[1:]:
        raw = bytearray(open(path, 'rb').read()); jl = struct.unpack('<I', raw[12:16])[0]; J = json.loads(raw[20:20 + jl]); B = bytes(raw[20 + jl + 8:])
        boff = 20 + jl + 8; mats = [m['name'] for m in J['materials']]; byname = {m['name']: m for m in J['meshes']}
        key = lambda P: [tuple(r) for r in np.round(P, 4)]
        uni = set()
        for me in J['meshes']:
            if me['name'].startswith('body_'):
                for p in me['primitives']:
                    if mats[p['material']] in CLOTH: uni.update(key(accessor(J, B, p['attributes']['POSITION'])))
        done = set(); moved = 0
        for me in J['meshes']:
            nm = me['name']
            if '_tape' not in nm: continue
            base = nm.replace('_tape', '')
            if base not in byname: continue
            C, N = [], []
            for p in byname[base]['primitives']:
                P = accessor(J, B, p['attributes']['POSITION']); n = accessor(J, B, p['attributes']['NORMAL'])
                m = np.array([k in uni for k in key(P)]); C.append(P[m]); N.append(n[m])
            C = np.concatenate(C); N = np.concatenate(N)
            if not len(C): print('  no cloth for', nm); continue
            tr = cKDTree(C)
            for p in me['primitives']:
                ai = p['attributes']['POSITION']
                if ai in done: continue
                done.add(ai); a = J['accessors'][ai]; bv = J['bufferViews'][a['bufferView']]
                assert a['componentType'] == 5126; st = bv.get('byteStride', 0) or 12
                T = accessor(J, B, ai)
                T2 = T.copy(); push_tot = np.zeros(len(T))
                for it in range(6):                                     # (iterate: the averaged normal is not each neighbour's)
                    dd, ii = tr.query(T2, k=6)
                    w = 1 / np.maximum(dd, 1e-4); w /= w.sum(1, keepdims=True)
                    nrm = (N[ii] * w[..., None]).sum(1); nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
                    sd = np.einsum('ijk,ijk->ij', T2[:, None] - C[ii], N[ii]); s = (sd * w).sum(1)
                    push = np.where((dd[:, 0] < 0.04) & (s < CLEAR - 0.0003), CLEAR - s, 0.0)
                    T2 = T2 + nrm * push[:, None]; push_tot += push
                push = push_tot; T2 = T2.astype('<f4')
                moved += int((push > 0).sum())
                o = boff + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
                for v in range(len(T2)): raw[o + v * st:o + v * st + 12] = T2[v].tobytes()   # (interleaved views: stride 36)
                a['min'] = T2.min(0).tolist(); a['max'] = T2.max(0).tolist()
                print(f'  {nm}: {int((push > 0).sum())}/{len(T)} vertices lifted, up to {push.max() * 1000:.1f} mm')
        js = json.dumps(J, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
        binb = bytes(raw[boff:])
        out = b'glTF' + struct.pack('<II', 2, 12 + 8 + len(js) + 8 + len(binb)) + struct.pack('<I', len(js)) + b'JSON' + js + struct.pack('<I', len(binb)) + b'BIN\0' + binb
        open(path, 'wb').write(out); print('written', path, 'vertices moved', moved)


if __name__ == '__main__':
    main()
