"""mount v8 (knees): the mount_* clips swung the knees out to point 60-104 deg sideways from the pelvis' front for a quarter of the
climb (thigh rotated 120-217 deg about its own axis; a hip allows ~45) - 'the legs twist'.  Pass over the SHIPPED soldier_anims.glb
(no Blender / body.pkl), after mount_legfix.py.

Per leg and frame: the hip and the ankle stay exactly where they are (every foothold, every knee on the deck edge keeps its contact
point for the foot), the knee flexion stays, only the KNEE swings about the hip -> ankle line, towards a pole in front of the pelvis
(POLE_OUT deg outward), so that it points at most LIM deg away from that pole.  The swing angle is smoothed in time (no pops) and is
zero wherever the knee was already inside the limit.  Only the UpLeg tracks are rewritten (the foot rides with the shin;
Leg / Foot untouched).  Idempotent (a second run finds nothing over the limit).
run:  python3 tools/blender/soldiers/mount_kneefix.py [--glb path] [--dry] [clip ...]     then mount_check.py"""
import os, sys, json, struct
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np

LIM, POLE_OUT, SIGMA, MIN_BEND, SLEW = 40.0, 18.0, 2.5, 0.035, 3.0


def qmul(a, b):
    x1, y1, z1, w1 = np.moveaxis(a, -1, 0); x2, y2, z2, w2 = np.moveaxis(b, -1, 0)
    return np.stack([w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2, w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
                     w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2, w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2], -1)


def qinv(q):
    return q * np.array([-1, -1, -1, 1.0])


def qrot(q, v):
    u = q[..., :3]; w = q[..., 3:4]; t = 2 * np.cross(u, v); return v + w * t + np.cross(u, t)


