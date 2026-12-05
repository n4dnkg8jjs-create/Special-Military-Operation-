"""Limp v2: limp_walk re-made from walk_rifle (numpy only, no Blender / body.pkl) and written into the shipped soldier_anims.glb.

The old limp_walk (CMU 77_19) was a deep crouched hobble with the rifle hanging - read in game as a hop. This one keeps the tactical
walk's upper body and rifle at low ready and gives the legs an antalgic gait (hurt RIGHT leg, like the old clip):
  - the hurt leg's stance is short (38 % of the cycle instead of ~50 %), the good leg carries the body longer
  - the hurt knee stays stiff (55 % of the walk's flexion); the pelvis hitches up on the hurt side while it swings and the leg
    swings out a little (circumduction) so the stiff foot clears the ground
  - the trunk dips over the hurt leg while it bears weight; strides 20 % shorter, cycle 30 % longer (~0.9 m/s)
  - per frame the hips are raised / lowered so the lowest sole sits where the walk's does (no sinking, no hovering)
Usage: python3 limp_from_walk.py [--dry] [--glb path]   (appends new accessors; the old limp data stays orphaned in the bin)
"""
import os, sys, json, struct
import numpy as np
import check_anims as CA
from qmath import qmul, qinv, qrot, qaxis, qslerp, qnorm

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '../../../assets/soldiers/soldier_anims.glb')
P = dict(stance=0.34, knee=0.45, kneeSwing=1.0, stride=1.0, stretch=1.6, hike=np.radians(7), out=np.radians(10), lean=np.radians(9), dip=0.022)


def fk(M, lq, lt):
    F = lq.shape[0]; gq = np.zeros_like(lq); gp = np.zeros_like(lt)
    for i in range(M.n):
        p = M.parent[i]
        if p < 0: gq[:, i] = lq[:, i]; gp[:, i] = lt[:, i]
        else: gq[:, i] = qmul(gq[:, p], lq[:, i]); gp[:, i] = gp[:, p] + qrot(gq[:, p], lt[:, i])
    return gq, gp


def sample(arr, ph):
    """cyclic sample of per-frame data (last frame == first) at phases ph in [0, 1)"""
    n = arr.shape[0] - 1; x = (ph % 1.0) * n; i = np.floor(x).astype(int); f = x - i
    a, b = arr[i], arr[(i + 1) % (n + 1)]
    if arr.shape[-1] == 4: return qslerp(a, b, f.reshape((-1,) + (1,) * (arr.ndim - 2)))
    return a + (b - a) * f[(...,) + (None,) * (arr.ndim - 1)]


def win(x, a, b):
    """smooth bump 0..1..0 over [a, b] (phase), zero outside"""
    u = np.clip((x - a) / (b - a), 0, 1)
    return np.where((x >= a) & (x <= b), np.sin(np.pi * u) ** 2, 0.0)


