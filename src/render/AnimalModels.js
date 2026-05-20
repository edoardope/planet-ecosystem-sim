import * as THREE from 'three';

// ─── Procedural low-poly stylised animal models ──────────────────────────
// One merged BufferGeometry per species, suitable for InstancedMesh.
// Each model uses LOCAL +Y up, LOCAL +Z forward. AnimalRenderer rotates each
// instance so local-up aligns with surface normal and local-forward with the
// animal's heading.
//
// Aesthetic: rounded ellipsoids for bodies (scaled spheres), cylinders for
// legs/necks, cones for noses/beaks/horns. Small black eyes for life. Per-part
// shade differentiates belly / accent details from base color. Per-instance
// tint (from genome colorR/G/B) layers on top.

// ─── Geometry helpers ────────────────────────────────────────────────────

// Reusable ellipsoid: sphere scaled along XYZ. Good for bodies/heads.
function ellipsoid(rx, ry, rz, segments = 8, rings = 6) {
  const g = new THREE.SphereGeometry(1, segments, rings);
  g.scale(rx, ry, rz);
  return g;
}

function cyl(rTop, rBot, h, segs = 6) {
  return new THREE.CylinderGeometry(rTop, rBot, h, segs);
}

function cone(r, h, segs = 6) {
  return new THREE.ConeGeometry(r, h, segs);
}

// Tiny black eye
function eye(r = 0.07) {
  return { geo: new THREE.SphereGeometry(r, 6, 4), shade: 0.0 };
}

// ─── Merge helper (unchanged from previous version) ──────────────────────

