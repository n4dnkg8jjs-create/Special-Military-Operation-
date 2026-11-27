"""kit v4: trousers bloused over the boot tops - patched into the SHIPPED soldier GLBs (numpy / scipy only).
What was wrong (owner: 'between the boots and the pants there is a gap of air'): the trouser leg pinched in at its bottom to less
than the boot collar, and the boot is an open tube drawn from the outside only - above the pinch one looked straight down into /
through the boot top (seated riders, men seen from above).
Fix: per leg, the boot collar ring (top 2 cm of the `boots` mesh) gives a radius per direction round the shin; trouser cloth below
the collar top that was tucked INSIDE the collar is pushed out to that radius + GAP (a bloused cuff flush round the boot top, no
opening left between cloth and collar); cloth above the collar and the hem's closing vertices at the axis are not touched.  Applied to every mesh that carries trouser cloth near
the ankle (body_*, combo_*, assault_ / crew_ combos, their LODs): boot vertices (matched by position to the boots mesh) are left
alone.  Positions are patched in place (interleaved stride respected), accessor min / max updated.  Then the upper boot is stretched up (STRETCH_K above
STRETCH_Y0, tucked RIM_IN inward at the top) so it rises inside the cuff all round.  NOT idempotent: run it ONCE on the git originals.
run: python3 tools/blender/soldiers/hem_fix.py [glb ...]   (default: soldier_ua.glb soldier_ru.glb)"""
import os, sys, json, struct, re
import numpy as np
from scipy.spatial import cKDTree
HERE = os.path.dirname(os.path.abspath(__file__))
GAP, BLEND, DROP, BAND_LO = 0.007, 0.10, 0.012, 0.19
STRETCH_Y0, STRETCH_K, RIM_IN = 0.215, 2.55, 0.06


def load(path):
    raw = bytearray(open(path, 'rb').read())
    n = struct.unpack('<I', raw[12:16])[0]
    return raw, json.loads(raw[20:20 + n]), 20 + n + 8


def view(g, bin0, ai):
    a = g['accessors'][ai]; bv = g['bufferViews'][a['bufferView']]
    assert a['componentType'] == 5126 and a['type'] == 'VEC3'
    st = bv.get('byteStride') or 12
    return bin0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0), st, a['count']


def read(raw, o, st, n):
    return np.array([struct.unpack_from('<3f', raw, o + i * st) for i in range(n)], float)


def write(raw, o, st, P):
    for i, p in enumerate(P):
        struct.pack_into('<3f', raw, o + i * st, *p)


