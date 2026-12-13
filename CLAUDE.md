# Special Military Operation — continuation notes for Claude Code

Browser RTS (Three.js r187, WebGL2, no build step, ES modules + importmap in index.html) set in the Russo-Ukrainian war.
Company-level battles: infantry squads, BTR / BMP / Bradley / T-72s, FPV drones, artillery, medevac, campaign, P2P multiplayer.
Repo: github.com/n4dnkg8jjs-create/special-military-operation- (main; GitHub Pages serves main, so a push = live).

## How the owner works (follow these)
- Owner tests in the browser and reports bugs with phone photos. Keep YOUR testing minimal (a load/smoke run, a screenshot when
  a visual change needs checking). They are usage-limited: be efficient, don't spawn more than ONE helper agent at a time,
  prefer doing it yourself. Don't add extra features they didn't ask for.
- Realism + research: Avdiivka / Robotyne are real places (OSM data) during the 2023-24 battles. Research (web) before
  inventing details; cite briefly in the reply when it answers a "is this realistic?" question.
- Show pictures of visual results (send the image) and push as you go: commit + push to main after each finished fix.
- Commit messages: one dense line ("Area vN: what changed and why"), then blank line + co-author trailer if your tool uses one.
- Never put personal data (the owner's email etc.) into requests/URLs/User-Agents. No paid services/credentials without asking.
- Owner rejects: floating objects, z-fighting/flicker, clipping, things intersecting roads/tracks/trenches, "un-organic"
  animation, inaccurate vehicle shapes, UI that looks "Roblox" (style is dark, WARNO-like, cinematic), war clutter on streets.

## Running / testing
- Serve the repo root (`npx serve .`) and open index.html. URL params: `?autostart&map=<city|farmland|robotyne|avdiivka>&quality=<low|medium|high>`,
  `?aiold` (v1 AI). `window.game` is exposed (game.city = world, game.squads, game.vehicles, game.cam, game.renderer).
- `node tools/dev/nrb.mjs city,farmland,avdiivka,robotyne 20000` — headless load + N ms of play, prints page errors (needs
  `npm i playwright` + `npx playwright install chromium`). Headless pages crash under memory pressure (big maps ~1.2 GB heap).
- `node tools/dev/shot.mjs <map> <outprefix> "<JS expr returning [[x,z,dist,pitch,yaw],...]>"` — canvas screenshots (Q=low|medium env).
- `node tools/dev/perf_probe.mjs avdiivka medium` — draw calls / triangles / per-mesh triangle breakdown.
- `node tools/ai_bench.mjs <map> <skirmish|attack|defend> <seed> new 600 out.json` — battle-AI numbers vs the scripted defender;
  `node tools/dev/aiprobe.mjs <map> <mode> <seed> <simS> <everyS>` — the AI's decisions + vehicles + plan over time (max 2 at once: memory).
- `node tools/mp_roomcode.mjs` — two-browser multiplayer campaign test (needs a local PeerJS broker on :9000: `npm i peer`, PeerServer).
- Blender: `pip install bpy` works (5.x, Python 3.13); e.g. `python3 tools/blender/vehicles/pickup.py [--atgm] [--geo out.glb | --dev]`.
- Syntax check a module: `node --input-type=module --check < file.js`.
- NEVER write `//` comments in the middle of a one-line statement/callback (it swallowed code several times) — use `/* */`.
- tools/dev/ed.py (exact OLD====NEW replace in working tree + index), stage_keep.py (stage only matching hunks).

## Code map (src/)
- game/: game.js (loop, phases deploy/battle, spotting tiers, fog), squad.js (orders, mount/dismount/board, medevac care,
  trench routing), soldier.js (anim state, clips, jump/hatch/mount clips), soldierPose.js (procedural layers, twist bones),
  vehicle.js (movement, seats ride_seat_*, doors, lights, RE stern seats ~l.217), armor.js (hit zones + TANK_PARTS),
  combat.js (weapons, explode(), FPV hit quality), ai.js / ai_tactics.js (v2 commander default), support.js (FPV/arty),
  medevac.js (driver swap; pullTick placeholder), atgmTruck.js (Kornet / Stugna-P pickup: launcher on the bed, crew aboard via the
  squad.medevac hook, skirmish only so far), campaign*.js, artillery.js.
- fx/: particles.js (GPU billboards: smoke / glow / fire systems, explosion() = flash + burst cloud + earth jets + ground dust +
  column + haze, no shock ring; fragments instanced), flames.js.
- world/: maps.js (map defs incl. Avdiivka ruin knobs `ruins.blocks/houses/craters`), real.js (OSM real maps: roads via
  roadmesh.js merged surfaces + dead-end turning pads, rails (mitred strips, flush in asphalt on roads, Chaikin-smoothed),
  vegetation (offPaved + railGap clearance), houses, garages, pipes, skyline), ruins.js (siege destruction: craters, rubble,
  stumps/logs via logClear, slabs/furniture), battlefieldDetail.js (Robotyne belts, treeFate, _bfTops), city.js (base world,
  crushables chunked per 120 m cell, interior slabs / room boxes), buildings.js (panel kit; room box hidden when a long
  facade panel is gone — onRoomOpen), farmland.js (rural base; skyline blobs kept off-map), terrain.js (relief: craters /
  ditches / mounds; a crater bowl fades other rims and parapets), instancer.js (instance(), LODS, simplified(), farLod()).
- net/: peer.js (direct + relay racing, acks, chunking), battle.js (host-authoritative snapshots, world events).
- ui/: hud.js (dock, unit cards, selection rings drawn depthTest:false), menu.js (cinematic menu), backdrop.js (2-D painted town,
  convoy timing + dust), menuScene.js (3-D layer over it: convoy as vehicle models placed from backdrop.convoy, two kneeling UA
  soldiers on a berm; loads ~55 MB after the intro, disposed when the menu hides; OFF by default now, `?menu3d` turns it on), style.css.
- Assets: assets/vehicles/*.glb (+manifest.json, node contract: turret, gun_pivot, muzzle, hatches, ride_seat_*, lights,
  wreck/LOD1 — never rename), assets/soldiers/soldier_anims.glb + manifest.json (125 clips), assets/env/*.glb.

## Asset pipelines (Blender via the `bpy` python module, `python3 -c "import bpy"`)
- Vehicles: tools/blender/vehicles/{t72.py,btr.py,...} → build_all.py / vbuild.py (+ WebP step). BTR-80 UA shares the BTR
  bow only; keep it unchanged when editing the 82A. Check node lists before/after any rebuild.
- Farm/env props: tools/blender/env/build_farmland.py + optimize_farmland.sh (grain-bin ladder fixed there).
- Soldier clips: tools/blender/soldiers/*: clips_vehicle.py (hatch/dismount/jump clips), clips_mount.py (mount_* climbs,
  per-hull TUNE dict), build_anims.py --merge, vehicle_manifest.py, check_anims.py + mount_check.py (must pass:
  bone lengths, joint limits, per-frame rotation ≤14°/frame moving limbs ≤9 trunk/planted, hull penetration ≤0.045 m).
  previews/ is gitignored (helper notes/renders live there locally only).

## State at handoff (Nov 2026)
- Pushed recently: streets v1–v6 (merged roads, junction radii, signs, turning pads, rails), Avdiivka perf v1 (~½ triangles),
  siege v2 destruction, models v18 (T-72B3/AV rebuilt, BTR-82A detail), mount-up v3 (hand-keyed climbs, all 11 clips pass).
- Mount v4 (organic keyframe detail) + v5 (leg swings inside joint limits) pushed — see "Mount v4 / v5 status" at the end of this file.
- Owner Q&A already answered: BTR riders sit on top (8 deck seats); only overflow men go inside (door) — BMP-3 has 7 deck
  seats so the 8th uses the rear doors. Avdiivka tram line ran beside the road (OSM: 5–9 m from road centre), service
  stopped 2015, partly resumed 2016, closed Jan 2017; rails mostly left in place (OSM "disused").
- Nov 2026 session 2 (branch claude/great-pascal-yoiw1q, NOT on main until the owner says so): mount v5 leg fix, explosions v2
  (no shock ring), campaign v8 replacements (out of contact only, 2 LP a man, 1-3 weeks, XP dilution, depot), AI v9 (concentrated
  attack, fewer hides, carriers support; still takes no objective vs the scripted defender in 10 min), ATGM pickup model + skirmish unit.
- Nov 2026 session 3 (same branch, still NOT on main): pickup v5/v6 (bed sill beam / pan no longer through the rear tyres; steering
  wheel is its own node `steer_wheel`, manifest `steering_wheel.axis`), ATGM pickup v3 (tailgate shut, only the launcher head turns -
  atgmTruck.js splitHead(), Kornet arc 34 deg / Stugna 100 deg, Stugna operator on ride_seat_3, spare tubes in the bed, no med kit),
  cab crew v1 (src/game/cabPose.js: both pickups - hands grip the turning wheel, passengers' hands on thighs, heads forward, out to
  220 m), unit cards (mounted squads no longer greyed), tape bands (tools/blender/soldiers/band_weights.py: bands take the cloth's
  skin weights, idempotent), sling v11 (rifle muzzle-up behind the right shoulder, magazine out, strap over that shoulder:
  sling_shoulder.py -> assets/soldiers/sling_shoulder.json, soldier.js shoulderSling(); the GLB's v9 socket / strap stay hidden),
  menu v3 (menuScene.js: whole scene 3-D under the painted sky; backdrop.js skips its town when scene3d.full), dugout entrances
  (terrain.js dugout() puts 'dugout_door', built in city.js fortFallback), ground blood (src/fx/blood.js: pools + drag smears).
- Nov 2026 session 4 (ON main since the owner's "push to main when done"; keep pushing finished fixes to main again):
  Leopard 2A6 (tools/blender/vehicles/leopard.py, VEHICLES.tank_leopard as a `variant` of kind tank; `?leopard` in a skirmish),
  Mi-24 strike (mi24.py, src/game/heli.js HeliSupport: key U / `?hind=N`, can be shot down, crash; rotor sound is a stand-in),
  Command Influence (src/campaign/v2/influence.js: CI earned by directives / wins, spent on Leopard section, VDV platoon, Mi-24 on
  call; losses cut LP), defence v1 (game.setDefence: defender deploys on objectives + trench systems outside the no-camp distance;
  city map 640 m), menu v4-v8 (daytime 3-D scene from game models: menuScene.js), tapeTex.js, blood v2, band weights v2,
  maps v1: three GENERATED maps `rural` / `river` / `greyzone` - src/world/real/synth.js lays out an OSM-format layout (turned,
  jittered field grid; roads / belts / streets on its lines; yards; a river line) AND their map defs (objectives, strongpoints via
  strongpoint(), trails, wrecks), built by world/real.js like Robotyne (REAL_DATA / MAPS get them by spread). River = line type
  'river' (real.js riverReal: balka hollow + water sheet + nav.veh 2, earth dams where roads cross, culvert headwalls), grey zone =
  `fallow: 1` + heavy `ruin`. src/campaign/v2/battlemap.js battleMapFor(): real map only on its own square, city / river /
  greyzone (opening contact line) / farmland (villages) / rural. Cell data keeps `battleMap` = the sector's real map (validated).
  Later in session 4 (all on main): BTR cage v2 (vehicleKit.js buildCage `visor`: BTR turret screen = rectangle 30 cm wider than
  the turret on raked posts from the turret roof only), medevac v10 (medevac.js pullStart / pullTick / pullHands: dead driver hauled
  out with IK, mirrored cab-enter clip for the left door via root.scale.x = -1), anim v12 (tools/blender/soldiers/crawl_fix.py:
  high_crawl re-authored in the GLB by geometry), uniforms v2 (tools/blender/soldiers/camo_tex.py: MM-14 / MultiCam generated and
  patched into soldier_ua.glb; THE GAME DRAWS THE MERGED combo_* MESHES WITH soldier_atlas_ua / soldier_atlas_crew_ua - a change to a
  part's texture must be re-baked into those atlases (rebake(): triangle matching by vertex positions); run it on the git original),
  ruins v3 (city.js roofTexture(): felt roofs + per-slab dust / soot tint from Building.buildInterior; deeper FAB craters in
  five-storeys; Avdiivka pancakeD 0.58).
  ATGM pickup in the campaign: purchasable `atgm_truck` (kind atgm, vehicle 'atgmtruck', 40 LP) in both campaigns; campaignBattle.js
  deploys it through atgmTruck.js addAtgmTruck() (crew squad carries the unit's rec; on foot when short of a man, when the truck is
  lost, or in a net battle - no joiner puppet yet); `?ctest&atgmtruck` is the dev hook.
- THE MAIN MENU IS THE 2-D PAINTED BACKDROP AGAIN (owner, end of session 5: "make the main menu go back to the 2D version"):
  ui/menu.js builds MenuScene only with `?menu3d`. Do not bring the 3-D menu back unasked; menu v9-v14 below describe that scene.
- Nov 2026 session 5 (on main): the Mi-24 is SWITCHED OFF at the owner's word ("cancel the hind for now, keep its code"):
  heli.js `HELI_ON = false`, influence.js `HIND_ON = false`; heli v2 (lofted rocket run, wreck fitted to the ground, net hooks) is
  in the file but untested and not wired into net/battle.js. Menu v9-v14 (ui/menuScene.js): trench at CZ -7.5 with the bend,
  `backdrop.use3d` (plain gradient until the 3-D scene is complete), game Flames for the fires, town shell bursts (`this.blasts`),
  concertina belts / pickets / hedgehogs on the field, sandbags = instanced sacks (`bag()`, `run()`, roughness map), trench props
  placed from MEASURED boxes and registered in `this.props`; `window.__menuScene.clipCheck()` lists floating / intersecting props
  and props inside the men - run it after any change there, and judge the menu at a WIDE aspect too (the owner's browser window is
  ~2.2:1: at 16:9 only x < 3.1 m of the trench is in view).
  Maps v2/v3: a spare InstancedMesh instance / `count` left at its capacity sits at the map ORIGIN (that was the "floating crate with
  a gold ring": roof slab cube + HUD selection rings) - always set `count`; no objective poles; river = `river_water` sheet with
  vertex alpha + Schlick sky, culvert = pipe end; house ruins v2 (wear.js: exact clip of the wall stubs + caps, charred v2,
  chimneyDown, house_c out of the pools, cleanFenceTemplates, glazeHouseWindows repaints the glass texels of the atlas);
  tools/dev/houses.html = seconds-fast sheet of every house variant / any env node (`?nodes=a,b&src=farmland`);
  game.vehSpot() (no vehicle stood among trees, only on ground the road net reaches: nav.roadReach()), treeDamage.pushOver();
  NO churned trails across fields any more (farmland.js warLayout, synth.js `trails: []`) - the owner reads them as roads through
  farmland that stop nowhere; dirt-road ribbons paint each pixel once (roadmesh.js ONCE: stencil; the scene target has a stencil
  buffer now). Kit v3: tools/blender/soldiers/cummerbund_fix.py (run ONCE; UA only - the RU carrier was already right), tapeTex v2,
  mount v6 = deck climbs played at ~1.6x (squad.js mountStart). Blood v3 is a lit Lambert decal.
- Findings worth keeping: (1) this container's network policy blocks most reference sites (web search works, page / image fetches
  mostly do not; Wikimedia rate-limits): ask the owner for photos when a task needs references (the BTR-82A turret rework is waiting
  on that; btr.py's turret is already 'rebuilt from photos', its TURRET_SPEC.md was local only). (2) 'Body parts twisting / shrinking':
  the clips have NO scale or bone-length keys and knees / elbows are clean hinges; what wrings the skin is upper-arm / wrist roll past
  100 deg where the twist helpers fade out (hatch_exit*, medevac_lift / _load_bed, being_dragged, dismount_door, atgm_pack / _setup,
  throw_grenade_window, death_blast / _run) and deep hip flexion (no leg helpers). A new twist reference + unwrap was tried and is
  NOT better (see git log of this session); the fix is re-posing those clips' arms (elbow swivel) one by one with previews.
  (3) Headless battles run in slow motion: step the sim with game.update(0.05) in page.evaluate (see medevac test pattern).
- Kit v4 (s6): tools/blender/soldiers/hem_fix.py (run ONCE on the git originals; UA + RU GLBs) - trouser cloth tucked inside the
  boot collar pushed out round it, upper boot stretched up inside the cuff; soldier_atlas materials are DoubleSide (soldierDamage.js)
  so a look up under a hem finds cloth, not air. NOTE: riders are not animated in the DEPLOY phase, so they stay on LOD1 there -
  judge close-ups after game.startBattle().
- Session 6 (on main): blood v5 (crimson pools; the grade keeps deep reds out of its desaturation / warm veil - renderer.js `red`),
  interiors v2 (city.js darkMat: room boxes drawn BackSide = rooms seen through windows, window-lit, dim), water v2 (real.js river
  shader: ragged waterline, foam, depth colour; city.waterY(); combat.explode in water = fx.waterBurst, no crater; fx.impact on water
  = fx.splash; waders splash), bridges v1 (src/world/bridges.js: every road crossing of a generated river = channel + concrete beam
  bridge; hp from blasts, collapse(): halves hinge into the channel, road surface cut by a shader discard, nav.veh 2, units on it
  go down; net event 'br'; groundHeight returns the deck top on a standing bridge), BTR-82A v19 (pods run back into a full-width
  rear box). Floating chimneys: not found in any house state in tools/dev/houses.html - waiting on a photo / spot from the owner.
- Session 6b: bridges v2 (railing terminals / anchor blocks, cornice, footways, pier on footing, wing walls, weathered materials),
  blood v6 = dark crimson (NB: judge blood / ground colours in BATTLE - the deploy-zone overlay tints everything in deploy screenshots),
  bug hunt v1 (tools/dev/bughunt.mjs <map> <s>: page errors, NaN / off-map / sunk / floating units, stuck men + vehicles; all 8 maps
  clean after: vehicle stuck recovery escalates (vehicle.js stuckN), squads placed on ground height), anim v13
  (tools/blender/soldiers/armfix_glb.py: armfix re-solve on shipped clips with wider hand caps - applied to dismount_door, hatch_exit,
  hatch_exit_tank, hatch_exit_btr; NOT to atgm_* (hands hold the launcher: needs 60 deg hand moves) / medevac / deaths / grenade
  window - those need re-posing by hand). check_anims.py needs the build cache (.cache/weapons_info.json): use arms_check.py.
- Session 6c: bridges v3 (pier pads go with the pier; only fire missions / strikes (combat.barrage) damage a bridge), riders' ride
  clip rate scales with vehicle speed (no jostle while parked), objective rings draped over ground / road height (polygon offset
  -8, renderOrder 5: roads no longer flicker over them), no `hang` slabs at bomb-crater rims (nothing above held them), ruins v4
  (tools/blender/env/pile_panel_fix.py, run ONCE: collapse_pile_small's window panel leant on the slab stack, was floating).
  Floating rural chimneys: NOT reproduced on farmland / Robotyne / generated maps, near or with far LODs forced (the generated
  `rural` map has no houses) - needs the owner's photo / spot. Soldier kit (goggles / vest / boots) waits on reference photos.
- Session 6d (on main): flames v3 (flames.js: wind lean, base glow sprite, nearest-first, cap 480), markers v3 (game.paintRing: shader
  band, control arc), rails v7 (real.js prepRails: joined / resampled / relaxed OSM rails, pushed off roads; furniture, poles, dugouts
  check railNear), float pass v1 (city.restStable / restOn `q`: blown-off turrets lie in their lowest-centre attitude, the top 30 % of
  the turret (roof cage, sights) may sink - it cannot hold the turret up), net v12 (battle.js: EVERY event st() numbers must be in
  STATE_EV + the length table ('br' was missing and froze world damage on the joiner); 'cs' section collapse; pushOver trees; riders
  pinned to their hull in the hull frame; host death clip; squad rows carry carrier / building / cellar; joiner orderSmoke /
  toggleCellar / deployMount reach the host; map fires re-seeded). tools/mp_sync.mjs 90 city: no desyncs.
- Session 6e (on main): busy v1 (combat.js soldierCombat: no firing while dragging / holding a slung rifle (medevac driver pull:
  s.holdSlung) / jumping / hatch, nor crawling or limping on the move), shrapnel v1 (combat.js fragHits: invisible fragments beyond
  the blast radius - Poisson hits by stance area, one LOS per fragment via nav.occluded, house / panel-block cover), AI v10 (squad.js
  leaderTick early team swap + displace(): one man at a time moved to better cover 3-9 m away inside the ordered area, never forward),
  limp v2 (limp_from_walk.py, run once on the git original GLB), UI v2 (10 px floors, brighter --t-2/--t-3, IBM Plex Mono = 'SMO Mono'
  self-hosted, all canvas text in Barlow / SMO Cond, fonts preloaded in main.js), anim v14 (soldier.js GAIT_PHASE: gait changes keep
  the foot phase; turnStepT: turning on the spot steps round), kit v5 (ua_kit_v5.py: UA uniforms A/B + helmet covers MultiCam - MM-14
  pixels alias at the atlas's 3-4 mm/texel; refs 47th Mech Bde on Commons), faces v2 (faces_v2.py, UA + RU: brows / lips / stubble
  painted from the head geometry - run on the git original), tape_lift.py (tape bands out of the sleeve cloth; run ONCE).
  Perf: never call updateMatrixWorld(true) before getWorldPosition (it already updates the parents) - seatWorld was 7 % of a battle.
  Wikimedia Commons API works from here with a generic User-Agent and a few seconds between requests (search + thumburl downloads).
- Session 7 (on main): faces v3 (faces_v2.py: brows from references, smooth, no splotches). Kit v6/v7 tools (numpy, patch the
  shipped GLBs, run on the files as they are on main - not idempotent unless said):
  tools/blender/soldiers/skinpose.py = LBS poser of any shipped mesh in any clip (SkinGLB(path).pose(clip, f), .prim(), .skin(),
  nearest_tri) - use it to MEASURE floating / clipping / gaps in poses; band_weights_v3.py (tape bands take the cloth's exact
  weights, idempotent); gear_skin.py (vest / pouches / radio / arm armour take the cloth weights under them, kneepads / groin plate /
  packs ride rigid; LOD1 parts mapped from the nearest LOD0 vertex - v6 without that SHATTERED the LOD1 trousers, check LOD1
  after any weight patch: preview_kit.html `lod=1`); boot_shade.py (run ONCE: LOD1 boots lifted into the trouser cuff - they
  stopped up to 11 cm under the hem = the see-through 'invisible legs'; hidden shaft shaded via COLOR_0, the AO channel the atlas
  materials multiply). camo_tex.accessor reads interleaved views (stride 36: POSITION 0, JOINTS 28, WEIGHTS 32).
  Gore v1 (src/fx/gore.js): combat.explode -> gore.blast(s, at, d, radius): scaled distance Z = d / W^(1/3), W ~ 0.0022 r^3 kg;
  Z < 1.6 a distal limb may go (dead men only), < 1.0 kills + 1-2 limbs, < 0.55 torn apart (+ head 30 %, organs 65 %). A cut
  limb = triangles skinned > 50 % to the bones below the cut, CPU-skinned once (getVertexPosition) into a rigid gib; on the body
  the cut bone is scaled to 0.001 and a stump (flesh dome + bone + shreds) is parented to its parent bone (rest rotations are
  identity, so bone-local = model axes). Gibs: rigid steps, lie-down torque, exact rest on their lowest vertex, frozen; drops
  (instanced), heartbeat spurts, pool + downhill runnel through fx/blood.js add(). `?gore=0` off. Not networked (visual only).
  tools/dev/goretest.mjs <map> <out> [radius] [dist] = burst beside a man + close screenshots.
  Voices v2: assets/audio/human scream_* (new key 'scream'), wounded_* (moans / groans / breathing / coughs; the old set was never
  played), death_04+, pain_27+ - CC0 Freesound (credits.json); squad.js: a critical man screams the first seconds (longer after a
  blast / heavy round), then moans every few s, weaker as he bleeds out. Freesound search pages work from here
  (`/search/?q=..&f=license:"Creative Commons 0"`, previews cdn.freesound.org/previews/.../ID_USER-hq.mp3).
  Fleck tone (tools/blender/soldiers/fleck_tone.py, applied to soldier_ua.glb ONLY - EMR's pale pixels are its pattern): near-white
  MultiCam flecks in the atlas cloth pulled toward the surround (a guess at the owner's 'sharp triangles' - no shard geometry found
  at LOD0; ask for a photo if it persists). Gore gibs fly in ~1/30 s substeps; launch height capped (a shin went 20 m up).
- Session 8 (on main): no earth clods in explosions (particles.js: shards only; thrown earth = the soil jets). Anim v15
  (tools/blender/soldiers/twist_rebake.py, idempotent, applied): hand roll about the forearm re-chosen per frame among its 360 deg
  branches (DP, continuous, +-150 where possible) = no hand spinning round between grips; ArmTwist / ForeArmTwist / Elbow / Shoulder
  helpers re-derived with NO fade (the old 100-180 deg fade left supinated grips wrung at the wrist); soldierPose.js driveTwist
  keeps the runtime twist continuous too (cont()). atgm_pack_stugna's right hand still spans > 360 deg: needs re-posing.
  Gore kit v2 (gore.js goreKit(): procedural seamless textures + normal maps, cube-sphere organs with smoothed normals, torn stump =
  lobed muscle cross-section + fat ring + ragged soaked sleeve + splintered bone / marrow); tools/dev/organs.html = studio sheet of
  every organ (`?cell=N`), render with VW/VH env on pvgame.mjs; goretest.mjs: ORGANS=1 forces an evisceration, T = sim seconds,
  close-ups <out>_<k>_{body,stump,limb,organ,spread}.jpg (camera placed directly: the RTS camera's near plane is 0.5 m).
  Gore v3 (organs): gore.js Rope = intestine as verlet rope (segment + loose bend target = mesentery curl so it coils, no
  self-passing, torso capsule from Hips->Spine1, ground friction; tube rebuilt on a Catmull-Rom with parallel-transport frames),
  the small bowel tied to bellyWound() (stump flesh / fat / ragged cloth on the Spine bone, facing the burst) so loops spill out of
  a torn uniform and follow the body; organ(kind) = liver wedge / lung lobe with torn faces (twoSided groups), bean kidney with
  hilum vessels + fat; soft organs: no bounce, landing wobble (scale along the near-vertical axis), slump baked at rest; tri() =
  triplanar map + whiteout normal map (no UV seams) on organ bodies. city.decalTop(): crater decal cards (now 3.5 cm above the
  highest ground under them, was 6-9 cm and swallowed anything lying in a crater) - gore pieces rest on them.
  city.clearPlants(x, z, r): grass clumps zeroed inside a new crater. Gear: armor_groin is half-rigid now (gear_skin.py, like the
  kneepads); a cloth 'tuck' under the vest was tried and measured no better (dropped). Remaining gear clipping per gearclip is mostly
  ARMS through the front / side pouches and the groin flap in aim_crouch / aim_stand / run_rifle = pose work, not weights.
- The soldier GLBs cannot be rebuilt in a fresh container (tools/blender/soldiers/.cache has no body.pkl): patch the shipped GLB
  (band_weights.py, mount_legfix.py) or add runtime meshes (sling_shoulder.json) instead.
- Owner's queue (his words, Nov 2026; DONE since: CI units, dugout entrances, tile maps + new map types, defence system): CI-point special units - "model the CI vehicles using references" (VDV platoons,
  Hind strike with crash physics that can be shot down, Leopard; LP deduction when their casualties are high; 'CI' meaning still
  unconfirmed); animate pushing the dead medevac driver out of the seat; high-crawl clip "still really bad" + body parts swelling / twisting / shrinking in many clips; better destroyed apartment blocks + damage "based off satellite images"; campaign tiles -> maps
  (open land and small towns = farmland map, cities without their own map = city map) + new map types: river map, generic rural
  map (tree lines, fields, roads, trenches), grey-zone map (mud, few trees, ruins, trenches, stumps - only if accurate for some
  tile); BTR cope cages accuracy + more work on the BTR-82A turret (measurements, side profiles); defence system (defenders place
  units on objectives / trenches at deploy, attackers' staging grounds further back so they cannot be camped: maps a little
  bigger, still square); campaign-map AI (asked for an example); ATGM pickup in campaign / versus.
- Open complaints not yet resolved: "Avdiivka doesn't look like Avdiivka" (ask for a specific spot/photo), general lag on
  the owner's machine (measure again after changes), docs/TODO.md backlog.

## Mount v4 / v5 status
- PUSHED (mount v4): organic layer in clips_mount.py on top of the v3 keys (weight shift, anticipation + settle, spine/head/arm
  overlap, varied timing, head look-at, breathing/sway; `ORG['on']=False` = exact v3) + per-man playback rate 0.92–1.08
  (squad.js sets it when the climb starts and stretches the clip timer to match; soldier.js plays the clip at that rate).
- All 11 mount_* clips pass mount_check; check_anims 10/11: mount_deck_rear_t72b3's last frame is 3.6° off ride_sit_edge
  (left hand; pre-existing, hidden by the 0.12 s blend in game).
- Softened layers on mount_deck_tank (T-72AV: no weight shift / arm lag — least lively), BMP-3 (smaller settle), rear BTR
  (right-arm lag only), rear T-72AV (no knee lift).
- Not yet judged by the owner in game. If they still call it un-organic, the next step is changing the choreography
  (v3 key poses), not more layers. Motion capture (CMU) was tried and dropped at the owner's request.
- Mount v5 (leg fix): tools/blender/soldiers/mount_legfix.py re-plans the leg swings of the 9 mount_deck_* clips IN the shipped
  soldier_anims.glb (numpy + scipy only, no body.pkl / Blender): the v3 choreography carried the legs between holds through
  impossible hips (left thigh 70-75 deg out to the side, right thigh 85-105 deg behind the pelvis, trailing leg locked straight).
  Holds, trunk and arms are untouched; only UpLeg / Leg / Foot rotation tracks of flagged swings are rewritten in place, each
  re-plan is kept only if it passes rotation / hull / ground / knee checks. Run it ONCE after any rebuild of the mount clips
  (not idempotent), then mount_check.py. Previews without Blender: `npm i` (three) + link playwright into node_modules, then
  tools/blender/soldiers/pvgame.mjs "page:/tools/blender/soldiers/preview_vehicle.html?clip=...&veh=...&vp=...&vyaw=...&ts=...".
- Mount v7 (Nov 2026 s6): deck climbs play on a time warp (soldier.js mountWarp(): phases from the Hips track - wind-up 2.1x, climb
  1.35x, on-deck turn / sit 2.0x, ~4.2 s); the next man on a shared entry starts once the one ahead is on_deck / inside; Bradley ramp
  men file in 1.4 m apart. `node tools/dev/mounttime.mjs city` = per-man start / aboard times (dismount, remount).
- Mount v8 knees (s6): the mount_* clips swung knees out 60-104 deg from the pelvis front (thigh twist up to 217 deg) = 'legs twist'.
  tools/blender/soldiers/mount_kneefix.py (run ONCE after mount_legfix.py; patches UpLeg tracks in the shipped GLB): hip + ankle kept,
  knee swung about the hip->ankle line to <= 40 deg off a pole 18 deg outward of the pelvis front; mount_check 11/11 clean.
  `node tools/dev/mountshot.mjs city <out> btr 12` (env YAW=1.45 = side view) = in-game frames of one man climbing.
- The on-deck turn-and-sit still has a wide squat on some hulls (feet shuffle there, so most of it is left as authored).
- Scripted UA-city mount test is flaky (one BTR-80 squad sometimes never starts climbing) — cause not found; look at
  squad.js mount entry/arrival logic if the owner reports men not boarding.
- Session 9 (on main): aim v1 (soldierPose.js, near aiming men < 45 m, `GRIP.on` / `AIM.on` false = off): gripHand() puts the support hand
  on the handguard by geometry (hand frame measured on the 'hands' mesh at bind, palm cupping from below-left, finger paddle
  curled, thumb along the near side; PKM: folded bipod legs under the gas tube; the vertical-grip ak74o keeps its clip hand) and
  aimHead() pushes the head forward (neck bent, head tipped up, face ~28 deg below level) with the eye ON the sight line - the clips
  bowed the head 50 deg and still held the eye 3.6 cm above the sights; the residual moves the rifle (right-arm IK, aim kept).
  tools/dev/aim.html = close-ups / metrics (`clips= i= view=side|rts|top|front|left|under focus= grip={json} aim={json}`), `opt=N`
  random-searches GRIP against CPU-skinned hand vertices vs the handguard section (`loc=` local, `kw=` wrap weight).
  tools/blender/soldiers/strip_rifle_strap.py (applied): the taut sling modelled along the left side of every rifle collapsed (the
  support arm cut through it); slung rifles keep the runtime shoulder strap.
- Mag v2 (src/game/magazine.js, rebuildMags() from prepareSoldierAssets): the AK 'magazine' / 'magazine_LOD1' meshes are replaced at
  load by a swept constant-depth arc (70 x 30 mm, ~215 mm along the arc, R 0.34 m, 5 deg lean at the well, ribbed side panels,
  floorplate, lugs); plum on the AK-74M, black polymer on the optic AK / AK-12. Same node, so magTick / reloads are unchanged.
- Balaclava v2 (s9): src/game/balaclava.js clones the atlas material for the balaclava presets (LOD0 only) and discards knit
  fragments (knit = ONE atlas texel, so the uv identifies it exactly) inside a superellipse round the eyes = smooth slot per pixel;
  tools/blender/soldiers/balaclava_rim.py (applied, idempotent) moved the face-skin rim spikes out under the knit (the skin under
  a balaclava is trimmed - past its rim the head is EMPTY, so a slot bigger than the skin shows the knit's back faces). Slot
  centres per preset must match in both files. LOD1 is left as it was (geometry patches made it worse).
- Gear v8 (s9): src/game/gearKit.js rebuildGear() (prepareSoldierAssets, UA GLB, LOD0 presets only): the boxy pouch parts
  (pouches_front / _side / _assault / _back + their mags / hardware / red-cross pieces) are cut out of every combo mesh and
  replaced IN THE SAME MESH by built pouches of the same footprint (RoundedBox bodies with stuffed panels, flaps, buckles,
  PALS rows, IFAK red cross, admin pouch velcro + zip, open-top AK mag pouches with mag v2 tops + bungee + pull tab); uv =
  atlas texels (MultiCam tile / coyote / black / mag / red), skin weights from the nearest old vertex of the same pouch. Built
  once, shared by every preset (~0.1-0.5 s at load, +4.7-5.6k verts per preset). Tourniquet + drinking tube stay as modelled.
  aim.html `bind=1` (bind pose) / `old=1` (globalThis.__noGearV8 = old kit) for comparisons; nrb.mjs prints gearMs / gearAdd.
- Gear v8.1 (s9): the 'mag2' pouches are 75 x 47-57 mm = single AK pouches: one mag, broad side to the carrier (gearKit magTop
  `turn`); v8 stood two mags edge-on pointing out of the chest (owner: 'mags are sideways'). aim.html `dims=1` prints the groups.
- Bridges v4 (s9): bridges.js collapse() starts a fall instead of snapping: the pier (+ footing) is blown out (rubble blocks
  beside the deck), each half is a slab hinged at the BOTTOM of its beam ends on the abutment seat (b.P), swung down by gravity
  (3 g cos th / 2 L, 4 substeps) until its underside meets terrain.heightAt (ground up in the beams = bank fill, ignored) or the
  other half (only past 0.1 rad: the ends crush past each other at the joint); bounce 0.2, seeded delays (host = joiner).
  Bridges.tick(dt) from game.js; impact(): splashes / waterBurst / chunks (local fx on every client), dust + sfx 'collapse' +
  wrecking the vehicles / hitting the men on that half on the host only. city.groundHeight follows the fallen slab (slabY), so
  men and wrecks ride it down (tick re-seats the recorded vehicles + sync()); waterY is null over a slab above water.
  real.js cuts the channel flat to the bed under every deck (crisp ditch lines, terrain `crisp`) with concrete retaining walls
  along both sides (bridges.js build), and the channel's water strip is widened to reach the abutments.
  fx.fragment(kind, ..., s, floor, waterY): pieces splash into water and sink to the floor. tools/dev/bridgefall.mjs <out> = frames.
- Grip v2 (s9): weapons.py _ak_grip lofts the pistol grip between FRONT / BACK side-profile curves (~20 deg rake, palm swell, heel
  flare, bottom square to the axis, egg sections); AK-12 2020 = slimmer grip + moulded polymer trigger guard; AK-74M lower handguard
  4 flat-topped ribs. Rebuild: `WOUT=<dir> python3 tools/blender/soldiers/weapons.py ak74m ak12 ak74m_optic`, copy into assets/soldiers,
  then `python3 tools/blender/soldiers/strip_rifle_strap.py` (the build re-adds the taut strap). Trigger hand: soldierPose.js RGRIP
  (finger / thumb bone locals applied after the clip to near men holding an AK) - the clips' finger paddle stuck out flat past the
  grip with the thumb inside the receiver. The hand rig has one finger hinge mid-palm + one 8 cm on, so a tight wrap is impossible:
  fingers lie across the left side, thumb forward along the right of the receiver. Tools: tools/dev/gunsdf.py (weapon SDF grid),
  aim.html `rq=[[fb],[f1],[th]]` (rotation vectors) / `wofs=` / `rhdump=1` / `ropt=` (`grid=1`).
