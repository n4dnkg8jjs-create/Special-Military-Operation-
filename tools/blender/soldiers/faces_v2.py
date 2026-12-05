"""Faces v2: the three head textures (skin_A / skin_B / skin_C) re-painted from the head GEOMETRY, then re-baked into the outfit
atlases the game draws (soldier_atlas_* - camo_tex.rebake). numpy / scipy / PIL only (the model cannot be rebuilt here).

Owner: 'eyebrows and facial features look sort of odd'. What was wrong: the brows were straight dark bars with jagged ends set
high on the forehead, the nose carried a red blob, the skin was an even orange, the mouth a faint line.
Every texel of a head texture gets its bind-pose 3-D point (the head triangles rasterised in their own UV space), and the features
are placed in 3-D from the eyeball meshes (centres) and the nose tip (front-most point on the mid-line under the eyes):
  - old brows taken out (dark texels in the brow zone filled from the skin round them)
  - brows: an arch from the nose bridge out past the eye corner, thick at the head, thin at the tail, hair strands along it
  - skin: less orange / saturated, the nose's red blob calmed, faint pores and blotches; darker eye sockets, upper-lid crease
  - lips: a little darker / redder with a soft mouth line; stubble (per head: light / medium / short beard) on jaw, chin and lip
Usage: python3 faces_v2.py <in.glb> <out.glb> [--preview dir]   (run on the git original: it reads the old head textures)"""
import os, sys, io, json, struct
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from camo_tex import accessor, rebake

BEARD = {'skin_A': 0.4, 'skin_B': 0.22, 'skin_C': 0.5}        # stubble strength per head


def vnoise3(P, cell, seed):
    """3-D value noise (trilinear, smooth-stepped) at points P (n, 3), feature size `cell` metres"""
    q = P / cell; i = np.floor(q).astype(np.int64); f = q - i; f = f * f * (3 - 2 * f)
    def h(ix, iy, iz):
        v = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791) ^ (seed * 2654435761)
        v = (v ^ (v >> 13)) * 1274126177; v = v ^ (v >> 16)
        return (v & 0xFFFF) / 65535.0
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (f[:, 0] if dx else 1 - f[:, 0]) * (f[:, 1] if dy else 1 - f[:, 1]) * (f[:, 2] if dz else 1 - f[:, 2])
                out = out + w * h(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz)
    return out


def sst(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def raster(J, B, prims, H, W):
    """bind-pose position + normal per texel of the prims' UV layout"""
    pos = np.full((H, W, 3), np.nan); nor = np.zeros((H, W, 3))
    for p in prims:
        P = accessor(J, B, p['attributes']['POSITION']); N = accessor(J, B, p['attributes']['NORMAL']); UV = accessor(J, B, p['attributes']['TEXCOORD_0'])
        idx = accessor(J, B, p['indices']).astype(int).reshape(-1, 3)
        for t in idx:
            a = UV[t] * [W, H]
            x0, y0 = np.floor(a.min(0) - 1).astype(int); x1, y1 = np.ceil(a.max(0) + 1).astype(int)
            x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, W - 1), min(y1, H - 1)
            if x1 < x0 or y1 < y0: continue
            yy, xx = np.mgrid[y0:y1 + 1, x0:x1 + 1]; px = np.stack([xx.ravel() + 0.5, yy.ravel() + 0.5], 1)
            e0, e1 = a[1] - a[0], a[2] - a[0]; den = e0[0] * e1[1] - e0[1] * e1[0]
            if abs(den) < 1e-9: continue
            d = px - a[0]; b1 = (d[:, 0] * e1[1] - d[:, 1] * e1[0]) / den; b2 = (e0[0] * d[:, 1] - e0[1] * d[:, 0]) / den; b0 = 1 - b1 - b2
            eps = 1.5 / max(np.sqrt(abs(den)), 1e-6)
            m = (b0 > -eps) & (b1 > -eps) & (b2 > -eps)
            if not m.any(): continue
            bb = np.stack([b0[m], b1[m], b2[m]], 1)
            pos[yy.ravel()[m], xx.ravel()[m]] = bb @ P[t]; nor[yy.ravel()[m], xx.ravel()[m]] = bb @ N[t]
    return pos, nor


