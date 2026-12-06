"""Twist rebake (anim v15): no hand spinning round its forearm, and the arm twist helper tracks of EVERY clip in soldier_anims.glb
re-derived from the arm / hand rotations with the twist followed continuously and no fade.
Owner: 'arm sometimes twists fully around when gripping a gun'. The helpers (ArmTwist = -0.5 x upper-arm twist, ForeArmTwist =
0.5 x hand roll about the forearm, twist.py) were faded to zero between 100 and 180 deg because a rotation's twist is ill-defined
there (it flips sign through 180). But a hand supinated palm-up on a handguard / launcher grip IS ~150-180 deg from the palm-down
bind pose: with the helper faded out the forearm skin stayed unturned and the whole roll wrung at the wrist in one ring, and where
the roll crossed 180 between frames the helper flipped side (jumps of 270-350 deg measured). Now the twist is followed
continuously through the clip (the 360 deg branch chosen per frame, see below; arm within +-170 where possible), so the forearm
takes half the roll at its middle as a real forearm does; Elbow / ShoulderHelper (half rotations) re-derived alongside.
Hand spins: in some clips the hand ITSELF rolled right round between grips (atgm_pack*: -66 -> 178 -> 82 -> -32 -> 166 -> -89 deg in
a few frames; spreads of 380-745 deg over a clip): the hand's roll about the forearm is re-chosen per frame among its 360 deg
branches (the same hand orientation) by dynamic programming - continuous, inside +-150 deg where it can be - lightly smoothed, and
the hand rebuilt from its own swing + that roll. Held grips (slow, in range) come out unchanged; only the spins take the short way.
Idempotent. Usage: python3 twist_rebake.py [--dry]"""
import os, sys, json, struct
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import check_anims as CA
GLB = os.path.join(HERE, '../../../assets/soldiers/soldier_anims.glb')


def qmul(a, b):
    ax, ay, az, aw = np.moveaxis(a, -1, 0); bx, by, bz, bw = np.moveaxis(b, -1, 0)
    return np.stack([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz], -1)
def qinv(q): return q * np.array([-1, -1, -1, 1.0])
def qaa(ax, ang): ax = ax / np.linalg.norm(ax, axis=-1, keepdims=True); return np.concatenate([ax * np.sin(ang / 2)[..., None], np.cos(ang / 2)[..., None]], -1)
def half(q): q = np.where(q[..., 3:] < 0, -q, q).copy(); q[..., 3] += 1; return q / np.linalg.norm(q, axis=-1, keepdims=True)
def ang(a, b): return np.degrees(2 * np.arccos(np.clip(np.abs((a * b).sum(-1)), -1, 1)))


def branch(a, lim=np.radians(150)):
    """per-frame choice among a + 2 pi k (same rotation): continuous, inside +-lim where possible (DP), then lightly smoothed"""
    a = (a + np.pi) % (2 * np.pi) - np.pi; K = np.arange(-2, 3); V = a[:, None] + 2 * np.pi * K[None]; F = len(a)
    cost = (np.maximum(0, np.abs(V) - lim) / np.radians(15)) ** 2; dp = cost[0].copy(); back = np.zeros((F, len(K)), int)
    for f in range(1, F):
        c = dp[None, :] + ((V[f][:, None] - V[f - 1][None, :]) / np.radians(15)) ** 2; back[f] = c.argmin(1); dp = cost[f] + c.min(1)
    k = np.zeros(F, int); k[-1] = dp.argmin()
    for f in range(F - 1, 0, -1): k[f - 1] = back[f, k[f]]
    v = V[np.arange(F), k]
    if F > 4:   # smooth only where it moves fast (holds stay exact)
        w = np.exp(-0.5 * (np.arange(-4, 5) / 1.5) ** 2); w /= w.sum(); sm = np.convolve(np.pad(v, 4, mode='edge'), w, 'valid')
        fast = np.convolve(np.pad(np.abs(np.diff(v, prepend=v[0])) > np.radians(12), 3, mode='edge').astype(float), np.ones(7) / 7, 'valid') > 0
        v = np.where(fast, sm, v)
    return v


def twist_rad(q, ax): return 2 * np.arctan2(q[..., :3] @ ax, q[..., 3])


def main():
    dry = '--dry' in sys.argv
    raw = bytearray(open(GLB, 'rb').read()); n = struct.unpack('<I', raw[12:16])[0]; g = json.loads(raw[20:20 + n]); bin0 = 20 + n + 8
    G = CA.read_glb(GLB); M = CA.Model(G)
    use = {}
    for a in g['animations']:
        for s_ in a['samplers']: use[s_['output']] = use.get(s_['output'], 0) + 1
    worst = []; nput = 0; spun = []
    for an in g['animations']:
        name = an['name']; pose = M.pose(name); F = pose['F']; lq = pose['lq']
        chan = {g['nodes'][c['target']['node']]['name']: an['samplers'][c['sampler']]['output'] for c in an['channels'] if c['target']['path'] == 'rotation'}
        def put(nm, q):
            ai = chan.get(nm)
            if ai is None: return 0
            acc = g['accessors'][ai]; bv = g['bufferViews'][acc['bufferView']]
            if use[ai] != 1 or acc['count'] != F or acc['componentType'] != 5126 or bv.get('byteStride'): print('  skip shared / odd track', name, nm); return 0
            q = q.copy()
            for f in range(1, F):
                if (q[f] * q[f - 1]).sum() < 0: q[f] = -q[f]
            o = bin0 + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
            if not dry: raw[o:o + F * 16] = q.astype('<f4').tobytes()
            return 1
        for side in ('Left', 'Right'):
            A, Fo, H = (M.idx[side + b] for b in ('Arm', 'ForeArm', 'Hand'))
            u0 = M.T[Fo] / np.linalg.norm(M.T[Fo]); f0 = M.T[H] / np.linalg.norm(M.T[H])
            th0 = twist_rad(lq[:, H], f0); th = branch(th0)
            hq = qmul(qmul(lq[:, H], qinv(qaa(np.broadcast_to(f0, (F, 3)), th0))), qaa(np.broadcast_to(f0, (F, 3)), th))   # (own swing, new roll)
            moved = ang(hq, lq[:, H]).max()
            if moved > 1: nput += put(side + 'Hand', hq); spun.append((round(float(moved)), name, side))
            ta = branch(twist_rad(lq[:, A], u0), np.radians(170))
            at = qaa(np.broadcast_to(u0, (F, 3)), -0.5 * ta)
            nput += put(side + 'ArmTwist', at) + put(side + 'ForeArmTwist', qaa(np.broadcast_to(f0, (F, 3)), 0.5 * th))
            nput += put(side + 'ElbowHelper', half(lq[:, Fo])) + put(side + 'ShoulderHelper', half(qmul(lq[:, A], at)))
            worst.append((np.degrees(np.abs(th).max()), name, side))
    print('hands that spun, max change (deg):', sorted(spun, reverse=True)); worst.sort(reverse=True); print('largest hand rolls now carried by the forearm:', [(round(w), c, s) for w, c, s in worst[:8]])
    print(nput, 'helper tracks', 'checked' if dry else 'rewritten')
    if not dry: open(GLB, 'wb').write(raw); print('written', GLB)


if __name__ == '__main__':
    main()
