"""Boot shade: the boot shaft hidden inside the trouser cuff is darkened (vertex colour = the AO channel the atlas materials multiply).
Owner: 'the invisible legs are still visible sometimes by the boots'. hem_fix.py stretched the upper boot up inside the bloused cuff
(so one never looks through the gap) - but that shaft is a smooth, evenly lit tan tube: when a leg swings back or the man is seen
from low / behind, the look up under the hem finds it and it reads as a bare leg. Inside a trouser leg it is in deep shadow, so:
per leg, the hem height is found per direction round the shin (36 sectors, lowest trouser vertex), and every boot vertex above
its sector's hem fades to SHADE over RAMP (the part of the boot seen from outside, below the hem, is untouched).
Boot = vertices on the boot's UV island below 0.4 m (the boot texture is one flat colour patch per atlas). Applied to every mesh
with boots (combo_*, assault_ / crew_ combos, LOD1s, boots, boots_LOD1 vs the body_* trousers). 
First, in the outfits: where the boot top is not OVER above the hem (the simplified LOD1 boots stop up to 11 cm UNDER it on some
sides - a ring of air round the shin one sees through at mid range), the boot above Y0 is stretched up per direction round the
shin (positions patched, LOD1 outfits only - the full-detail ones have no gap since hem_fix.py). Run it ONCE (a re-run nudges the
stretch a little further).
Usage: python3 boot_shade.py <glb> [<glb> ...]"""
import os, sys, re, json, struct
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from skinpose import SkinGLB
from camo_tex import accessor

SHADE, LIFT, RAMP, NS = 0.16, 0.004, 0.022, 36
Y0, OVER, NA = 0.13, 0.045, 24          # stretch: boot above Y0 raised so its top is OVER above the hem all round (NA sectors)


def legs(P, boot, trou):
    for sd in (-1, 1):
        b = boot & (np.sign(P[:, 0]) == sd); t = trou & (np.sign(P[:, 0]) == sd)
        if b.sum() < 20 or t.sum() < 20: continue
        c = P[b & (P[:, 1] > 0.15)][:, [0, 2]].mean(0)
        t = t & (np.linalg.norm(P[:, [0, 2]] - c, axis=1) < 0.13)
        yield b, t, c


def circ(v):
    """fill empty sectors from neighbours, then a light circular smoothing"""
    ok = np.isfinite(v); x = np.arange(len(v))
    v = np.interp(x, np.r_[x[ok] - len(v), x[ok], x[ok] + len(v)], np.r_[v[ok], v[ok], v[ok]])
    return v


def stretch(P, boot, trou):
    """LOD1 (simplified) boots stop up to 11 cm under the hem on some sides: a ring of air one sees through. Raise the upper boot."""
    Q = P.copy()
    for b, t, c in legs(P, boot, trou):
        a = lambda m: (np.arctan2(P[m, 2] - c[1], P[m, 0] - c[0]) + np.pi) / (2 * np.pi) * NA
        top = np.full(NA, -np.inf); hem = np.full(NA, np.inf)
        np.maximum.at(top, a(b).astype(int) % NA, P[b, 1]); np.minimum.at(hem, a(t).astype(int) % NA, P[t, 1])
        top[~np.isfinite(top)] = np.nan; hem[~np.isfinite(hem)] = np.nan
        top = circ(top)
        hem = circ(hem)
        hem = np.minimum(hem, np.minimum(np.roll(hem, 1), np.roll(hem, -1)))
        lift = np.maximum(0, hem + OVER - top)                               # (how far the boot top falls short, per sector)
        lift = np.maximum(lift, np.maximum(np.roll(lift, 1), np.roll(lift, -1)))
        up = b & (P[:, 1] > Y0); ang = a(up); cen = np.arange(NA) + 0.5
        L = np.interp(ang, cen, lift, period=NA); H = np.interp(ang, cen, hem, period=NA); T = np.interp(ang, cen, top, period=NA)
        w = np.clip((P[up, 1] - Y0) / np.maximum(T - Y0, 0.02), 0, 1)       # (ankle stays, the rim rises by the full lift)
        Q[up, 1] = np.minimum(P[up, 1] + L * w, np.maximum(P[up, 1], H + OVER))   # (never above the cuff's hidden band)
    return Q