def main():
    args = sys.argv[1:]; dry = '--dry' in args
    glb = args[args.index('--glb') + 1] if '--glb' in args else GLB
    G = CA.read_glb(glb); M = CA.Model(G); I = M.idx
    src = M.pose('walk_rifle'); F0 = src['F']
    lt0 = np.tile(M.T, (F0, 1, 1))
    for (nd, path), v in G['anims']['walk_rifle']['ch'].items():
        if path == 'translation': lt0[:, nd] = v
    # right heel strike = right foot furthest forward (in place: a planted foot slides back)
    # heel strike = the first frame a foot's sole is down on the ground after its swing (furthest forward came a few frames early)
    n0 = F0 - 1
    def strike(side):
        y = src['gp'][:-1][:, [I[side + 'Foot'], I[side + 'ToeBase']], 1].min(1); gnd = y.min(); down = y < gnd + 0.012
        return next(f for f in range(n0) if down[f] and not down[f - 1])
    fR = strike('Right'); fL = strike('Left')
    phL = ((fL - fR) % n0) / n0                    # left heel strike, in the source's phase from the right one
    print('source: right strike f%d, left strike f%d -> left at phase %.2f' % (fR, fL, phL))
    F2 = int(round(n0 * P['stretch'])) + 1; ph2 = np.arange(F2) / (F2 - 1)
    # phase warp: output [0, stance) <- source [0, phL) (hurt-leg stance), output [stance, 1) <- source [phL, 1)
    s = P['stance']
    phs = np.where(ph2 < s, ph2 / s * phL, phL + (ph2 - s) / (1 - s) * (1 - phL))
    phs = (phs + fR / n0) % 1.0                     # source phases (frame 0 of the output = right heel strike)
    lq = sample(src['lq'], phs); lt = sample(lt0, phs)
    lq[-1] = lq[0]; lt[-1] = lt[0]
    _, gp_ref = fk(M, lq, lt)                       # the warped walk: its sole heights are the target
    soles = [I[n] for n in ('LeftFoot', 'LeftToeBase', 'RightFoot', 'RightToeBase')]
    ref_low = gp_ref[:, soles, 1].min(1)
    # strides shorter: both thighs swing about their cycle mean
    for b in ('LeftUpLeg', 'RightUpLeg'):
        q = lq[:, I[b]]; m = qnorm((q * np.sign(np.sum(q * q[0], -1, keepdims=True))).mean(0))
        lq[:, I[b]] = qslerp(np.tile(m, (F2, 1)), q, P['stride'])
    # stiff hurt knee (rest = identity)
    ident = np.tile([0, 0, 0, 1.0], (F2, 1))
    kk = P['knee'] + (P['kneeSwing'] - P['knee']) * win(ph2, s - 0.04, 1.04)   # (stiff while it bears weight, bends more to swing through)
    lq[:, I['RightLeg']] = qslerp(ident, lq[:, I['RightLeg']], kk)
    # pelvis hitch on the hurt side while it swings + trunk dip over it while it bears weight; the spine keeps the chest level
    swing = win(ph2, s, 1.0); stance = win(ph2, 0.0, s)
    fwd = np.array([0, 0, 1.0])
    gq, _ = fk(M, lq, lt)
    # sign: which roll raises the right hip? test with a small roll
    test = lq.copy(); test[:, I['Hips']] = qmul(qaxis(fwd, 0.1), lq[:, I['Hips']]); _, gpt = fk(M, test, lt)
    sgn = 1.0 if gpt[0, I['RightUpLeg'], 1] > gp_ref[0, I['RightUpLeg'], 1] else -1.0
    roll = sgn * P['hike'] * swing
    spine_g0 = gq[:, I['LowerBack']].copy(); PAR = lambda b: M.parent[I[b]]
    lq[:, I['Hips']] = qmul(qaxis(fwd, roll), lq[:, I['Hips']])
    lean = sgn * P['lean'] * stance               # trunk over the hurt (right) leg: the same roll sense as raising... see below
    gq, _ = fk(M, lq, lt)
    want = qmul(qaxis(fwd, -lean), spine_g0)      # chest: level again, plus the dip toward the hurt side while it bears weight
    lq[:, I['LowerBack']] = qmul(qinv(gq[:, PAR('LowerBack')]), want)
    # circumduction: the hurt leg's thigh rotated outward (foot to his right) during its swing
    gq, gp = fk(M, lq, lt)
    tl = qmul(qaxis(fwd, -sgn * P['out'] * swing), gq[:, I['RightUpLeg']])
    lq[:, I['RightUpLeg']] = qmul(qinv(gq[:, PAR('RightUpLeg')]), tl)
    # hips height: lowest sole where the walk has it, + a dip while the stiff leg bears weight
    gq, gp = fk(M, lq, lt)
    # (the planted foot's sole - right during its short stance, left after - not the lowest sole: the stiff swinging foot must
    # not lift the whole body off the planted one)
    RS, LS = [I['RightFoot'], I['RightToeBase']], [I['LeftFoot'], I['LeftToeBase']]
    low = gp[:, soles, 1].min(1); ref = ref_low   # (the knee stiff only while it bears weight: the lowest sole is the planted one - he rises over the straight leg)
    lt[:, I['Hips'], 1] += (ref - low) - P['dip'] * stance
    lt[-1] = lt[0]
    gq, gp = fk(M, lq, lt)
    clr = gp[:, [I['RightToeBase'], I['RightFoot']], 1].min(1)
    sw = ph2 > s + 0.08
    print('lowest planted-foot sole vs walk ground: %.3f..%.3f' % ((np.minimum(gp[:, RS, 1].min(1), gp[:, LS, 1].min(1)) - ref)[:].min(), (np.where(ph2 < s, gp[:, RS, 1].min(1), gp[:, LS, 1].min(1)) - ref).max()))
    print('hurt foot over ground in its swing: min %.3f m' % (gp[sw, :, 1][:, RS].min() - ref[sw].min()))
    print('hurt-foot lowest point during its swing: %.3f m (walk: %.3f)' % (clr[ph2 > s + 0.1][:-3].min(), gp_ref[ph2 > s + 0.1, I['RightToeBase'], 1][:-3].min()))
    print('hips y %.3f..%.3f (walk %.3f..%.3f)' % (gp[:, I['Hips'], 1].min(), gp[:, I['Hips'], 1].max(), gp_ref[:, I['Hips'], 1].min(), gp_ref[:, I['Hips'], 1].max()))
    # ---- write: new accessors for every channel of limp_walk (times + outputs), appended to the bin
    raw = bytearray(open(glb, 'rb').read())
    n = struct.unpack('<I', raw[12:16])[0]; g = json.loads(raw[20:20 + n]); bl = struct.unpack('<I', raw[20 + n:24 + n])[0]
    binb = bytearray(raw[28 + n:28 + n + bl])
    def add(arr, typ):
        nonlocal binb
        while len(binb) % 4: binb.append(0)
        a = np.ascontiguousarray(arr, '<f4'); o = len(binb); binb += a.tobytes()
        g['bufferViews'].append(dict(buffer=0, byteOffset=o, byteLength=a.nbytes))
        acc = dict(bufferView=len(g['bufferViews']) - 1, componentType=5126, count=a.shape[0], type=typ)
        if typ == 'SCALAR': acc['min'] = [float(a.min())]; acc['max'] = [float(a.max())]
        g['accessors'].append(acc); return len(g['accessors']) - 1
    an = next(a for a in g['animations'] if a['name'] == 'limp_walk')
    T = add(np.arange(F2, dtype=np.float64) / 30.0, 'SCALAR')
    for c in an['channels']:
        nd, path = c['target']['node'], c['target']['path']; sm = an['samplers'][c['sampler']]
        sm['input'] = T
        sm['output'] = add(lq[:, nd] if path == 'rotation' else lt[:, nd], 'VEC4' if path == 'rotation' else 'VEC3')
    g['buffers'][0]['byteLength'] = len(binb)
    js = json.dumps(g, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    while len(binb) % 4: binb.append(0)
    out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(binb), 0x004E4942) + bytes(binb)
    dur = (F2 - 1) / 30.0; speed = 1.466 * P['stride'] / P['stretch']
    print('limp_walk: %d frames, %.3f s, ~%.2f m/s' % (F2, dur, speed))
    if dry: return
    open(glb, 'wb').write(out)
    mp = os.path.join(os.path.dirname(glb), 'manifest.json'); man = json.load(open(mp))
    c = man['soldier_anims']['clips']['limp_walk']
    c.update(duration_s=round(dur, 3), frames=F2, ground_speed_mps=round(speed, 3),
             notes='limp v2 (limp_from_walk.py): walk_rifle with an antalgic gait - short stiff stance on the hurt right leg, pelvis hitch + '
                   'circumduction on its swing, trunk dip over it, strides 0.8, cycle x1.3; soles kept on the walk\'s ground line')
    json.dump(man, open(mp, 'w'), indent=1)
    print('written', glb, 'and manifest')


if __name__ == '__main__':
    main()