def level(raw, g, bin0, M, lod, path):
        BP = np.concatenate([read(raw, *view(g, bin0, p['attributes']['POSITION'])) for p in M['boots' + lod]['primitives']])
        BP = np.concatenate([BP, BP * [-1, 1, 1]])   # (both boots: the mesh may carry one side per primitive)
        tree = cKDTree(BP)
        rings = {}
        for sg in (1, -1):
            side = BP[:, 0] * sg > 0
            top = BP[side, 1].max(); r = BP[side & (BP[:, 1] > top - 0.02)]
            c = r[:, [0, 2]].mean(0)
            th = np.arctan2(r[:, 2] - c[1], r[:, 0] - c[0]); rad = np.hypot(r[:, 0] - c[0], r[:, 2] - c[1])
            # outer envelope per 10-degree sector, smoothed, periodic
            bins = np.linspace(-np.pi, np.pi, 37); env = np.zeros(36)
            for k in range(36):
                m = (th >= bins[k]) & (th < bins[k + 1])
                env[k] = rad[m].max() if m.any() else 0
            for k in range(36):
                if env[k] == 0: env[k] = max(env[k - 1], env[(k + 1) % 36])
            env = np.maximum(env, (np.roll(env, 1) + np.roll(env, -1)) / 2)
            rings[sg] = (c, top, r[:, 1].min(), env)
        print(os.path.basename(path) + lod, {sg: dict(top=round(v[1], 3), r=round(float(v[3].mean()), 3)) for sg, v in rings.items()})
        done = set()
        for name, mesh in M.items():
            if not re.match(r'^(body_[A-Z]|(assault_|crew_)?combo_\d+)' + lod + '$', name):
                continue
            for prim in mesh['primitives']:
                ai = prim['attributes']['POSITION']
                if ai in done: continue
                done.add(ai)
                o, st, n = view(g, bin0, ai); P = read(raw, o, st, n); P0 = P.copy()
                d, _ = tree.query(P); isBoot = d < 1e-5
                moved = 0
                for sg, (c, top, bot, env) in rings.items():
                    sel = (~isBoot) & (P[:, 0] * sg > 0) & (P[:, 1] > BAND_LO) & (P[:, 1] < top + 0.07)
                    if not sel.any(): continue
                    q = P[sel]; dx, dz = q[:, 0] - c[0], q[:, 2] - c[1]; r = np.hypot(dx, dz)
                    th = np.arctan2(dz, dx); u = (th + np.pi) / (2 * np.pi) * 36; k = np.floor(u).astype(int) % 36; f = u - np.floor(u)
                    rb = env[k] * (1 - f) + env[(k + 1) % 36] * f + GAP
                    push = (r > 0.03) & (r < rb)          # cloth tucked inside the collar (not the hem's closing verts at the axis)
                    s_ = np.where(push, rb / np.maximum(r, 1e-4), 1.0)
                    q[:, 0] = c[0] + dx * s_; q[:, 2] = c[1] + dz * s_
                    P[sel] = q; moved += int((np.abs(P[sel] - P0[sel]).max(1) > 1e-5).sum())
                if moved:
                    write(raw, o, st, P)
                    a = g['accessors'][ai]; a['min'] = [float(v) for v in P.min(0)]; a['max'] = [float(v) for v in P.max(0)]
                    print('  ', name, 'moved', moved, 'max', round(float(np.abs(P - P0).max()), 4))
        # the upper boot (shaft + the padded collar band, all of it above STRETCH_Y0) stretched up so the shaft's front edge reaches
        # ~0.30 m, tapering up to RIM_IN inward at the top: the boot now rises inside the trouser cuff all round (the front edge sat
        # ~2.5 cm below the hem's front edge: a strip with nothing in it, seen from the front)
        btree = cKDTree(BP); done2 = set()
        for name, mesh in M.items():
            if not re.match(r'^(boots|body_[A-Z]|(assault_|crew_)?combo_\d+)' + lod + '$', name): continue
            for prim in mesh['primitives']:
                ai = prim['attributes']['POSITION']
                if ai in done2: continue
                done2.add(ai)
                o, st, n = view(g, bin0, ai); P = read(raw, o, st, n); P0 = P.copy()
                d, _ = btree.query(P0); hit = d < 1e-5
                hit &= P0[:, 1] > STRETCH_Y0
                for sg, (c, top, bot, env) in rings.items():
                    m = hit & (P0[:, 0] * sg > 0)
                    if not m.any(): continue
                    t = (P0[m, 1] - STRETCH_Y0) / (top - STRETCH_Y0)
                    P[m, 1] = STRETCH_Y0 + (P0[m, 1] - STRETCH_Y0) * STRETCH_K
                    k = 1 - RIM_IN * np.clip(t, 0, 1) ** 2
                    P[m, 0] = c[0] + (P0[m, 0] - c[0]) * k; P[m, 2] = c[1] + (P0[m, 2] - c[1]) * k
                if np.abs(P - P0).max() > 1e-6:
                    write(raw, o, st, P)
                    a = g['accessors'][ai]; a['min'] = [float(v) for v in P.min(0)]; a['max'] = [float(v) for v in P.max(0)]
                    print('   boot', name, int((np.abs(P - P0).max(1) > 1e-6).sum()))


def fix(path):
    raw, g, bin0 = load(path)
    M = {m['name']: m for m in g['meshes']}
    for lod in ('', '_LOD1'):          # (each level of detail against its own boots mesh: LOD1's boots are simplified)
        level(raw, g, bin0, M, lod, path)
    js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
    old = struct.unpack('<I', raw[12:16])[0]
    out = raw[:12] + struct.pack('<I', len(js)) + b'JSON' + js + raw[20 + old:]
    out[8:12] = struct.pack('<I', len(out))
    open(path, 'wb').write(out)


if __name__ == '__main__':
    for p in sys.argv[1:] or [os.path.join(HERE, '../../../assets/soldiers/soldier_ua.glb'), os.path.join(HERE, '../../../assets/soldiers/soldier_ru.glb')]:
        fix(p)