def paint(old, pos, nor, eyes, name, P_head):
    img = old.astype(float).copy(); H, W = img.shape[:2]
    ok = ~np.isnan(pos[..., 0]); p = pos[ok]; n = nor[ok]; c = img[ok]
    eL, eR = eyes; ec = (eL + eR) / 2; ey = ec[1]; ez = max(eL[2], eR[2])
    # nose tip: front-most head vertex near the mid-line, 1.5-6 cm under the eyes
    sel = (np.abs(P_head[:, 0] - ec[0]) < 0.012) & (P_head[:, 1] < ey - 0.015) & (P_head[:, 1] > ey - 0.065)
    nt = P_head[sel][np.argmax(P_head[sel][:, 2])]
    x = p[:, 0] - ec[0]; ax = np.abs(x); y = p[:, 1]; z = p[:, 2]
    front = sst(-0.35, 0.2, n[:, 2])                                   # faces forward-ish
    lum = c @ [0.299, 0.587, 0.114]
    face = (y < ey + 0.045) & (z > ez - 0.045) & (ax < 0.07)
    hair = (lum < np.percentile(lum, 22)) & ~face                      # the dark buzz-cut cap (by place: the old brows are as dark)
    skin_med = np.median(c[(~hair) & (ax < 0.04) & (y < ey - 0.02) & (y > nt[1]) & (z > ez - 0.03)], 0)
    hair_col = np.median(c[hair], 0)
    # mouth: the darkest row of the old texture on the mid-line 1.5-4 cm under the nose tip
    ms = (ax < 0.012) & (y < nt[1] - 0.012) & (y > nt[1] - 0.045) & (z > nt[2] - 0.05)
    my = y[ms][np.argmin(lum[ms])] if ms.any() else nt[1] - 0.025
    print(f'  {name}: eyes y {ey:.3f} z {ez:.3f}  nose tip y {nt[1]:.3f} z {nt[2]:.3f}  mouth y {my:.3f}  skin {skin_med.round()} hair {hair_col.round()}')
    # 1. old brows out: dark texels in the brow band refilled from the skin round them
    zone = (y > ey + 0.004) & (y < ey + 0.042) & (ax < 0.065) & (front > 0.3) & ~hair
    dark = zone & (lum < (skin_med @ [0.299, 0.587, 0.114]) * 0.9)
    full = img.copy(); bad = np.zeros((H, W), bool); bad[np.where(ok)[0][dark], np.where(ok)[1][dark]] = True
    bad = ndi.binary_dilation(bad, iterations=3) & ok
    good = (ok & ~bad).astype(float)
    for k in range(3):
        num = ndi.gaussian_filter(full * good[..., None], (8, 8, 0)); den = ndi.gaussian_filter(good, 8)[..., None]
        full = np.where(bad[..., None], num / np.maximum(den, 1e-4), full)
    c = full[ok]
    # 2. skin tone: less orange and less saturated, the nose's red calmed, a little life (blotches, pores)
    L = (c @ [0.299, 0.587, 0.114])[:, None]
    red = (c[:, 0] - c[:, 1]) - np.median(c[~hair][:, 0] - c[~hair][:, 1])
    w = np.clip(red / 22, 0, 1) * 0.75 * sst(0.07, 0.035, np.linalg.norm(p - nt, axis=1))      # (toward the skin's own colour at that brightness, not grey)
    lm = skin_med @ [0.299, 0.587, 0.114]
    c = c + (skin_med[None] * (L / lm) - c) * w[:, None]
    c = L + (c - L) * 0.88
    c *= np.array([0.985, 1.0, 1.04])
    blot = vnoise3(p, 0.018, 3) - 0.5; pore = vnoise3(p, 0.0016, 4) - 0.5
    c *= (1 + 0.012 * blot + 0.03 * pore)[:, None]                  # (v3: blotches read as splotches at game size)
    c[:, 0] *= 1 + 0.03 * (vnoise3(p, 0.03, 5) - 0.5)
    sk = ~hair
    # 3. eye sockets: soft shadow round each eye, an upper-lid crease, a little darker under the eye
    for e in eyes:
        d2 = np.sqrt(((p[:, 0] - e[0]) / 1.25) ** 2 + (p[:, 1] - e[1]) ** 2)
        c *= (1 - 0.13 * sst(0.026, 0.012, d2) * sst(0.004, 0.011, d2) * front)[:, None]
        crease = np.exp(-((p[:, 1] - (e[1] + 0.0085 - 90 * (p[:, 0] - e[0]) ** 2)) / 0.0016) ** 2) * sst(0.019, 0.012, np.abs(p[:, 0] - e[0]))
        c *= (1 - 0.22 * crease * front)[:, None]
    # 4. brows (v3, from portrait references): they lie ON the brow ridge just over the eye, start above the inner eye corner,
    # are tallest at the head and taper to a thin tail that dips past the outer corner; edges soft (the upper one softer), density
    # even - the hair shows only as a faint grain along the brow (strand noise came out as splotches at game size)
    ridge = {}
    for s_ in (-1, 1):
        xs = np.arange(0.010, 0.064, 0.003); ry = []
        for xx in xs:
            m_ = (np.abs(s_ * (P_head[:, 0] - ec[0]) - xx) < 0.004) & (P_head[:, 1] > ey + 0.006) & (P_head[:, 1] < ey + 0.04) & (P_head[:, 2] > ez - 0.035)
            ry.append(P_head[m_][np.argmax(P_head[m_][:, 2]), 1] if m_.sum() > 2 else np.nan)
        ry = np.array(ry); ok_ = ~np.isnan(ry); ry = np.interp(xs, xs[ok_], ry[ok_]) if ok_.any() else np.full(len(xs), ey + 0.016)
        ridge[s_] = (xs, ndi.gaussian_filter1d(ry, 1.5))
    print('    brow ridge above the eye centre (mm):', np.round((ridge[1][1] - ey) * 1000, 1)[::3])
    for s_ in (-1, 1):
        u = (s_ * x - 0.012) / 0.050
        uc = np.clip(u, 0, 1)
        shift = np.clip(np.interp(s_ * x, *ridge[s_]) - (ey + 0.016), -0.003, 0.003)
        lo = ey + 0.0100 + 0.0042 * np.sin(np.pi * np.clip(uc / 1.25, 0, 1)) - 0.0030 * sst(0.7, 1.0, uc) + shift
        hi = ey + 0.0205 + 0.0012 * np.sin(np.pi * np.clip(uc / 1.2, 0, 1)) - 0.0085 * sst(0.45, 1.0, uc) + shift
        inside = sst(lo - 0.0006, lo + 0.0006, y) * sst(hi + 0.0016, hi - 0.0012, y)
        ends = sst(-0.04, 0.10, u) * sst(1.04, 0.92, u)
        dens = 0.62 + 0.22 * sst(0.0, 0.25, u) - 0.12 * sst(0.75, 1.0, u)
        grain = 1 + 0.12 * (vnoise3(np.stack([uc * 0.012, (y - lo) * 1.0, z * 0.2], 1), 0.0004, 6 + s_) - 0.5)
        a = np.clip(inside * ends * dens * grain, 0, 0.85) * (front > 0.25) * sk
        c = c + (hair_col * 0.72 - c) * a[:, None]
    # 5. lips + mouth line
    lip = sst(0.026, 0.017, ax) * (np.exp(-((y - (my + 0.0035)) / 0.0035) ** 2) + np.exp(-((y - (my - 0.0055)) / 0.0045) ** 2)) * front
    c *= (1 - np.clip(lip, 0, 1)[:, None] * np.array([0.03, 0.13, 0.12]))
    mline = np.exp(-((y - my) / 0.0011) ** 2) * sst(0.027, 0.018, ax) * front
    c *= (1 - 0.35 * mline)[:, None]
    # 6. stubble: jaw, chin, upper lip and the lower cheeks; none on the lips, fading up the cheek toward the ear
    bs = BEARD.get(name, 0.3)
    cheek = sst(ey - 0.038, ey - 0.058, y) * sst(0.085, 0.07, ax)
    moust = 0.6 * sst(nt[1] - 0.004, nt[1] - 0.017, y) * sst(my + 0.001, my + 0.006, y) * sst(0.036, 0.016, ax)
    chin = sst(my - 0.008, my - 0.014, y)
    under = sst(ey - 0.165, ey - 0.14, y)                               # (stops under the jaw, not down the neck)
    bm = np.clip(cheek * np.maximum(chin, 0.0) + moust + cheek * sst(0.026, 0.035, ax) * sst(my + 0.01, my - 0.005, y), 0, 1) * under * (1 - np.clip(lip * 1.4, 0, 1))
    grain = 1 + 0.15 * (vnoise3(p, 0.0005, 9) - 0.5)                  # (v3: an even shadow of the hair under the skin, faint grain)
    a = bm * bs * grain * sk
    tint = c * np.array([0.6, 0.62, 0.66]) * 0.55 + hair_col * 0.45
    c = c + (tint - c) * np.clip(a, 0, 0.8)[:, None]
    out = full; out[ok] = c
    return np.clip(out, 0, 255)


