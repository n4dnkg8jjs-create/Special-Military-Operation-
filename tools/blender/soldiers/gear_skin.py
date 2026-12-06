"""Gear skinning v1: the kit on every outfit (combo_*, assault_combo_*, crew_combo_* and their LOD1s) re-weighted to the body it is
worn on, in place in soldier_{ua,ru}.glb (numpy / scipy only).
Owner: gear 'floats or clips'. Measured with skinpose.py (the outfit posed by the real clips): every piece was weighted to a few
bones of its own, not to the cloth under it, so it slid off its spot as soon as the body bent - kneepads ~13 cm off the knee in
a crouch, groin plate ~7 cm, side / front pouches and radio 4-6 cm (cloth poking through, or the piece standing off), the vest
~5 cm. Now, AAA-style 'skin transfer':
  - SOFT pieces (vest / carrier, assault armour, arm armour, pouch rows, radio + its cable, ): each vertex takes exactly the blended weights of
    the uniform-cloth point under it (closest point on the cloth of its own body region: torso / each arm / each leg)
  - RIGID pieces (kneepads - half rigid -, groin plate, packs): each connected piece takes ONE set of weights - the cloth weights
    under it averaged over the piece - so it rides on the body as a solid object instead of bending
  - helmets, headsets, boots, gloves, hands, elbow pads, tapes (band_weights_v3.py) and vertices of no known part are left as they are
  - the _LOD1 outfits take each vertex's part from the nearest full-detail vertex (simplified positions match no part)
Idempotent (weights depend only on positions and the cloth's weights). Usage: python3 gear_skin.py <glb> [<glb> ...]"""
import os, sys, re, json, struct
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from skinpose import SkinGLB, nearest_tri
from camo_tex import accessor

CLOTH = ('mm14_camo', 'mm14_multicam_camo', 'emr_camo')
SOFT = re.compile(r'^(vest|armor_assault|armor_arms|pouches_.*|radio_.*)$')   # (pouch rows / belts and radio + cable are joined pieces spanning a body region)
RIGID = re.compile(r'^(kneepads|armor_groin|backpack.*|sling_back.*)$')


def grp(nm):
    sd = 'L' if re.match(r'^(Left|L[A-Z])', nm) else 'R' if re.match(r'^(Right|R[A-Z])', nm) else ''
    pt = 'a' if re.search(r'Arm|Elbow|Shoulder|Hand', nm) else 'l' if re.search(r'UpLeg|Leg|Knee|Foot|Toe', nm) else ''
    return sd + pt if sd and pt else 't'


