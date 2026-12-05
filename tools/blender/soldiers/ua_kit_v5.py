"""UA kit v5: MultiCam uniforms and helmet covers, patched into the shipped soldier_ua.glb (numpy / scipy / PIL; uses camo_tex.py).

Owner: Ukrainian gear 'looks so basic, made out of basic squares, a lot of artifacting'. In the game the outfits are drawn from one
2048 px atlas per faction, i.e. ~3-4 mm of cloth per texel: the MM-14 'pixel' camouflage (5 mm squares) cannot be shown at that
density - it came out as blocky, aliased squares on the two main uniforms, and the MM-14 helmet cover was drawn with 2 cm blocks.
References (47th Mechanized Brigade, Robotyne / Avdiivka 2023, Wikimedia Commons: 'Soldiers 47th ombr training', 'UA 47th bde
Panthera T6', 'Soldiers of the Ukrainian 47th Mechanized Brigade in combat, 2023'): MultiCam jackets and trousers, MultiCam helmet
covers on high-cut helmets, coyote / MultiCam carriers. So:
  - mm14_camo (body_A / body_B outfits) -> MultiCam, with the garment's broad baked shading kept (taken from the image as it was
    before camo_tex.py, i.e. git d6a0654^, so the old pattern does not ghost through)
  - the third outfit keeps its MultiCam jacket over MM-14 trousers (a common 2023 mix)
  - hg_ua helmet covers: the four cloth bands (the MM-14 one and three old tan 'MultiCam' ones) -> MultiCam, one seed each
  - the outfit atlases (soldier_atlas_ua / _crew_ua) re-baked from the new images (camo_tex.rebake)
Usage: python3 ua_kit_v5.py <in.glb> <out.glb> <pre-camo.glb> [--preview dir]"""
import os, sys, io, json, struct
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from camo_tex import multicam, shading, rebake

BANDS = [(0, 345), (688, 1036), (1036, 1376), (1718, 2066)]          # hg_ua rows of the cloth covers (1024 x 2560 image)


def load(path):
    d = open(path, 'rb').read(); jl = struct.unpack('<I', d[12:16])[0]; return json.loads(d[20:20 + jl]), d[20 + jl + 8:]


def main():
    a = sys.argv[1:]; src, dst, pre = a[0], a[1], a[2]; prev = a[a.index('--preview') + 1] if '--preview' in a else None
    J, B = load(src); J0, B0 = load(pre); mats = [m['name'] for m in J['materials']]
    def image_of(J, mat):
        m = next(x for x in J['materials'] if x['name'] == mat); t = J['textures'][m['pbrMetallicRoughness']['baseColorTexture']['index']]
        return t.get('source', t.get('extensions', {}).get('EXT_texture_webp', {}).get('source'))
    def img(J, B, i):
        bv = J['bufferViews'][J['images'][i]['bufferView']]; o = bv.get('byteOffset', 0)
        return np.asarray(Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB')).astype(float)
    new = {}
    i = image_of(J, 'mm14_camo'); o0 = img(J0, B0, image_of(J0, 'mm14_camo'))
    mc = multicam(o0.shape[0], seed=41) * shading(o0)
    cur = img(J, B, i); bg = (cur @ [0.299, 0.587, 0.114]); bgv = np.bincount(bg.astype(int).ravel()).argmax()
    isl = ndi.binary_dilation(np.abs(bg - bgv) > 3, iterations=6)       # (the flat fill between the islands stays as it was)
    new[i] = np.where(isl[..., None], mc, cur)
    i = image_of(J, 'hg_ua'); h = img(J, B, i).copy()
    for k, (r0, r1) in enumerate(BANDS):
        band = h[r0:r1]; lum = band @ [0.299, 0.587, 0.114]
        lo = ndi.gaussian_filter(lum, 18); sh = np.clip(1 + 0.6 * (lo / np.median(lo) - 1), 0.6, 1.25)[..., None]
        fine = ndi.gaussian_filter(lum, 1.2) - ndi.gaussian_filter(lum, 5)             # stitching / seams (and some old blobs: kept faint)
        N = max(band.shape); pat = multicam(N, k=1.1, seed=101 + 7 * k)[:band.shape[0], :band.shape[1]]
        h[r0:r1] = pat * sh * (1 + np.clip(fine, -40, 40)[..., None] / 400)
    new[i] = h
    srcimg = {'mm14_camo': new[image_of(J, 'mm14_camo')], 'hg_ua': new[image_of(J, 'hg_ua')]}
    for am in [m for m in mats if m.startswith('soldier_atlas')]:
        k = image_of(J, am); new[k] = rebake(J, B, img(J, B, k), am, srcimg)
    data = {}
    for k, im in new.items():
        im = Image.fromarray(np.clip(im, 0, 255).astype(np.uint8))
        if prev: os.makedirs(prev, exist_ok=True); im.save(os.path.join(prev, f'image_{k}.png'))
        buf = io.BytesIO(); im.save(buf, 'WEBP', quality=90, method=6); data[J['images'][k]['bufferView']] = buf.getvalue()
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
