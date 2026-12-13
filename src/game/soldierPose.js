import * as THREE from 'three';

// v8 procedural pose layer, applied on top of the clip after each mixer update (soldier.js animate()):
//  - per-shot RECOIL, synchronised with the rounds actually fired (combat.js sets s.kick = 1 per round): a damped spring per channel
//    (muzzle flip = the right arm / rifle rotating up about the shoulder, chest rock = Spine + Spine1 pushed back, a little random
//    horizontal drift), per-weapon strength and frequency, scaled by stance (prone / bipod absorbs most of it). Bursts climb a little
//    because the next round comes before the last one has recovered (600-650 rpm vs ~0.15-0.2 s recovery), as with a real rifle.
//    Replaces the looping 0.133 s fire_* cycles, which ran at their own 7.5 Hz whatever the rate of fire was (one shot played as
//    2-3 kicks, a PKM burst as a rifle's) and cross-faded aim <-> fire every burst.
//  - SUPPORT-HAND IK: while the rifle moves with the recoil, the left hand is put back where the clip had it on the weapon
//    (two-bone analytic IK on LeftArm / LeftForeArm, hand orientation restored relative to the weapon): the hand stays on the
//    handguard instead of floating off it.
//  - DEATH perturbation: a hit jolt from the hit direction (chest knocked back / twisted / leaned away), loose spring flail of the
//    head and arms that dies out before the body lands, and a lasting random head turn - no two deaths of the same clip look alike.
//    Transient offsets decay to zero, so the authored ground contact of the clip's end pose is kept (ragdoll / restOnGround then
//    conform it to the terrain as before).
// Offsets are post-multiplied on the clip's local rotations of a few bones; the clean clip pose is snapshotted each frame and
// restored when the mixer has not run this frame (distant-soldier animation LOD), so nothing accumulates.
// arms_v1: joint limits for the procedural layer - the death flail bends elbows only about their hinge and only toward flexion
// (<= 150 deg; it used to swing the forearm about its own long axis / backwards past straight) and swings the upper arms without
// twisting them; and the arm TWIST HELPER bones (*ArmTwist / *ForeArmTwist, tools/blender/soldiers/twist.py) are re-driven from
// the arm / hand locals whenever this layer changed them (driveTwist, same formula the clips bake), so the forearm / shoulder skin
// follows the IK'd support hand instead of keeping the clip's twist.