def main():
    for path in sys.argv[1:]:
        S = SkinGLB(path); J, B = S.J, S.B; raw = bytearray(open(path, 'rb').read()); jl = struct.unpack('<I', raw[12:16])[0]; boff = 20 + jl + 8
        own = {}
        for nm, me in S.meshes.items():
            if re.match(r'^(assault_|crew_)?combo', nm) or 'LOD1' in nm: continue
            for p in me['primitives']:
                for r in map(tuple, np.round(accessor(J, B, p['attributes']['POSITION']), 4)): own.setdefault(r, nm)
        uni = set(k for k, v in own.items() if v.startswith('body_'))
        gj = np.array([grp(n) for n in S.jnames]); nj = len(S.jnames); done = set(); lod0 = {}
        for nm, me in S.meshes.items():
            if not re.match(r'^(assault_|crew_)?combo_\d+(_LOD1)?$', nm): continue
            cp = [S.prim(p) for p in me['primitives']]; off = np.cumsum([0] + [len(c[0]) for c in cp])
            P = np.concatenate([c[0] for c in cp]); Jn = np.concatenate([c[2] for c in cp]); W = np.concatenate([c[3] for c in cp])
            I = np.concatenate([c[4] + off[k] for k, c in enumerate(cp)])
            keys = list(map(tuple, np.round(P, 4))); part = np.array([own.get(k, '?') for k in keys], dtype=object)
            if nm.endswith('_LOD1'):
                # simplified LOD: its vertices moved, so they take the part of the nearest full-detail vertex of the same outfit
                # (by position they would all be '?' - and a trouser leg given torso weights shatters into shards when posed)
                base = nm[:-5]; P0, part0 = lod0[base]; d_, i_ = cKDTree(P0).query(P)
                part = np.where(d_ < 0.02, part0[i_], '?').astype(object)
                cloth = np.array([str(x).startswith('body_') for x in part])
            else:
                cloth = np.array([k in uni for k in keys])
                lod0[nm] = (P, part)
            It = I[cloth[I].all(1)]
            vg = gj[Jn[np.arange(len(Jn)), W.argmax(1)]]; tg = vg[It[:, 0]]
            dense = np.zeros((len(P), nj)); np.add.at(dense, (np.repeat(np.arange(len(P)), 4), Jn.ravel()), W.ravel())
            soft = np.array([bool(SOFT.match(x)) for x in part]) & ~cloth; rigid = np.array([bool(RIGID.match(x)) for x in part]) & ~cloth
            tgt = np.where(soft | rigid)[0]
            if not len(tgt): continue
            under = np.zeros((len(P), nj)); dist = np.full(len(P), np.inf)
            armp = np.array([x == 'armor_arms' for x in part])
            # body region each gear vertex may sit on: the arm armour on its own arm; everything else on the torso / legs only (a
            # pouch or radio near the elbow in the bind pose must not ride on the sleeve)
            # (kneepads on their leg, the groin plate on torso + legs, all other torso kit on the TORSO cloth only: a belt pouch must
            # not ride on the top of a trouser leg that swings with the thigh)
            cls = np.where(armp, 0, np.where(part == 'kneepads', 1, np.where(part == 'armor_groin', 2, 3)))
            for G in np.unique(vg[tgt]):
                for cl in range(4):
                    q = tgt[(vg[tgt] == G) & (cls[tgt] == cl)]
                    if not len(q): continue
                    tri = np.where(tg == G)[0] if cl in (0, 1) else np.where(~np.isin(tg, ['La', 'Ra']))[0] if cl == 2 else np.where(tg == 't')[0]
                    if not len(tri): tri = np.arange(len(It))
                    t, bc, d = nearest_tri(P[q], P, It[tri]); under[q] = (bc[:, :, None] * dense[It[tri][t]]).sum(1); dist[q] = d
            new = dense.copy(); new[soft] = under[soft]
            # rigid pieces: connected components (triangles + welded positions) of each rigid part
            ri = np.where(rigid)[0]
            if len(ri):
                tri = I[rigid[I].all(1)]
                _, inv = np.unique(np.round(P, 4), axis=0, return_inverse=True); inv = inv.ravel()
                e = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [0, 2]], np.stack([np.arange(len(P)), len(P) + inv], 1)])
                A = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(2 * len(P), 2 * len(P)))
                _, lab = connected_components(A, directed=False)
                lab = lab[:len(P)]
                for L in np.unique(lab[ri]):
                    v = ri[lab[ri] == L]
                    w = np.exp(-np.clip(dist[v] - dist[v].min(), 0, None) / 0.02)       # (the side lying on the body counts most)
                    avg = (under[v] * w[:, None]).sum(0) / w.sum()
                    new[v] = 0.5 * avg + 0.5 * under[v] if part[v[0]] in ('kneepads', 'armor_groin') else avg   # (kneepads: half rigid - a hard shell on a bending knee; groin flap: hangs from the belt, the thighs push it)
            # write back per primitive (4 strongest joints, ubyte / ushort / float as stored)
            for k, p in enumerate(me['primitives']):
                A_ = p['attributes']
                if A_['JOINTS_0'] in done: continue
                done.add(A_['JOINTS_0'])
                sl = slice(off[k], off[k + 1]); mv = (soft | rigid)[sl]
                if not mv.any(): continue
                wv = new[sl]; top = np.argsort(-wv, 1)[:, :4]; tw = np.take_along_axis(wv, top, 1); tw /= np.maximum(tw.sum(1, keepdims=True), 1e-9)
                aj, aw = J['accessors'][A_['JOINTS_0']], J['accessors'][A_['WEIGHTS_0']]
                cj = {5121: np.uint8, 5123: np.uint16}[aj['componentType']]
                cw = {5121: np.uint8, 5123: np.uint16, 5126: np.float32}[aw['componentType']]
                if cw is np.float32: qw = tw.astype(np.float32)
                else:
                    mx = 255 if cw is np.uint8 else 65535; qw = np.floor(tw * mx).astype(np.int64); qw[:, 0] += mx - qw.sum(1)
                for acc, val, ct in ((aj, top, cj), (aw, qw, cw)):
                    bv = J['bufferViews'][acc['bufferView']]; sz = np.dtype(ct).itemsize; st = bv.get('byteStride', 0) or 4 * sz
                    o = boff + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
                    arr = np.ndarray((acc['count'], 4), ct, raw, o, (st, sz))
                    arr[mv] = val[mv].astype(ct)
            print(f'  {nm}: soft {int(soft.sum())}, rigid {int(rigid.sum())} vertices re-weighted')
        open(path, 'wb').write(raw); print('written', path)


if __name__ == '__main__':
    main()
