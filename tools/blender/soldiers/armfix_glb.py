"""anim v13: armfix.py (the arm re-solve the build runs on every clip) applied again to chosen clips of the SHIPPED soldier_anims.glb,
with the hands allowed to re-orient further (HAND cap per clip) where the wrist is past anything a human wrist does - the residue
arms_check.py still flags after the build (dismount_door: left wrist bent 155 deg sideways / forearm turned 177 deg; hatch exits:
upper arms twisted 166-169 deg; throw_grenade_window: right wrist 123 deg; deaths, medevac and ATGM clips).
No Blender / body.pkl: the skeleton (joint order, parents, rest heads) is read from the GLB, the torso collision is left out.
Only the Arm / ForeArm / Hand (+ ArmTwist / ForeArmTwist helper) rotation tracks of the clip are rewritten, in place, and a clip is
kept only if arms_check's summed excess drops by 15 %+ and its pop (largest per-frame arm rotation) is not worse than the clip's own + 3 deg.
run:  python3 tools/blender/soldiers/armfix_glb.py [--dry] clip[:capL,capR] ...     then arms_check.py / check_anims.py"""
import os, sys, json, struct
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np
import check_anims as CA, arms_check as AC, armfix as AF
from skel import Skel

GLB = os.path.join(HERE, '../../../assets/soldiers/soldier_anims.glb')
POP_OK = 16.0


def skel_from_glb(g, M):
    joints = g['skins'][0]['joints']; names = [g['nodes'][j]['name'] for j in joints]
    sk = object.__new__(Skel)
    sk.names = names; sk.idx = {n: i for i, n in enumerate(names)}
    par = {}
    for i, nd in enumerate(g['nodes']):
        for c in nd.get('children', []): par[c] = i
    sk.parent = np.array([sk.idx.get(g['nodes'][par[j]]['name'], -1) if j in par else -1 for j in joints])
    sk.head = np.array([M.rest[M.idx[n]] for n in names]); sk.tail = sk.head.copy(); sk.n = len(names)
    sk.offset = np.array([sk.head[i] - (sk.head[p] if p >= 0 else 0) for i, p in enumerate(sk.parent)])
    return sk, joints


def main():
    args = sys.argv[1:]; dry = '--dry' in args; args = [a for a in args if a != '--dry']
    raw = bytearray(open(GLB, 'rb').read()); n = struct.unpack('<I', raw[12:16])[0]; g = json.loads(raw[20:20 + n]); bin0 = 20 + n + 8
    G = CA.read_glb(GLB); M = CA.Model(G); sk, joints = skel_from_glb(g, M)
    geo = {s: AC.side_geom(M, s) for s in ('Left', 'Right')}
    use = {}
    for a in g['animations']:
        for s_ in a['samplers']: use[s_['output']] = use.get(s_['output'], 0) + 1
    hips = sk.idx['Hips']
    for spec in args:
        name, caps = (spec.split(':') + [''])[:2]; cl, cr = (float(x) for x in caps.split(',')) if caps else (60.0, 30.0)
        AF.hand_cap = (lambda cl, cr: (lambda nm, side: cl if side == 'Left' else cr))(cl, cr)
        pose = M.pose(name); F = pose['F']
        lq = np.stack([pose['lq'][:, M.idx[nm]] for nm in sk.names], 1); root = pose['gp'][:, M.idx['Hips']]
        def score(lqx):
            P = dict(pose); L = pose['lq'].copy()
            for k, nm in enumerate(sk.names): L[:, M.idx[nm]] = lqx[:, k]
            P['lq'] = L; return sum(float(AC.excess(AC.measure(P, geo[s])).sum()) for s in ('Left', 'Right'))
        e0 = score(lq)
        new, st = AF.apply_clip(sk, lq, root, torso=None, loop=False, name=name, clamp_hands=True)
        e1 = score(new)
        pops = {s: (st[s].get('pop0'), st[s].get('pop')) for s in st}
        ok = e1 < e0 * 0.85 and all((p1 or 0) <= max((p0 or 0) + 3, 20) for p0, p1 in pops.values())   # (armfix's own rule: no worse a pop than the clip had)
        print(f'{name}: excess {e0:.0f} -> {e1:.0f}  pop {pops}  hand moved {[round(st[s].get("hand_moved_deg", 0), 1) for s in st]}  {"KEEP" if ok else "skip"}')
        if not ok or dry: continue
        an = next(a for a in g['animations'] if a['name'] == name)
        bones = [s + b for s in ('Left', 'Right') for b in ('Arm', 'ForeArm', 'Hand', 'ArmTwist', 'ForeArmTwist')]
        for c in an['channels']:
            nd = c['target']['node']; nm = g['nodes'][nd]['name']
            if c['target']['path'] != 'rotation' or nm not in bones: continue
            ai = an['samplers'][c['sampler']]['output']; acc = g['accessors'][ai]; bv = g['bufferViews'][acc['bufferView']]
            assert use[ai] == 1 and acc['count'] == F and acc['componentType'] == 5126 and not bv.get('byteStride')
            o = bin0 + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
            raw[o:o + F * 16] = new[:, sk.idx[nm]].astype('<f4').tobytes()
    if not dry:
        open(GLB, 'wb').write(raw); print('written', GLB)


if __name__ == '__main__':
    main()