export const RECOIL = {   // peak muzzle flip / chest rock / random yaw (deg), spring frequency (Hz) and damping ratio
  ak74m: { flip: 2.6, rock: 1.4, yaw: 0.8, hz: 4.2, zeta: 0.6 },
  ak74o: { flip: 2.6, rock: 1.4, yaw: 0.8, hz: 4.2, zeta: 0.6 },
  ak12: { flip: 2.2, rock: 1.2, yaw: 0.6, hz: 4.6, zeta: 0.62 },             // better brake, lighter climb
  pkm: { flip: 3.4, rock: 2.0, yaw: 1.1, hz: 3.6, zeta: 0.55, bipod: 0.35 },  // 7.62x54R; prone on the bipod: mostly a shove
  pm: { flip: 9.0, rock: 0.7, yaw: 1.5, hz: 6.0, zeta: 0.6 },                 // pistol: wrist flip
  _: { flip: 2.6, rock: 1.4, yaw: 0.8, hz: 4.2, zeta: 0.6 },
};
const STANCE_K = { stand: [1, 1, 1], crouch: [0.9, 0.8, 0.9], prone: [0.6, 0.45, 0.7] };   // flip, rock, yaw
const AIMING = /^(aim_|peek_|fire_|pistol_aim|pistol_fire|pistol_crouch_aim|ride_aim|drone_shoot)/;
const D2R = Math.PI / 180;
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3(), _ax = new THREE.Vector3(), _ax2 = new THREE.Vector3();
const _u = new THREE.Vector3(), _w = new THREE.Vector3(), _lat = new THREE.Vector3(), _tg = new THREE.Vector3(), _hq = new THREE.Quaternion(), _m = new THREE.Matrix4(), _UP = new THREE.Vector3(0, 1, 0);
const BONES = ['Spine', 'Spine1', 'Neck', 'Head', 'RightArm', 'RightForeArm', 'RightHand', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftShoulder', 'RightShoulder', 'LeftUpLeg', 'RightUpLeg', 'LeftFingerBase', 'LeftHandFinger1', 'LThumb', 'RightFingerBase', 'RightHandFinger1', 'RThumb'];
// twist helpers (twist.py): ArmTwist = -C_ARM x the upper arm's twist, ForeArmTwist = K_FORE x the hand's twist about the forearm,
// (v15: followed continuously, no fade - twist_rebake.py bakes the clips the same way); arms_v2: ElbowHelper = half the ForeArm local,
// ShoulderHelper = half of (Arm x ArmTwist) - the joint rings ride them instead of collapsing in a two-bone blend
const TW_C_ARM = 0.5, TW_K_FORE = (2 / 3 - 1 / 3) / (1 - 1 / 3), ELBOW_MAX = 150 * Math.PI / 180;   // arms_v2: forearm thirds
const _tq = new THREE.Quaternion();
function twistOf(q, ax) {   // signed twist (rad, wrapped) of local rotation q about unit axis ax
  let a = 2 * Math.atan2(q.x * ax.x + q.y * ax.y + q.z * ax.z, q.w);
  if (a > Math.PI) a -= 2 * Math.PI; else if (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}
function halfRot(q) { if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w); q.w += 1; return q.normalize(); }
function cont(r, k, a, fresh) { if (fresh && r[k] != null) a += 2 * Math.PI * Math.round((r[k] - a) / (2 * Math.PI)); a = THREE.MathUtils.clamp(a, -3.67, 3.67); r[k] = a; return a; }   // (+-210 deg)
// per side: bones + rest axes (bind pose = identity locals, so a child's bind translation is its parent's bone axis)
function armRig(m) {
  const out = [];
  for (const side of ['Left', 'Right']) {
    const arm = m.getObjectByName(side + 'Arm'), fore = m.getObjectByName(side + 'ForeArm'), hand = m.getObjectByName(side + 'Hand');
    if (!arm || !fore || !hand) continue;
    const u0 = fore.position.clone().normalize(), f0 = hand.position.clone().normalize();
    out.push({ arm, fore, hand, at: m.getObjectByName(side + 'ArmTwist'), ft: m.getObjectByName(side + 'ForeArmTwist'), u0, f0, h0: new THREE.Vector3().crossVectors(u0, f0).normalize(),
      el: m.getObjectByName(side + 'ElbowHelper'), sh: m.getObjectByName(side + 'ShoulderHelper') });
  }
  return out;
}
// twist helpers from the current arm / hand locals (after any procedural change; ragdoll.js calls it after writing the limbs)
export function driveTwist(s) {
  const R = s.armRig || (s.armRig = s.model ? armRig(s.model) : []);
  for (const r of R) {
    // anim v15: twist followed continuously from the last call (the 360 deg branch nearest it), no fade - a palm-up grip is
    // ~150-180 deg from the bind pose and the forearm must carry half of it (fading it out wrung the whole roll at the wrist)
    const now = performance.now(), fresh = now - (r.tT || 0) < 300; r.tT = now;
    if (r.at) { const a = cont(r, 'ta', twistOf(r.arm.quaternion, r.u0), fresh); r.at.quaternion.setFromAxisAngle(r.u0, -TW_C_ARM * a); }
    if (r.ft) { const a = cont(r, 'th', twistOf(r.hand.quaternion, r.f0), fresh); r.ft.quaternion.setFromAxisAngle(r.f0, TW_K_FORE * a); }
    // arms_v2 joint volume helpers: half way between the bones meeting at the elbow / shoulder (twist.py half())
    if (r.el) halfRot(r.el.quaternion.copy(r.fore.quaternion));
    if (r.sh && r.at) halfRot(r.sh.quaternion.copy(r.arm.quaternion).multiply(r.at.quaternion));
  }
}

// impulse (rad/s) that gives a peak displacement of 1 rad for a spring of this frequency / damping
function peakGain(hz, zeta) {
  const w = 2 * Math.PI * hz, wd = w * Math.sqrt(1 - zeta * zeta), tp = Math.atan2(wd, zeta * w) / wd;
  return 1 / (Math.exp(-zeta * w * tp) * Math.sin(wd * tp) / wd);
}
// semi-implicit spring step (sub-stepped): state [x, v]
function spring(st, i, w, zeta, dt) {
  const n = Math.max(1, Math.ceil(dt * 240));
  const h = dt / n;
  for (let k = 0; k < n; k++) { st[i + 1] += (-w * w * st[i] - 2 * zeta * w * st[i + 1]) * h; st[i] += st[i + 1] * h; }
}

export function poseInit(s) {
  const m = s.model; if (!m || !s.mixer) return;
  const b = {}; for (const n of BONES) b[n] = m.getObjectByName(n);
  if (!b.Spine1 || !b.RightArm || !b.LeftArm || !b.LeftForeArm || !b.LeftHand) return;
  s.armRig = armRig(m);
  s.pl = { b, base: BONES.map(() => new THREE.Quaternion()), rc: new Float32Array(8), applied: false, death: null, synT: 0, relP: new THREE.Vector3(), relQ: new THREE.Quaternion() };
}

// one round fired: kick the recoil springs (per weapon, per stance)
export function poseShot(s, scale = 1) {
  const pl = s.pl; if (!pl) return;
  const R = RECOIL[s.weaponKey] || RECOIL._, k = STANCE_K[s.stance] || STANCE_K.stand, g = peakGain(R.hz, R.zeta) * D2R * scale;
  const bip = s.stance === 'prone' && R.bipod ? R.bipod : 1;
  const j = 0.8 + Math.random() * 0.4;     // round-to-round variation
  pl.rc[1] += R.flip * k[0] * bip * j * g;
  pl.rc[3] += R.rock * k[1] * (bip < 1 ? 0.8 : 1) * j * g;
  pl.rc[5] += R.yaw * k[2] * (Math.random() * 2 - 1) * g;
  // slow climb: a burst walks the muzzle up a little more with every round (the shooter can't fully recover at 10 rounds/s), it settles
  // back within ~0.5 s of the last one
  pl.rc[7] += CLIMB * R.flip * k[0] * bip * j * D2R * peakGain(CLIMB_HZ, 0.9) * scale;
}
const CLIMB = 0.22, CLIMB_HZ = 1.4;

// death: hit jolt + loose flail + lasting head turn. rel = hit bearing relative to his facing (0 = from the front, +PI/2 = from his
// left; null = unknown), power = damage, landT = clip time the trunk lands (events.body_ground)
export function poseDeath(s, rel, power, landT) {
  const pl = s.pl; if (!pl) return;
  const r = () => Math.random() * 2 - 1, k = THREE.MathUtils.clamp((power || 60) / 80, 0.6, 1.4);
  const fr = rel == null ? 0.5 : Math.cos(rel), sd = rel == null ? r() * 0.5 : Math.sin(rel);
  const S = (bone, ax, amp, hz, zeta) => ({ bone, ax: new THREE.Vector3(...ax).normalize(), x: 0, v: amp * D2R * peakGain(hz, zeta), w: 2 * Math.PI * hz, zeta });
  const end = THREE.MathUtils.clamp((landT || 0.8) + 0.15, 0.5, 1.4);
  pl.death = {
    t: 0, end,
    sp: [
      // chest knocked back (front hit) / forward (from behind), twisted and leaned away from a side hit
      S('Spine1', [1, 0, 0], -7 * fr * k, 2.2, 0.45), S('Spine1', [0, 1, 0], 10 * sd * k, 2.0, 0.4), S('Spine', [0, 0, 1], 4 * sd * k, 1.8, 0.45),
      // head lags the jolt, then lolls
      S('Neck', [1, 0, 0], (5 * fr + 4 * r()) * k, 1.6, 0.3), S('Head', [0, 1, 0], 9 * r(), 1.4, 0.3),
      // arms let go of the rifle and flail loose: upper arms swing (no twist about their own axis), elbows bend about their hinge
      // (elbow: one-sided, toward flexion only - see poseTick)
      S('LeftArm', [r(), 0.2 * r(), r()], 10 + 8 * Math.random(), 1.6, 0.3), S('RightArm', [r(), 0.2 * r(), r()], 10 + 8 * Math.random(), 1.5, 0.3),
      S('LeftForeArm', [0, 0, 1], 12 * Math.random(), 2.0, 0.35), S('RightForeArm', [0, 0, 1], 12 * Math.random(), 2.0, 0.35),
    ],
    head: (Math.random() < 0.5 ? -1 : 1) * (8 + 20 * Math.random()) * D2R,   // lasting turn of the head (about its own up axis)
    // lasting splay of the limbs once he is down: upper arms / thighs swung about the WORLD vertical through the shoulder / hip joint,
    // i.e. along the ground - a limb lying on the ground stays on it (nothing lifted off or pushed into it)
    land: landT || 0.8, splay: [(4 + 22 * Math.random()) * D2R, (4 + 22 * Math.random()) * D2R, (2 + 10 * Math.random()) * D2R, (2 + 10 * Math.random()) * D2R],
  };
  if (!pl.b.RightForeArm) pl.b.RightForeArm = s.model.getObjectByName('RightForeArm');
  // joint limits: upper-arm swing axes made perpendicular to the arm (no twist); forearms flex about the elbow hinge
  for (const p of pl.death.sp) {
    const r = (s.armRig || []).find(a => a.arm.name === p.bone || a.fore.name === p.bone);
    if (!r) continue;
    if (p.bone === r.arm.name) { p.ax.addScaledVector(r.u0, -p.ax.dot(r.u0)); if (p.ax.lengthSq() < 1e-6) p.ax.copy(r.h0); p.ax.normalize(); }
    else { p.ax.copy(r.h0); p.hinge = r; }
  }
  pl.rc.fill(0);
}

function snapshot(pl) { const b = pl.b; for (let i = 0; i < BONES.length; i++) { const o = b[BONES[i]]; if (o) pl.base[i].copy(o.quaternion); } if (b.RightForeArm) (pl.baseRF ||= new THREE.Quaternion()).copy(b.RightForeArm.quaternion); }
function restore(pl) { const b = pl.b; for (let i = 0; i < BONES.length; i++) { const o = b[BONES[i]]; if (o) o.quaternion.copy(pl.base[i]); } if (b.RightForeArm && pl.baseRF) b.RightForeArm.quaternion.copy(pl.baseRF); }
// rotate a bone by `ang` about a WORLD axis through its own joint
function rotWorld(o, axis, ang) {
  if (!ang) return;
  o.parent.getWorldQuaternion(_pq);
  _q.setFromAxisAngle(axis, ang); _q2.copy(_pq).invert().multiply(_q).multiply(_pq);
  o.quaternion.premultiply(_q2);
}
function rotLocal(o, axis, ang) { if (o && ang) o.quaternion.multiply(_q.setFromAxisAngle(axis, ang)); }
// elbow flail: rotate the forearm about its hinge axis (in the upper arm's frame) toward flexion only, total flexion <= ELBOW_MAX
function flexElbow(r, ang) {
  ang = Math.abs(ang); if (!ang) return;
  const fd = _a.copy(r.f0).applyQuaternion(r.fore.quaternion), now = Math.acos(THREE.MathUtils.clamp(fd.dot(r.u0), -1, 1));
  ang = Math.min(ang, Math.max(0, ELBOW_MAX - now));
  if (ang > 0) r.fore.quaternion.premultiply(_tq.setFromAxisAngle(r.h0, ang));
}

// analytic two-bone IK (shoulder a, elbow b, wrist c) to world target t, then the hand's world rotation set to hq
export function twoBone(a, b, c, t, hq) {   // (v9: also the medevac driver's hands on the wheel, medevac.js)
  a.getWorldPosition(_a); b.getWorldPosition(_b); c.getWorldPosition(_c);
  const lab = _a.distanceTo(_b), lcb = _b.distanceTo(_c), lat = THREE.MathUtils.clamp(_a.distanceTo(t), 0.01, lab + lcb - 0.001);
  const ang = (x, y) => Math.acos(THREE.MathUtils.clamp(x.dot(y), -1, 1));
  const ca = _u.subVectors(_c, _a).normalize(), ba = _w.subVectors(_b, _a).normalize();
  const ac_ab0 = ang(ca, ba);
  const ab = _ax2.subVectors(_a, _b).normalize(), cb = _t.copy(_c).sub(_b).normalize();
  const ba_bc0 = ang(ab, cb);
  const ac_ab1 = Math.acos(THREE.MathUtils.clamp((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat), -1, 1));
  const ba_bc1 = Math.acos(THREE.MathUtils.clamp((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb), -1, 1));
  _ax.crossVectors(ca, ba); const l0 = _ax.length();
  if (l0 > 1e-5) {
    _ax.divideScalar(l0);
    a.getWorldQuaternion(_q3); _q.setFromAxisAngle(_ax, ac_ab1 - ac_ab0); a.quaternion.multiply(_q2.copy(_q3).invert().multiply(_q).multiply(_q3));
    b.getWorldQuaternion(_q3); _q.setFromAxisAngle(_ax, ba_bc1 - ba_bc0); b.quaternion.multiply(_q2.copy(_q3).invert().multiply(_q).multiply(_q3));
  }
  // swing the whole chain so the wrist points at the target
  a.updateMatrixWorld(true); c.getWorldPosition(_c);
  const ca2 = _u.subVectors(_c, _a).normalize(), ta = _w.copy(t).sub(_a).normalize();
  _ax.crossVectors(ca2, ta); const l1 = _ax.length();
  if (l1 > 1e-6) {
    _ax.divideScalar(l1);
    a.getWorldQuaternion(_q3); _q.setFromAxisAngle(_ax, Math.atan2(l1, ca2.dot(ta))); a.quaternion.multiply(_q2.copy(_q3).invert().multiply(_q).multiply(_q3));
  }
  a.updateMatrixWorld(true);
  if (hq) { b.getWorldQuaternion(_q3); c.quaternion.copy(_q3.invert().multiply(hq)); }
}

// aim v1 SUPPORT GRIP: the clips' left hand sat on the receiver / handguard joint with the fingers flat across the top (the hand
// cut into the gun, no grip). Now the hand is placed by geometry: its frame measured on the 'hands' mesh at bind (bind = model
// axes; wrist -> fingertip HF.f, palm normal HF.n), turned so the palm cups the lower handguard from below-left (palm up / toward
// the gun's right side, metacarpals forward and across), the palm surface on the handguard, then the finger paddle curled about
// the knuckle axis so the fingers wrap up the far side; thumb along the near side.
const HF = (() => {
  const f = new THREE.Vector3(0.063, -0.126, 0.146).normalize(), n = new THREE.Vector3(-0.673, -0.698, -0.243);
  n.addScaledVector(f, -n.dot(f)).normalize();
  const sx = new THREE.Vector3().crossVectors(f, n);
  return { f, n, s: sx, Bt: new THREE.Matrix4().makeBasis(f, n, sx).transpose() };
})();
export const GRIP = { palm: [0.075, 0.013], r: 0.034, up: 0.019, n: [-0.106, 0.994], across: 0.77, fb: 26, f1: 40, th: 15, th2: 10, dz: -0.029 };   // (tools/dev/aim.html: opt= search, then by eye)
const _gm = new THREE.Matrix4(), _gn = new THREE.Vector3(), _gf = new THREE.Vector3(), _gs = new THREE.Vector3(), _gc = new THREE.Vector3();
function gripOf(wo) {
  const u = wo.userData;
  if (u.gripL === undefined) {
    const g = wo.getObjectByName('grip_L'), pk = wo.name === 'pkm' || !!wo.getObjectByName('pkm');
    u.gripL = null; u.gripUp = null; u.gripR = null;
    if (pk) { u.gripL = new THREE.Vector3(0, 0.053, 0.31); u.gripUp = 0.02; u.gripR = 0.026; }   /* PKM: no handguard, belt fed from the right: the folded bipod legs under the gas tube */
    else if (g && !wo.getObjectByName('foregrip') && (wo.getObjectByName('sight_rear') || wo.getObjectByName('optic_eye'))) u.gripL = g.position.clone();   /* AK handguards (not the vertical-grip AK) */
  }
  return u.gripL;
}
function gripHand(s, b, wo, gl) {
  const G = GRIP;
  wo.getWorldQuaternion(_q3);
  _gn.set(G.n[0], G.n[1], 0).normalize();                                   // palm normal (weapon axes)
  _gf.set(_gn.y * -G.across, -_gn.x * -G.across, Math.sqrt(1 - G.across * G.across));   // metacarpals: forward + across under the guard
  const u = wo.userData, up = u.gripUp ?? G.up, rr = u.gripR ?? G.r;
  _gc.set(gl.x, gl.y + up, gl.z + G.dz).addScaledVector(_gn, -rr);            // palm contact on the handguard surface
  wo.localToWorld(_gc);
  _gn.applyQuaternion(_q3); _gf.applyQuaternion(_q3); _gs.crossVectors(_gf, _gn);
  _gm.makeBasis(_gf, _gn, _gs).multiply(HF.Bt); _hq.setFromRotationMatrix(_gm);
  const k = s.model.scale.x || 1;
  _tg.copy(HF.f).multiplyScalar(G.palm[0] * k).addScaledVector(HF.n, G.palm[1] * k).applyQuaternion(_hq);
  _tg.subVectors(_gc, _tg);
  twoBone(b.LeftArm, b.LeftForeArm, b.LeftHand, _tg, _hq);
  if (b.LeftFingerBase) b.LeftFingerBase.quaternion.setFromAxisAngle(HF.s, G.fb * D2R);
  if (b.LeftHandFinger1) b.LeftHandFinger1.quaternion.setFromAxisAngle(HF.s, G.f1 * D2R);
  if (b.LThumb) { b.LThumb.quaternion.setFromAxisAngle(HF.f, G.th * D2R); if (G.th2) b.LThumb.quaternion.multiply(_q.setFromAxisAngle(HF.s, G.th2 * D2R)); }
}

// grip v2 TRIGGER HAND: the clips' right hand held the AK pistol grip with a nearly flat finger paddle (fingers straight out past the
// grip's left side, thumb inside the receiver). The rifle rides the hand socket, so one finger pose fits every clip that holds it:
// fitted against the rifle's signed distance field (tools/dev/aim.html rq= / rhdump=): fingers curled across the left side of the
// grip under the guard, thumb forward along the right side of the receiver. Rotation vectors of the bone locals.
export const RGRIP = { on: true, fb: [0.0502, 0.321, 0.5128], f1: [0.8809, 0.8407, 1.3789], th: [-0.0345, -0.9976, 1.2991] };
const _rgq = ['fb', 'f1', 'th'].map(k => { const v = new THREE.Vector3().fromArray(RGRIP[k]), a = v.length(); return new THREE.Quaternion().setFromAxisAngle(v.divideScalar(a || 1), a); });
function rightGrip(b) {
  if (b.RightFingerBase) b.RightFingerBase.quaternion.copy(_rgq[0]);
  if (b.RightHandFinger1) b.RightHandFinger1.quaternion.copy(_rgq[1]);
  if (b.RThumb) b.RThumb.quaternion.copy(_rgq[2]);
}

// aim v1 HEAD: the clips bow the head ~50 deg below level onto the AK's low comb (chin on the chest, eyes on the ground) and still
// hold the eye 3.6 cm above the sight line. Real shooters push the head FORWARD (neck bent down, head tipped back up: face
// ~AIM.face below level, eye down onto the sights). Neck bend / head tip are chosen per frame from a small grid: face pitch near
// the target, eye on the sight line, least rifle movement; what is left of the eye's offset moves the rifle (right arm IK, hand
// orientation kept, so the aim direction is unchanged and the support hand follows in gripHand).
export const AIM = { face: -28, faceOptic: -18, moveK: 0.012, faceK: 8, regA: 40, regH: 60 };
const _e0 = new THREE.Vector3(), _n0 = new THREE.Vector3(), _h0 = new THREE.Vector3(), _sa = new THREE.Vector3(), _sd = new THREE.Vector3(), _off = new THREE.Vector3(), _bo = new THREE.Vector3();
const _ra = new THREE.Quaternion(), _rb = new THREE.Quaternion();
function sightOf(wo) {
  const u = wo.userData;
  if (u.sightA === undefined) { const a = wo.getObjectByName('optic_eye') || wo.getObjectByName('sight_rear'), f = wo.getObjectByName('sight_front') || wo.getObjectByName('muzzle'); u.sightA = a && f ? a.position.clone() : null; u.sightB = f ? f.position.clone() : null; u.optic = !!wo.getObjectByName('optic_eye'); }
  return u.sightA;
}
function aimHead(s, b, wo) {
  const eye = s.aimEye || (s.aimEye = s.model.getObjectByName('aim_eye_R') || null);
  if (!eye || !b.Neck || !b.Head || !b.RightForeArm || !b.RightHand || !sightOf(wo)) return;
  const u = wo.userData;
  wo.getWorldQuaternion(_q3); _sa.copy(u.sightA); wo.localToWorld(_sa); _sd.subVectors(u.sightB, u.sightA).normalize().applyQuaternion(_q3);
  eye.getWorldPosition(_e0); b.Neck.getWorldPosition(_n0); b.Head.getWorldPosition(_h0);
  const lat = _lat.crossVectors(_UP, _sd).normalize();          // his left, level (rotating -ang about it raises the face)
  b.Head.getWorldQuaternion(_q2); _a.set(0, 0, 1).applyQuaternion(_q2);
  const p0 = Math.asin(THREE.MathUtils.clamp(_a.y, -1, 1)) / D2R, tgt = u.optic ? AIM.faceOptic : AIM.face;
  let bA = 0, bH = 0, bc = 1e9;
  const tryAH = (na, hh) => {
    _ra.setFromAxisAngle(lat, na * D2R); _rb.setFromAxisAngle(lat, -hh * D2R);
    _b.subVectors(_h0, _n0).applyQuaternion(_ra).add(_n0);                         // head joint after the neck bend
    _c.subVectors(_e0, _n0).applyQuaternion(_ra).add(_n0).sub(_b).applyQuaternion(_rb).add(_b);   // eye after both
    _c.sub(_sa); _off.copy(_c).addScaledVector(_sd, -_c.dot(_sd));
    const c = ((p0 - na + hh - tgt) / AIM.faceK) ** 2 + (_off.length() / AIM.moveK) ** 2 + (na / AIM.regA) ** 2 + (hh / AIM.regH) ** 2;
    if (c < bc) { bc = c; bA = na; bH = hh; _bo.copy(_off); }
  };
  for (let na = -10; na <= 30; na += 5) for (let hh = 0; hh <= 50; hh += 5) tryAH(na, hh);   // coarse, then +-2.5 deg round the best
  const a0 = bA, h0 = bH; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (i || j) tryAH(a0 + i * 2.5, Math.max(0, h0 + j * 2.5));
  rotWorld(b.Neck, lat, bA * D2R); rotWorld(b.Head, lat, -bH * D2R);
  s.aimDbg = [bA, bH, +_bo.length().toFixed(3)];
  if (_bo.lengthSq() < 1e-6) return;
  b.RightHand.getWorldPosition(_tg).add(_bo); b.RightHand.getWorldQuaternion(_hq);
  twoBone(b.RightArm, b.RightForeArm, b.RightHand, _tg, _hq);
  wo.updateWorldMatrix(true, false);
}

// per frame after the mixer (mixed = the mixer ran this frame); near = worth drawing the detail
export function poseTick(s, dt, mixed, near, camD = 0) {
  const pl = s.pl; if (!pl) return;
  // versus joiner: no per-round kick comes over the net - fire at the weapon's rate while the host says he is firing
  if (s.netClip && s.firingT > 0 && s.weapon?.rof) { pl.synT -= dt; if (pl.synT <= 0) { pl.synT = 60 / s.weapon.rof * (s.weapon.type === 'mg' ? 1 : 2 + Math.random() * 4); s.kick = 1; } }
  const aiming = AIMING.test(s.curName || '') && s.state !== 'dead';
  if (s.kick > 0) { if (aiming && !(s.launcherT > 0)) poseShot(s, Math.min(s.kick, 1.5)); s.kick = 0; }
  const R = RECOIL[s.weaponKey] || RECOIL._, w = 2 * Math.PI * R.hz, rc = pl.rc;
  for (let i = 0; i < 6; i += 2) spring(rc, i, w * (i === 4 ? 0.8 : 1), R.zeta, dt);
  spring(rc, 6, 2 * Math.PI * CLIMB_HZ, 0.9, dt);
  const rec = aiming && (Math.abs(rc[0]) + Math.abs(rc[2]) + Math.abs(rc[4]) + Math.abs(rc[6]) > 2e-4);
  const D = pl.death && s.state === 'dead' ? pl.death : null;
  if (D) { D.t += dt * (s.deathTs || 1); for (const p of D.sp) stepSp(p, dt * (s.deathTs || 1)); }
  const restored = pl.applied && !mixed;
  if (restored) restore(pl);
  const wo0 = s.weaponObj, gp = aiming && near && camD < 45 && GRIP.on !== false && wo0 && s.wSock === 'R' && wo0.visible !== false && !s.dropped && !(s.launcherT > 0) && !/^pistol|launcher/.test(s.curName || '') ? gripOf(wo0) : null;
  const rg = near && RGRIP.on !== false && wo0 && s.wSock === 'R' && wo0.visible !== false && !s.dropped && !D && !(s.launcherT > 0) && /^ak/.test(s.weaponKey || '') && !/^pistol|launcher/.test(s.curName || '');
  if ((!rec && !D && !gp && !rg) || !near) { pl.applied = false; if (restored) driveTwist(s); return; }
  snapshot(pl);
  const b = pl.b;
  if (rg) rightGrip(b);
  if (gp) { wo0.updateWorldMatrix(true, false); if (AIM.on !== false) aimHead(s, b, wo0); gripHand(s, b, wo0, gp); }
  if (rec) {
    // support hand on the weapon, in the weapon's frame, before anything moves
    const wo = s.weaponObj, ik = !!wo && s.wSock === 'R' && wo.visible !== false && !s.dropped;
    if (ik) { wo.updateWorldMatrix(true, false); b.LeftHand.updateWorldMatrix(true, false); _m.copy(wo.matrixWorld).invert(); b.LeftHand.getWorldPosition(pl.relP).applyMatrix4(_m); wo.getWorldQuaternion(_q3); b.LeftHand.getWorldQuaternion(pl.relQ); pl.relQ.premultiply(_q3.invert()); }
    const lat = _lat.set(Math.cos(s.heading), 0, -Math.sin(s.heading));   // his left (model +X) in the world
    // chest rocks back (top toward -Z) and the muzzle climbs: both negative about +X; drift about the vertical
    rotWorld(b.Spine, lat, -rc[2] * 0.4); rotWorld(b.Spine1, lat, -rc[2] * 0.6); rotWorld(b.Spine1, _UP, rc[4]);
    if (b.Neck) rotWorld(b.Neck, lat, rc[2] * 0.45);                    // the head rides the stock, not the whole rock
    rotWorld(b.RightArm, lat, -(rc[0] + rc[6]));
    if (ik) {
      wo.updateWorldMatrix(true, false);
      _tg.copy(pl.relP).applyMatrix4(wo.matrixWorld); wo.getWorldQuaternion(_hq); _hq.multiply(pl.relQ);
      twoBone(b.LeftArm, b.LeftForeArm, b.LeftHand, _tg, _hq);
    }
  }
  if (D) {
    const env = 1 - THREE.MathUtils.smoothstep(D.t, D.end - 0.3, D.end), hk = THREE.MathUtils.smoothstep(D.t, 0.25, 1.3);
    for (const p of D.sp) { const o = b[p.bone]; if (!o) continue; if (p.hinge) flexElbow(p.hinge, p.x * env); else rotLocal(o, p.ax, p.x * env); }
    rotLocal(b.Neck, _UP, D.head * 0.35 * hk); rotLocal(b.Head, _UP, D.head * 0.65 * hk);
    const sk = THREE.MathUtils.smoothstep(D.t, D.land + 0.05, D.land + 0.7);
    if (sk > 0) {
      const g = n => pl.b[n] || (pl.b[n] = s.model.getObjectByName(n)), L = [b.LeftArm, b.RightArm, b.LeftUpLeg, b.RightUpLeg];
      // (first frame: each limb swings OUTWARD - hand away from the pelvis, foot away from the other foot - not into the body)
      if (!D.out) D.out = L.map((o, i) => {
        if (!o) return 0;
        const end = g(['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot'][i]), ref = g(['Hips', 'Hips', 'RightFoot', 'LeftFoot'][i]);
        if (!end || !ref) return 0;
        const d = () => { end.getWorldPosition(_a); ref.getWorldPosition(_b); return Math.hypot(_a.x - _b.x, _a.z - _b.z); };
        const d0 = d(); rotWorld(o, _UP, 0.1); const d1 = d(); rotWorld(o, _UP, -0.1); return d1 >= d0 ? 1 : -1;
      });
      for (let i = 0; i < 4; i++) if (L[i]) rotWorld(L[i], _UP, Math.abs(D.splay[i]) * D.out[i] * sk);
    }
  }
  pl.applied = true;
  driveTwist(s);
}
function stepSp(p, dt) {
  const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
  for (let k = 0; k < n; k++) { p.v += (-p.w * p.w * p.x - 2 * p.zeta * p.w * p.v) * h; p.x += p.v * h; }
}