def main():
    a = sys.argv[1:]; src, dst = a[0], a[1]; prev = a[a.index('--preview') + 1] if '--preview' in a else None
    d = open(src, 'rb').read(); jl = struct.unpack('<I', d[12:16])[0]; J = json.loads(d[20:20 + jl]); B = d[20 + jl + 8:]
    mats = [m['name'] for m in J['materials']]
    def image_of(mat):
        m = J['materials'][mats.index(mat)]; t = J['textures'][m['pbrMetallicRoughness']['baseColorTexture']['index']]
        return t.get('source', t.get('extensions', {}).get('EXT_texture_webp', {}).get('source'))
    def old(i):
        bv = J['bufferViews'][J['images'][i]['bufferView']]; o = bv.get('byteOffset', 0)
        return np.asarray(Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB'))
    new = {}; srcimg = {}
    for sk in ('skin_A', 'skin_B', 'skin_C'):
        mesh = next(m for m in J['meshes'] if m['name'] == 'body_' + sk[-1])
        prims = [p for p in mesh['primitives'] if mats[p['material']] == sk]
        eyes = [accessor(J, B, p['attributes']['POSITION']) for p in mesh['primitives'] if mats[p['material']] == 'eye']
        eyes = sorted([e.mean(0) for e in eyes], key=lambda v: v[0])
        i = image_of(sk); o = old(i); H, W = o.shape[:2]
        pos, nor = raster(J, B, prims, H, W)
        Ph = np.concatenate([accessor(J, B, p['attributes']['POSITION']) for p in prims])
        new[i] = paint(o, pos, nor, eyes, sk, Ph); srcimg[sk] = ndi.gaussian_filter(new[i], (1.0, 1.0, 0))   # (atlas holds the face at half size: prefiltered, no aliasing)
    # eyes (v3): the sclera was paper white - in a face it is an off-white a step darker than the skin's highlights, warm, and the
    # iris edge soft
    i = image_of('eye'); e = old(i).astype(float); lum = e @ [0.299, 0.587, 0.114]
    scl = sst(150, 200, lum)[..., None]
    e = e * (1 - scl) + e * scl * np.array([0.80, 0.76, 0.72])
    new[i] = ndi.gaussian_filter(e, (0.6, 0.6, 0)); srcimg['eye'] = new[i]
    for am in [m for m in mats if m.startswith('soldier_atlas')]:
        i = image_of(am); new[i] = rebake(J, B, old(i), am, srcimg)
    data = {}
    for i, img in new.items():
        im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
        if prev: os.makedirs(prev, exist_ok=True); im.save(os.path.join(prev, f'image_{i}.png'))
        buf = io.BytesIO(); im.save(buf, 'WEBP', quality=90, method=6); data[J['images'][i]['bufferView']] = buf.getvalue()
    out = bytearray()
    for k, bv in enumerate(J['bufferViews']):
        o = bv.get('byteOffset', 0); chunk = data.get(k, B[o:o + bv['byteLength']])
        while len(out) % 4: out += b'\0'
        bv['byteOffset'] = len(out); bv['byteLength'] = len(chunk); out += chunk
    while len(out) % 4: out += b'\0'
    J['buffers'][0]['byteLength'] = len(out)
    js = json.dumps(J, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
    open(dst, 'wb').write(b'glTF' + struct.pack('<II', 2, 12 + 8 + len(js) + 8 + len(out)) + struct.pack('<I', len(js)) + b'JSON' + js + struct.pack('<I', len(out)) + b'BIN\0' + bytes(out))
    print('written', dst)


if __name__ == '__main__':
    main()