def shade(P, boot, trou):
    k = np.ones(len(P))
    for b, t, c in legs(P, boot, trou):
        sec = ((np.arctan2(P[:, 2] - c[1], P[:, 0] - c[0]) + np.pi) / (2 * np.pi) * NS).astype(int) % NS
        hem = np.full(NS, np.inf)
        np.minimum.at(hem, sec[t], P[t, 1])
        for i in np.where(~np.isfinite(hem))[0]: hem[i] = np.min(hem[np.isfinite(hem)])
        hs = np.minimum(np.minimum(hem, np.roll(hem, 1)), np.roll(hem, -1))           # (a ring of neighbours: no lit sliver at a sector edge)
        u = (P[b, 1] - hs[sec[b]] - LIFT) / RAMP
        k[b] = 1 - (1 - SHADE) * np.clip(u, 0, 1)
    return k


def main():
    for path in sys.argv[1:]:
        S = SkinGLB(path); J, B = S.J, S.B; raw = bytearray(open(path, 'rb').read()); jl = struct.unpack('<I', raw[12:16])[0]; boff = 20 + jl + 8
        bk = set(map(tuple, np.round(np.concatenate([S.prim(p)[0] for n in ('boots', 'boots_LOD1') if n in S.meshes for p in S.meshes[n]['primitives']]), 4)))
        done = set()
        for nm, me in S.meshes.items():
            if not re.match(r'^((assault_|crew_)?combo_\d+|boots)(_LOD1)?$', nm): continue
            for p in me['primitives']:
                A = p['attributes']
                if 'COLOR_0' not in A or A['COLOR_0'] in done: continue
                done.add(A['COLOR_0'])
                P = accessor(J, B, A['POSITION']); uv = accessor(J, B, A['TEXCOORD_0'])
                isb = np.array([k in bk for k in map(tuple, np.round(P, 4))])
                if nm.startswith('boots'):
                    boot = np.ones(len(P), bool)
                    lod = nm[5:]; tp = np.concatenate([accessor(J, B, q['attributes']['POSITION']) for n2 in S.meshes if re.match(r'^body_[A-Z]' + lod + '$', n2) for q in S.meshes[n2]['primitives']])
                    k = shade(np.concatenate([P, tp]), np.r_[boot, np.zeros(len(tp), bool)], np.r_[np.zeros(len(P), bool), tp[:, 1] < 0.45])[:len(P)]
                else:
                    if isb.sum() < 40: continue
                    lo, hi = uv[isb].min(0) - 1e-3, uv[isb].max(0) + 1e-3
                    boot = (uv >= lo).all(1) & (uv <= hi).all(1) & (P[:, 1] < 0.4)
                    trou = ~boot & (P[:, 1] < 0.45)
                    Q = stretch(P, boot, trou) if nm.endswith('_LOD1') else P; mv = np.abs(Q - P).max(1) > 1e-6   # (full detail: no gap - hem_fix.py)
                    if mv.any():
                        a = J['accessors'][A['POSITION']]; bv = J['bufferViews'][a['bufferView']]; st = bv.get('byteStride', 0) or 12
                        arr = np.ndarray((a['count'], 3), '<f4', raw, boff + bv.get('byteOffset', 0) + a.get('byteOffset', 0), (st, 4))
                        arr[:] = Q.astype('<f4'); a['min'] = Q.min(0).tolist(); a['max'] = Q.max(0).tolist(); P = Q
                        print(f'  {nm}: {int(mv.sum())} boot vertices raised inside the cuff')
                    k = shade(P, boot, trou)
                a = J['accessors'][A['COLOR_0']]; bv = J['bufferViews'][a['bufferView']]
                n = 3 if a['type'] == 'VEC3' else 4; ct = {5121: np.uint8, 5123: np.uint16, 5126: np.float32}[a['componentType']]
                sz = np.dtype(ct).itemsize; st = bv.get('byteStride', 0) or n * sz; o = boff + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
                arr = np.ndarray((a['count'], 3), ct, raw, o, (st, sz))
                mx = 1.0 if ct is np.float32 else float(np.iinfo(ct).max)
                new = np.minimum(arr.astype(float), np.round(k[:, None] * mx)).astype(ct); arr[:] = new
                print(f'  {nm}: {int((k < 0.99).sum())}/{int(boot.sum())} boot vertices shaded')
        js = json.dumps(J, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4); binb = bytes(raw[boff:])
        out = b'glTF' + struct.pack('<II', 2, 12 + 8 + len(js) + 8 + len(binb)) + struct.pack('<I', len(js)) + b'JSON' + js + struct.pack('<I', len(binb)) + b'BIN\0' + binb
        open(path, 'wb').write(out); print('written', path)


if __name__ == '__main__':
    main()