def qaxis(ax, ang):
    return np.concatenate([ax * np.sin(ang / 2)[..., None], np.cos(ang / 2)[..., None]], -1)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def main():
    args = sys.argv[1:]
    glb = os.path.join(HERE, '../../../assets/soldiers/soldier_anims.glb')
    dry = '--dry' in args
    if dry: args.remove('--dry')
    if '--glb' in args:
        i = args.index('--glb'); glb = args[i + 1]; del args[i:i + 2]
    raw = bytearray(open(glb, 'rb').read())
    n = struct.unpack('<I', raw[12:16])[0]
    g = json.loads(raw[20:20 + n]); bin0 = 20 + n + 8
    nodes = g['nodes']; idx = {x.get('name'): i for i, x in enumerate(nodes)}
    for nm in ('LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'Hips'):
        assert not nodes[idx[nm]].get('rotation'), 'expects identity rest rotations'
    T = lambda nm: np.array(nodes[idx[nm]]['translation'], float)
    use = {}
    for a in g['animations']:
        for s in a['samplers']: use[s['output']] = use.get(s['output'], 0) + 1

    def view(ai):
        acc = g['accessors'][ai]; bv = g['bufferViews'][acc['bufferView']]
        assert acc['componentType'] == 5126 and not bv.get('byteStride')
        o = bin0 + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
        k = {'VEC4': 4, 'VEC3': 3, 'SCALAR': 1}[acc['type']]
        return o, acc['count'], k

    names = args or [a['name'] for a in g['animations'] if a['name'].startswith('mount_')]
    for an in g['animations']:
        if an['name'] not in names: continue
        ch = {(nodes[c['target']['node']].get('name'), c['target']['path']): c for c in an['channels']}
        rep = []
        for side, sg in (('Left', 1.0), ('Right', -1.0)):
            cu, cl, cf = ch[(side + 'UpLeg', 'rotation')], ch[(side + 'Leg', 'rotation')], ch[(side + 'Foot', 'rotation')]
            ou, F, _ = view(an['samplers'][cu['sampler']]['output']); ol, _, _ = view(an['samplers'][cl['sampler']]['output'])
            of, Ff, _ = view(an['samplers'][cf['sampler']]['output'])
            assert Ff == F and use[an['samplers'][cu['sampler']]['output']] == 1 and use[an['samplers'][cf['sampler']]['output']] == 1
            qu = np.frombuffer(bytes(raw[ou:ou + F * 16]), '<f4').reshape(F, 4).astype(float)
            ql = np.frombuffer(bytes(raw[ol:ol + F * 16]), '<f4').reshape(F, 4).astype(float)
            qf = np.frombuffer(bytes(raw[of:of + F * 16]), '<f4').reshape(F, 4).astype(float)
            # hips frame (UpLeg's parent): hip, knee, ankle
            H = T(side + 'UpLeg'); K = H + qrot(qu, T(side + 'Leg')); A = K + qrot(qmul(qu, ql), T(side + 'Foot'))
            ax = unit(A - H)
            d = K - (H + ax * ((K - H) * ax).sum(1, keepdims=True)); bend = np.linalg.norm(d, axis=1); d = unit(d)
            po = np.radians(POLE_OUT); pole = np.array([sg * np.sin(po), 0.0, np.cos(po)])
            p = pole - ax * (ax @ pole)[:, None]; pn = np.linalg.norm(p, axis=1); p = unit(p)
            # signed angle from the pole to the knee about the hip -> ankle axis
            ang = np.arctan2((np.cross(p, d) * ax).sum(1), (p * d).sum(1))
            lim = np.radians(LIM)
            ss = lambda x, a, b: np.clip((x - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((x - a) / (b - a), 0, 1))
            wgt = ss(bend, 0.015, MIN_BEND + 0.02) * ss(pn, 0.2, 0.45)       # (fades out where the knee direction is undefined)
            ok = wgt > 0.5
            over = np.sign(ang) * np.maximum(np.abs(ang) - lim, 0.0)
            delta = -over * wgt
            # smooth in time (gaussian), unwrap first
            k = np.arange(-int(4 * SIGMA), int(4 * SIGMA) + 1); w = np.exp(-0.5 * (k / SIGMA) ** 2); w /= w.sum()
            pad = np.pad(delta, (len(k) // 2, len(k) // 2), mode='edge'); ds = np.convolve(pad, w, mode='valid')
            # never under-correct a frame that was over the limit, then a slew limit (SLEW deg / frame, both directions: no pops)
            ds = np.where(np.abs(delta) > np.abs(ds), delta, ds)
            sl = np.radians(SLEW)
            for _ in range(3):
                for i in range(1, F): ds[i] = np.clip(ds[i], ds[i - 1] - sl, ds[i - 1] + sl) if abs(ds[i]) < abs(ds[i - 1]) else ds[i]
                for i in range(F - 2, -1, -1): ds[i] = ds[i + 1] + np.clip(ds[i] - ds[i + 1], -sl, sl) if abs(ds[i]) < abs(ds[i + 1]) else ds[i]
            if not np.any(np.abs(ds) > 1e-4):
                continue
            R = qaxis(ax, ds)
            qu2 = qmul(R, qu)
            qf2 = qf   # (the foot rides with the shin: ankle angles exactly as authored)
            # check: ankle unchanged, foot pose in the hips frame unchanged
            K2 = H + qrot(qu2, T(side + 'Leg')); A2 = K2 + qrot(qmul(qu2, ql), T(side + 'Foot'))
            assert np.abs(A2 - A).max() < 1e-4, np.abs(A2 - A).max()
            d2 = unit(K2 - (H + ax * ((K2 - H) * ax).sum(1, keepdims=True)))
            ang2 = np.degrees(np.arctan2((np.cross(p, d2) * ax).sum(1), (p * d2).sum(1)))
            rep.append(f"{side}: knee off the pole max {np.degrees(np.abs(ang[ok])).max():.0f} -> {np.abs(ang2[ok]).max():.0f} deg, "
                       f"{int((np.abs(delta) > 0).sum())} frames over, swing max {np.degrees(np.abs(ds)).max():.0f} deg")
            if not dry:
                raw[ou:ou + F * 16] = qu2.astype('<f4').tobytes(); pass
        print(an['name'], '; '.join(rep) or '(inside the limit)')
    if not dry:
        open(glb, 'wb').write(raw); print('written', glb)


if __name__ == '__main__':
    main()