function mergeParts(parts) {
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _s = new THREE.Vector3(1, 1, 1);
  const _p = new THREE.Vector3();

  let totalPos = 0, totalIdx = 0;
  const xformed = [];
  for (const part of parts) {
    const g = part.geo.clone();
    _p.fromArray(part.pos ?? [0, 0, 0]);
    _e.set(...(part.rot ?? [0, 0, 0]));
    _q.setFromEuler(_e);
    _s.fromArray(part.scale ?? [1, 1, 1]);
    _m.compose(_p, _q, _s);
    g.applyMatrix4(_m);
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    const shade = part.shade ?? 1.0;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[i * 3 + 0] = shade;
      col[i * 3 + 1] = shade;
      col[i * 3 + 2] = shade;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    xformed.push(g);
    totalPos += n;
    totalIdx += g.index ? g.index.count : n;
  }

  const positions = new Float32Array(totalPos * 3);
  const normals   = new Float32Array(totalPos * 3);
  const colors    = new Float32Array(totalPos * 3);
  const indices   = new Uint32Array(totalIdx);
  let posOff = 0, idxOff = 0, vBase = 0;
  for (const g of xformed) {
    positions.set(g.attributes.position.array, posOff * 3);
    normals  .set(g.attributes.normal.array,   posOff * 3);
    colors   .set(g.attributes.color.array,    posOff * 3);
    const n = g.attributes.position.count;
    if (g.index) {
      const ia = g.index.array;
      for (let i = 0; i < ia.length; i++) indices[idxOff++] = ia[i] + vBase;
    } else {
      for (let i = 0; i < n; i++) indices[idxOff++] = vBase + i;
    }
    posOff += n;
    vBase  += n;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal',   new THREE.BufferAttribute(normals,   3));
  merged.setAttribute('color',    new THREE.BufferAttribute(colors,    3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

// ─── Per-species models ──────────────────────────────────────────────────

/** Rabbit — round body, long upright ears, big head with face, fluffy tail. */
function buildRabbit() {
  return mergeParts([
    // Body — round, slightly elongated
    { geo: ellipsoid(0.55, 0.55, 0.75),   pos: [0, 0.55, 0] },
    // Belly highlight
    { geo: ellipsoid(0.40, 0.30, 0.55),   pos: [0, 0.30, 0.05], shade: 1.35 },
    // Head
    { geo: ellipsoid(0.45, 0.42, 0.45),   pos: [0, 0.90, 0.55] },
    // Cheeks (slightly puffy)
    { geo: ellipsoid(0.18, 0.18, 0.18),   pos: [-0.25, 0.78, 0.75], shade: 1.15 },
    { geo: ellipsoid(0.18, 0.18, 0.18),   pos: [ 0.25, 0.78, 0.75], shade: 1.15 },
    // Nose
    { geo: ellipsoid(0.06, 0.05, 0.08),   pos: [0, 0.85, 0.98], shade: 0.4 },
    // Eyes
    { ...eye(0.08), pos: [-0.20, 1.00, 0.85] },
    { ...eye(0.08), pos: [ 0.20, 1.00, 0.85] },
    // Long upright ears (cones rotated slightly outward)
    { geo: cone(0.10, 0.85, 5), pos: [-0.18, 1.55, 0.45], rot: [0, 0, -0.15], shade: 1.0 },
    { geo: cone(0.10, 0.85, 5), pos: [ 0.18, 1.55, 0.45], rot: [0, 0,  0.15], shade: 1.0 },
    // Inner ear accent (slightly pink/lighter)
    { geo: cone(0.06, 0.55, 4), pos: [-0.18, 1.50, 0.50], rot: [0, 0, -0.15], shade: 1.4 },
    { geo: cone(0.06, 0.55, 4), pos: [ 0.18, 1.50, 0.50], rot: [0, 0,  0.15], shade: 1.4 },
    // Front legs (small)
    { geo: cyl(0.10, 0.10, 0.30, 5), pos: [-0.22, 0.18,  0.30] },
    { geo: cyl(0.10, 0.10, 0.30, 5), pos: [ 0.22, 0.18,  0.30] },
    // Back legs (stronger, slightly tucked)
    { geo: cyl(0.14, 0.14, 0.35, 5), pos: [-0.28, 0.20, -0.25] },
    { geo: cyl(0.14, 0.14, 0.35, 5), pos: [ 0.28, 0.20, -0.25] },
    // Fluffy white tail
    { geo: ellipsoid(0.22, 0.22, 0.22, 6, 5), pos: [0, 0.55, -0.78], shade: 1.6 },
  ]);
}

/** Deer — slim graceful body on tall thin legs, long neck, branching antlers. */
function buildDeer() {
  return mergeParts([
    // Main body (longer than tall)
    { geo: ellipsoid(0.55, 0.55, 1.05),   pos: [0, 1.25, 0] },
    // Belly lighter
    { geo: ellipsoid(0.45, 0.30, 0.85),   pos: [0, 1.00, 0.05], shade: 1.25 },
    // Neck — angled cylinder going forward-up
    { geo: cyl(0.20, 0.28, 0.85, 6), pos: [0, 1.75, 0.65], rot: [-0.55, 0, 0] },
    // Head
    { geo: ellipsoid(0.30, 0.30, 0.50),   pos: [0, 2.05, 1.20] },
    // Snout
    { geo: ellipsoid(0.20, 0.18, 0.28),   pos: [0, 1.95, 1.55], shade: 0.85 },
    // Nose (small dark)
    { geo: ellipsoid(0.07, 0.06, 0.05),   pos: [0, 1.92, 1.78], shade: 0.2 },
    // Eyes
    { ...eye(0.07), pos: [-0.17, 2.10, 1.42] },
    { ...eye(0.07), pos: [ 0.17, 2.10, 1.42] },
    // Ears (small cones angled outward)
    { geo: cone(0.13, 0.30, 5), pos: [-0.25, 2.30, 1.05], rot: [0, 0, -0.4], shade: 0.85 },
    { geo: cone(0.13, 0.30, 5), pos: [ 0.25, 2.30, 1.05], rot: [0, 0,  0.4], shade: 0.85 },
    // Antlers — main branch + 2 prongs each
    { geo: cyl(0.05, 0.06, 0.55, 4), pos: [-0.18, 2.55, 1.15], rot: [0.0, 0, -0.2], shade: 0.5 },
    { geo: cyl(0.04, 0.04, 0.30, 4), pos: [-0.32, 2.78, 1.20], rot: [0.3, 0, -0.6], shade: 0.5 },
    { geo: cyl(0.04, 0.04, 0.30, 4), pos: [-0.10, 2.85, 1.05], rot: [0.2, 0, -0.1], shade: 0.5 },
    { geo: cyl(0.05, 0.06, 0.55, 4), pos: [ 0.18, 2.55, 1.15], rot: [0.0, 0,  0.2], shade: 0.5 },
    { geo: cyl(0.04, 0.04, 0.30, 4), pos: [ 0.32, 2.78, 1.20], rot: [0.3, 0,  0.6], shade: 0.5 },
    { geo: cyl(0.04, 0.04, 0.30, 4), pos: [ 0.10, 2.85, 1.05], rot: [0.2, 0,  0.1], shade: 0.5 },
    // 4 thin tall legs
    { geo: cyl(0.10, 0.08, 1.10, 5), pos: [-0.32, 0.55,  0.65], shade: 0.9 },
    { geo: cyl(0.10, 0.08, 1.10, 5), pos: [ 0.32, 0.55,  0.65], shade: 0.9 },
    { geo: cyl(0.10, 0.08, 1.10, 5), pos: [-0.32, 0.55, -0.65], shade: 0.9 },
    { geo: cyl(0.10, 0.08, 1.10, 5), pos: [ 0.32, 0.55, -0.65], shade: 0.9 },
    // Hooves (darker tips)
    { geo: cyl(0.10, 0.10, 0.10, 5), pos: [-0.32, 0.05,  0.65], shade: 0.3 },
    { geo: cyl(0.10, 0.10, 0.10, 5), pos: [ 0.32, 0.05,  0.65], shade: 0.3 },
    { geo: cyl(0.10, 0.10, 0.10, 5), pos: [-0.32, 0.05, -0.65], shade: 0.3 },
    { geo: cyl(0.10, 0.10, 0.10, 5), pos: [ 0.32, 0.05, -0.65], shade: 0.3 },
    // Short upward tail
    { geo: ellipsoid(0.10, 0.18, 0.10),   pos: [0, 1.45, -1.05], shade: 1.4 },
  ]);
}

/** Wolf — lean predatory build, pointed muzzle, alert ears, long tail. */
function buildWolf() {
  return mergeParts([
    // Body — long lean ellipsoid
    { geo: ellipsoid(0.45, 0.50, 1.05),   pos: [0, 0.85, 0] },
    // Belly highlight
    { geo: ellipsoid(0.35, 0.25, 0.85),   pos: [0, 0.62, 0.05], shade: 1.20 },
    // Shoulders bulge
    { geo: ellipsoid(0.48, 0.42, 0.38),   pos: [0, 1.00, 0.55] },
    // Head — wedge-ish
    { geo: ellipsoid(0.35, 0.35, 0.45),   pos: [0, 1.15, 1.05] },
    // Muzzle — elongated forward
    { geo: ellipsoid(0.22, 0.20, 0.40),   pos: [0, 1.00, 1.50], shade: 0.85 },
    // Nose
    { geo: ellipsoid(0.08, 0.07, 0.08),   pos: [0, 1.02, 1.78], shade: 0.2 },
    // Eyes (predatory yellow → set as bright shade, instance tint may color)
    { ...eye(0.07), pos: [-0.15, 1.22, 1.32] },
    { ...eye(0.07), pos: [ 0.15, 1.22, 1.32] },
    // Pointed alert ears
    { geo: cone(0.10, 0.30, 4), pos: [-0.22, 1.55, 0.95], rot: [-0.1, 0, -0.15], shade: 0.85 },
    { geo: cone(0.10, 0.30, 4), pos: [ 0.22, 1.55, 0.95], rot: [-0.1, 0,  0.15], shade: 0.85 },
    // 4 legs
    { geo: cyl(0.13, 0.11, 0.80, 5), pos: [-0.30, 0.40,  0.65] },
    { geo: cyl(0.13, 0.11, 0.80, 5), pos: [ 0.30, 0.40,  0.65] },
    { geo: cyl(0.13, 0.11, 0.80, 5), pos: [-0.30, 0.40, -0.65] },
    { geo: cyl(0.13, 0.11, 0.80, 5), pos: [ 0.30, 0.40, -0.65] },
    // Long bushy tail (curving up slightly)
    { geo: ellipsoid(0.14, 0.14, 0.55), pos: [0, 1.00, -1.20], rot: [0.4, 0, 0], shade: 0.95 },
  ]);
}

/** Bear — massive body, big rounded head, small ears, short legs. */
function buildBear() {
  return mergeParts([
    // Body — chunky barrel
    { geo: ellipsoid(0.75, 0.75, 1.00),   pos: [0, 0.95, 0] },
    // Hump/shoulders (bears have distinctive shoulder bulge)
    { geo: ellipsoid(0.62, 0.55, 0.55),   pos: [0, 1.30, 0.40] },
    // Head — big sphere
    { geo: ellipsoid(0.55, 0.55, 0.60),   pos: [0, 1.40, 1.05] },
    // Snout
    { geo: ellipsoid(0.30, 0.25, 0.30),   pos: [0, 1.20, 1.45], shade: 0.80 },
    // Nose
    { geo: ellipsoid(0.13, 0.10, 0.10),   pos: [0, 1.20, 1.72], shade: 0.2 },
    // Eyes (small for bears)
    { ...eye(0.07), pos: [-0.22, 1.50, 1.40] },
    { ...eye(0.07), pos: [ 0.22, 1.50, 1.40] },
    // Round ears (hemispheres on top of head)
    { geo: ellipsoid(0.18, 0.18, 0.15),   pos: [-0.38, 1.80, 1.00], shade: 0.95 },
    { geo: ellipsoid(0.18, 0.18, 0.15),   pos: [ 0.38, 1.80, 1.00], shade: 0.95 },
    // 4 thick short legs
    { geo: cyl(0.25, 0.25, 0.60, 6), pos: [-0.50, 0.30,  0.55] },
    { geo: cyl(0.25, 0.25, 0.60, 6), pos: [ 0.50, 0.30,  0.55] },
    { geo: cyl(0.25, 0.25, 0.60, 6), pos: [-0.50, 0.30, -0.55] },
    { geo: cyl(0.25, 0.25, 0.60, 6), pos: [ 0.50, 0.30, -0.55] },
    // Paws (darker bottoms)
    { geo: ellipsoid(0.25, 0.10, 0.32),   pos: [-0.50, 0.05,  0.55], shade: 0.4 },
    { geo: ellipsoid(0.25, 0.10, 0.32),   pos: [ 0.50, 0.05,  0.55], shade: 0.4 },
    { geo: ellipsoid(0.25, 0.10, 0.32),   pos: [-0.50, 0.05, -0.55], shade: 0.4 },
    { geo: ellipsoid(0.25, 0.10, 0.32),   pos: [ 0.50, 0.05, -0.55], shade: 0.4 },
  ]);
}

/** Eagle — streamlined body, wide spread wings, sharp beak, fanned tail. */
function buildEagle() {
  return mergeParts([
    // Body — streamlined
    { geo: ellipsoid(0.30, 0.32, 0.85),   pos: [0, 0, 0.05] },
    // Belly (lighter feathers)
    { geo: ellipsoid(0.25, 0.18, 0.65),   pos: [0, -0.12, 0.08], shade: 1.4 },
    // Head
    { geo: ellipsoid(0.25, 0.27, 0.27),   pos: [0, 0.18, 0.85], shade: 0.85 },
    // Eyes (fierce predator eyes)
    { ...eye(0.07), pos: [-0.16, 0.20, 0.95] },
    { ...eye(0.07), pos: [ 0.16, 0.20, 0.95] },
    // Sharp curved beak
    { geo: cone(0.10, 0.32, 4), pos: [0, 0.05, 1.18], rot: [Math.PI / 2 + 0.2, 0, 0], shade: 0.45 },
    // Wings — wide flat angled triangles (cones with flat top)
    // Left wing
    { geo: ellipsoid(1.10, 0.06, 0.55),   pos: [-1.00, 0.05, 0.0], rot: [0, 0, -0.10], shade: 0.85 },
    // Right wing
    { geo: ellipsoid(1.10, 0.06, 0.55),   pos: [ 1.00, 0.05, 0.0], rot: [0, 0,  0.10], shade: 0.85 },
    // Wing tips (darker primaries)
    { geo: ellipsoid(0.40, 0.04, 0.25),   pos: [-1.85, 0.02, -0.15], rot: [0, 0, -0.15], shade: 0.45 },
    { geo: ellipsoid(0.40, 0.04, 0.25),   pos: [ 1.85, 0.02, -0.15], rot: [0, 0,  0.15], shade: 0.45 },
    // Tail fan (wide flat)
    { geo: ellipsoid(0.45, 0.04, 0.35),   pos: [0, -0.05, -0.85], shade: 0.80 },
    // Talons hint (small dark blob under body)
    { geo: ellipsoid(0.10, 0.10, 0.20),   pos: [0, -0.30, 0.10], shade: 0.4 },
  ]);
}

/** Fish — torpedo body, tail fork, dorsal + pectoral fins, side eyes. */
function buildFish() {
  return mergeParts([
    // Main streamlined body
    { geo: ellipsoid(0.40, 0.45, 0.95),   pos: [0, 0, 0] },
    // Belly highlight
    { geo: ellipsoid(0.30, 0.25, 0.70),   pos: [0, -0.18, 0.05], shade: 1.5 },
    // Eyes (fish eyes on sides of head)
    { ...eye(0.08), pos: [-0.32, 0.10, 0.55] },
    { ...eye(0.08), pos: [ 0.32, 0.10, 0.55] },
    // Mouth (dark slit)
    { geo: ellipsoid(0.06, 0.04, 0.08), pos: [0, -0.08, 0.95], shade: 0.3 },
    // Dorsal fin (triangle on top)
    { geo: cone(0.04, 0.45, 3), pos: [0, 0.55, 0.10], rot: [Math.PI / 2 - 0.3, 0, 0], shade: 0.8 },
    // Tail fork (vertical split tail)
    { geo: cone(0.04, 0.35, 3), pos: [0, 0.20, -1.10], rot: [-Math.PI / 2 + 0.4, 0, 0], shade: 0.8 },
    { geo: cone(0.04, 0.35, 3), pos: [0, -0.20, -1.10], rot: [ Math.PI / 2 - 0.4, 0, 0], shade: 0.8 },
    // Pectoral fins (small side fins)
    { geo: ellipsoid(0.30, 0.04, 0.18),   pos: [-0.42, -0.05, 0.20], rot: [0, 0, -0.2], shade: 0.8 },
    { geo: ellipsoid(0.30, 0.04, 0.18),   pos: [ 0.42, -0.05, 0.20], rot: [0, 0,  0.2], shade: 0.8 },
  ]);
}

/** Dolphin — sleek streamlined, distinctive rostrum, curved dorsal fin, horizontal fluke. */
function buildDolphin() {
  return mergeParts([
    // Main body — long sleek torpedo
    { geo: ellipsoid(0.55, 0.55, 1.30),   pos: [0, 0, 0] },
    // Belly (much lighter — dolphins are sharply countershaded)
    { geo: ellipsoid(0.45, 0.30, 1.05),   pos: [0, -0.22, 0.05], shade: 1.55 },
    // Rostrum (forward beak)
    { geo: cone(0.18, 0.50, 6), pos: [0, -0.05, 1.55], rot: [Math.PI / 2, 0, 0], shade: 0.95 },
    // Tip of rostrum (darker)
    { geo: ellipsoid(0.08, 0.08, 0.10), pos: [0, -0.05, 1.78], shade: 0.7 },
    // Eyes
    { ...eye(0.08), pos: [-0.40, 0.15, 0.95] },
    { ...eye(0.08), pos: [ 0.40, 0.15, 0.95] },
    // Smile crease (mouth line — small dark)
    { geo: ellipsoid(0.05, 0.03, 0.12), pos: [-0.30, -0.05, 1.30], shade: 0.6 },
    { geo: ellipsoid(0.05, 0.03, 0.12), pos: [ 0.30, -0.05, 1.30], shade: 0.6 },
    // Curved dorsal fin
    { geo: cone(0.05, 0.55, 3), pos: [0, 0.65, 0.0], rot: [Math.PI / 2 - 0.4, 0, 0], shade: 0.85 },
    // Horizontal tail fluke (dolphins have horizontal tails)
    { geo: ellipsoid(0.55, 0.05, 0.30),   pos: [0, 0, -1.55], shade: 0.85 },
    // Pectoral flippers (back-swept)
    { geo: ellipsoid(0.45, 0.05, 0.25),   pos: [-0.55, -0.10, 0.30], rot: [0, 0.3, 0.3], shade: 0.85 },
    { geo: ellipsoid(0.45, 0.05, 0.25),   pos: [ 0.55, -0.10, 0.30], rot: [0,-0.3,-0.3], shade: 0.85 },
  ]);
}

/** Shark — massive predator, prominent dorsal, asymmetric tail, mean eyes, gills. */
function buildShark() {
  return mergeParts([
    // Massive streamlined body
    { geo: ellipsoid(0.65, 0.60, 1.55),   pos: [0, 0, 0] },
    // Belly (sharks are countershaded — white belly)
    { geo: ellipsoid(0.55, 0.30, 1.30),   pos: [0, -0.27, 0.05], shade: 1.6 },
    // Pointed snout
    { geo: cone(0.30, 0.55, 5), pos: [0, -0.05, 1.75], rot: [Math.PI / 2, 0, 0] },
    // Eyes (small mean predator eyes)
    { ...eye(0.07), pos: [-0.45, 0.18, 1.20] },
    { ...eye(0.07), pos: [ 0.45, 0.18, 1.20] },
    // Gill slits (3 dark stripes on each side)
    { geo: ellipsoid(0.03, 0.20, 0.04), pos: [-0.55, 0.05, 0.75], shade: 0.35 },
    { geo: ellipsoid(0.03, 0.20, 0.04), pos: [-0.58, 0.05, 0.60], shade: 0.35 },
    { geo: ellipsoid(0.03, 0.20, 0.04), pos: [-0.60, 0.05, 0.45], shade: 0.35 },
    { geo: ellipsoid(0.03, 0.20, 0.04), pos: [ 0.55, 0.05, 0.75], shade: 0.35 },
    { geo: ellipsoid(0.03, 0.20, 0.04), pos: [ 0.58, 0.05, 0.60], shade: 0.35 },
    { geo: ellipsoid(0.03, 0.20, 0.04), pos: [ 0.60, 0.05, 0.45], shade: 0.35 },
    // Big iconic dorsal fin
    { geo: cone(0.30, 0.95, 4), pos: [0, 0.85, 0.15], rot: [Math.PI / 2 - 0.5, 0, 0], shade: 0.75 },
    // Tail — vertical fin with bigger top lobe (heterocercal)
    { geo: cone(0.05, 0.85, 3), pos: [0, 0.50, -1.75], rot: [-Math.PI / 2 + 0.5, 0, 0], shade: 0.75 },
    { geo: cone(0.04, 0.50, 3), pos: [0, -0.30, -1.65], rot: [ Math.PI / 2 - 0.3, 0, 0], shade: 0.75 },
    // Big back-swept pectoral fins
    { geo: ellipsoid(0.55, 0.05, 0.30),   pos: [-0.70, -0.20, 0.50], rot: [0, 0.3, 0.4], shade: 0.75 },
    { geo: ellipsoid(0.55, 0.05, 0.30),   pos: [ 0.70, -0.20, 0.50], rot: [0,-0.3,-0.4], shade: 0.75 },
  ]);
}

/** Primordial — amorphous bio-blob with tendrils + primitive sensors. */
function buildPrimordial() {
  return mergeParts([
    // Central blob (largest)
    { geo: ellipsoid(0.70, 0.55, 0.70, 7, 5),   pos: [0, 0.50, 0] },
    // Side lobes
    { geo: ellipsoid(0.42, 0.42, 0.42, 6, 4),   pos: [ 0.50, 0.75, 0.20], shade: 0.85 },
    { geo: ellipsoid(0.42, 0.42, 0.42, 6, 4),   pos: [-0.50, 0.75,-0.20], shade: 0.85 },
    { geo: ellipsoid(0.35, 0.35, 0.35, 6, 4),   pos: [ 0.20, 0.95, 0.60], shade: 1.10 },
    // Top tendrils (tentacle stubs)
    { geo: cone(0.10, 0.50, 4), pos: [-0.30, 1.20, -0.10], rot: [-0.4, 0, -0.4], shade: 0.90 },
    { geo: cone(0.10, 0.50, 4), pos: [ 0.30, 1.20, -0.20], rot: [-0.4, 0,  0.4], shade: 0.90 },
    { geo: cone(0.08, 0.40, 4), pos: [ 0.00, 1.40,  0.10], shade: 1.20 },
    // Primitive eye-spot (single light-sensitive patch)
    { geo: ellipsoid(0.12, 0.10, 0.05, 6, 4),   pos: [0, 0.70, 0.75], shade: 0.30 },
    { geo: ellipsoid(0.05, 0.05, 0.03, 5, 4),   pos: [0, 0.72, 0.79], shade: 1.5 },   // glint
  ]);
}

/** Default fallback — generic sphere with a forward "nose" so heading is visible. */
function buildDefault() {
  return mergeParts([
    { geo: ellipsoid(0.55, 0.55, 0.70),   pos: [0, 0.5, 0] },
    { geo: cone(0.20, 0.35, 5), pos: [0, 0.5, 0.85], rot: [Math.PI / 2, 0, 0], shade: 0.7 },
    { ...eye(0.07), pos: [-0.20, 0.65, 0.55] },
    { ...eye(0.07), pos: [ 0.20, 0.65, 0.55] },
  ]);
}

// Lazy cache so we don't rebuild geometries on every sim restart
const _cache = new Map();

/** Returns a single BufferGeometry for the given species name.
 *  Falls back to a generic model if the name isn't recognised. */
export function getAnimalModel(speciesName) {
  if (_cache.has(speciesName)) return _cache.get(speciesName);
  const builder = SPECIES_BUILDERS[speciesName] ?? buildDefault;
  const geo = builder();
  _cache.set(speciesName, geo);
  return geo;
}

const SPECIES_BUILDERS = {
  Rabbit:     buildRabbit,
  Deer:       buildDeer,
  Wolf:       buildWolf,
  Bear:       buildBear,
  Eagle:      buildEagle,
  Fish:       buildFish,
  Dolphin:    buildDolphin,
  Shark:      buildShark,
  Primordial: buildPrimordial,
};

/** Categorise a species name into an animation profile for the renderer. */
export function animationProfileFor(speciesName) {
  if (speciesName === 'Eagle')                                                       return 'fly';
  if (speciesName === 'Fish' || speciesName === 'Dolphin' || speciesName === 'Shark') return 'swim';
  if (speciesName === 'Primordial' || speciesName.startsWith('Primordial-'))         return 'pulse';
  return 'walk';
}
