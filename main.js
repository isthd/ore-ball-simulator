import * as THREE from 'three';

/* =========================================================
   俺ボールシミュレーター — you are the ball.
   タップで跳ねる / 空中でスワイプして移動 / 緑のエリアで大バウンド / 輪郭が緑ならタップでシュート
   ========================================================= */

const $ = (id) => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, l, dt) => lerp(a, b, 1 - Math.exp(-l * dt));
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------- world constants ----------
const GRAV = 15.5;           // measured from the video (rise to the top in 0.58s)
const BALL_R = 0.23;
const HW = 7.5, HL = 14;                       // court half width / half length
const RIM = { x: 0, y: 3.05, z: -12.3, r: 0.45, tube: 0.035 };
const NEAR = { x: 0, y: 3.05, z: 12.3, r: 0.45, tube: 0.035 };
const START = V3(0, BALL_R, 11.7);
const BOUND = { x: 9.2, z0: -15.4, z1: 15.6 };
const SLAM_V = 45;           // a tap drives the ball straight into the floor
const TAP_MIN = 5.6;         // rebound when tapped from rest (~1.2m)
const TAP_MAX = 9.0;         // full rebound (~2.9m)
const REST_E = 0.55;         // untouched bounces die out quickly
const DASH_V = 7.2;          // swipe move speed
const BIG_V = 12.6;          // bounce in the green area (~5.4m)
const SHOOT_Y = 3.5;         // the outline turns green above this height
const HIP = 0.95;
const SLOTS = [[-3.6, -0.6], [0, 0.5], [3.6, -0.6], [-3.9, -4.2], [3.9, -4.2], [0, -6.6]];
// defender strength per difficulty; it also creeps up with every goal
const LEVELS = {
  easy:   { name: 'やさしい', windup: 0.85, speed: 12, range: 5.6, busy: 1, gap: 0.8, reach: 3.6, cool: [2.2, 3.2], lead: 0.35, start: 2, max: 3, hit: 0.28, ramp: 0.8 },
  normal: { name: 'ふつう',   windup: 0.66, speed: 14, range: 6.3, busy: 3, gap: 0.55, reach: 4.0, cool: [1.6, 2.5], lead: 0.5, start: 3, max: 5, hit: 0.29, ramp: 0.8 },
  hard:   { name: 'つよい',   windup: 0.52, speed: 15, range: 7.0, busy: 3, gap: 0.45, reach: 4.4, cool: [1.1, 1.8], lead: 0.75, start: 4, max: 6, hit: 0.31, ramp: 0.6 },
};
let level = LEVELS[localStorage.getItem('oreball-level')] ? localStorage.getItem('oreball-level') : 'normal';
// points needed to win (0 = no limit); every goal / steal is worth 2
const TARGETS = [6, 10, 20, 0];
const savedTarget = localStorage.getItem('oreball-target');
let target = savedTarget !== null && TARGETS.includes(+savedTarget) ? +savedTarget : 10;
function dif() {
  const L = LEVELS[level], g = Math.min(8, Math.floor(game.me / 2)) * L.ramp;
  return {
    windup: L.windup * Math.max(0.72, 1 - g * 0.035),
    speed: L.speed * Math.min(1.15, 1 + g * 0.02),
    range: L.range + Math.min(1.2, g * 0.15),
    busy: Math.min(3, L.busy + (g >= 4 ? 1 : 0)),
    cool: L.cool.map((c) => c * Math.max(0.65, 1 - g * 0.045)),
    lead: Math.min(1, L.lead + g * 0.05),
    hit: L.hit, start: L.start, max: L.max, reach: L.reach + Math.min(0.8, g * 0.1), gap: L.gap * Math.max(0.7, 1 - g * 0.04),
  };
}

// ---------- renderer / scene ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x232a35);
const camera = new THREE.PerspectiveCamera(56, 1, 0.1, 300);

scene.add(new THREE.HemisphereLight(0xf2f5ff, 0x4a4038, 1.7));
const sun = new THREE.DirectionalLight(0xfff4e6, 2.1);
sun.position.set(-6, 30, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 19, bottom: -19, near: 1, far: 80 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

let portrait = 0; // 0 = landscape tablet framing, 1 = tall phone framing
function resize() {
  const w = innerWidth, h = innerHeight, a = w / h;
  renderer.setSize(w, h, false);
  camera.aspect = a;
  portrait = clamp((1.0 - a) / 0.5, 0, 1);
  // keep roughly the same court width on screen as a landscape tablet
  camera.fov = clamp(2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(37.5)) / a)), 50, 78);
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- helpers ----------
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
const radialTex = canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.45, 'rgba(255,255,255,.6)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
});
const MSM = (o) => new THREE.MeshStandardMaterial({ roughness: 0.85, ...o });
const colliders = [];
function box(x0, x1, y0, y1, z0, z1, mat, o = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  m.castShadow = !!o.cast;
  m.receiveShadow = o.receive !== false;
  scene.add(m);
  if (o.collide) colliders.push({ min: V3(x0, y0, z0), max: V3(x1, y1, z1) });
  return m;
}

// green paint: the 3pt area in front of the target basket
function inGreen(x, z) {
  if (z < -HL || Math.abs(x) > 6.6) return false;
  return z <= RIM.z + 1.42 || Math.hypot(x - RIM.x, z - RIM.z) <= 6.75;
}

// ---------- floor ----------
function buildFloor() {
  const PX = 40;
  const W = HW * 2 * PX, H = HL * 2 * PX;
  const mx = (x) => (x + HW) * PX, mz = (z) => (z + HL) * PX;
  const tex = canvasTex(W, H, (g) => {
    const pw = 0.16 * PX;
    for (let x = 0; x < W; x += pw) {
      let z = -Math.random() * 4 * PX;
      while (z < H) {
        const len = rand(1.8, 4.5) * PX;
        g.fillStyle = `hsl(${rand(30, 36)}, ${rand(52, 64)}%, ${rand(66, 75)}%)`;
        g.fillRect(x, z, pw + 0.6, len);
        g.fillStyle = 'rgba(110,65,25,.22)';
        g.fillRect(x, z, pw, 1);
        z += len;
      }
      g.fillStyle = 'rgba(110,65,25,.14)';
      g.fillRect(x, 0, 1, H);
    }
    const a1 = Math.atan2(1.42, 6.6);
    // green paint (far end only)
    g.fillStyle = 'rgba(96,168,92,.9)';
    g.beginPath();
    g.moveTo(mx(-6.6), mz(-HL)); g.lineTo(mx(-6.6), mz(RIM.z + 1.42));
    g.arc(mx(0), mz(RIM.z), 6.75 * PX, Math.PI - a1, a1, true);
    g.lineTo(mx(6.6), mz(-HL)); g.closePath(); g.fill();

    g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 0.06 * PX;
    for (const s of [-1, 1]) {
      const rz = s * 12.3, base = s * HL, ft = s * 8.2;
      g.strokeRect(mx(-2.45), Math.min(mz(base), mz(ft)), 4.9 * PX, 5.8 * PX);
      g.beginPath(); g.arc(mx(0), mz(ft), 1.8 * PX, 0, Math.PI * 2); g.stroke();
      g.beginPath();
      if (s < 0) { g.moveTo(mx(-6.6), mz(base)); g.lineTo(mx(-6.6), mz(rz + 1.42)); g.arc(mx(0), mz(rz), 6.75 * PX, Math.PI - a1, a1, true); g.lineTo(mx(6.6), mz(base)); }
      else { g.moveTo(mx(-6.6), mz(base)); g.lineTo(mx(-6.6), mz(rz - 1.42)); g.arc(mx(0), mz(rz), 6.75 * PX, Math.PI + a1, -a1, false); g.lineTo(mx(6.6), mz(base)); }
      g.stroke();
      g.beginPath(); g.arc(mx(0), mz(rz), 1.25 * PX, s < 0 ? 0 : Math.PI, s < 0 ? Math.PI : Math.PI * 2); g.stroke();
      // lane hash marks
      for (const hz of [1.75, 2.6, 3.45]) for (const hx of [-2.45, 2.45]) {
        const zz = rz - s * 1.2 + s * -hz;
        g.beginPath(); g.moveTo(mx(hx), mz(zz)); g.lineTo(mx(hx + Math.sign(hx) * 0.15), mz(zz)); g.stroke();
      }
    }
    g.strokeRect(mx(-HW) + 2, mz(-HL) + 2, W - 4, H - 4);
    g.beginPath(); g.moveTo(mx(-HW), mz(0)); g.lineTo(mx(HW), mz(0)); g.stroke();
    g.beginPath(); g.arc(mx(0), mz(0), 1.8 * PX, 0, Math.PI * 2); g.stroke();
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(HW * 2, HL * 2), MSM({ map: tex, roughness: 0.5 }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.01;
  m.receiveShadow = true;
  scene.add(m);
  // dark floor around the court
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(80, 90), MSM({ color: 0x343c48, roughness: 0.9 }));
  apron.rotation.x = -Math.PI / 2;
  apron.receiveShadow = true;
  scene.add(apron);
}

// ---------- arena ----------
const crowd = [];
function buildArena() {
  const dark = MSM({ color: 0x3b4350 }), darker = MSM({ color: 0x2c333e }), pillar = MSM({ color: 0x8a93a0 });
  const standA = MSM({ color: 0x4d5562 }), standB = MSM({ color: 0x454d5a });
  const rail = MSM({ color: 0xb9c2cc, metalness: 0.4, roughness: 0.4 });
  const rows = 8, step = 0.8, rise = 0.48, deck = 3.2;
  const SX = 13, SZ = 19.5;
  // side balconies (x)
  for (const s of [-1, 1]) {
    box(s < 0 ? -SX - 0.3 : SX, s < 0 ? -SX : SX + 0.3, 0, deck, -SZ, SZ, darker);
    for (let i = 0; i < rows; i++) {
      const a = SX + i * step, y = deck + i * rise;
      box(s < 0 ? -(a + step) : a, s < 0 ? -a : a + step, deck - 0.4, y, -SZ, SZ, i % 2 ? standA : standB);
      for (let z = -SZ + 0.4; z < SZ - 0.3; z += 0.58) if (Math.random() > 0.1) crowd.push([s * (a + 0.42), y, z + rand(-0.05, 0.05), s < 0 ? -Math.PI / 2 : Math.PI / 2]);
    }
    box(s < 0 ? -SX - 0.05 : SX - 0.05, s < 0 ? -SX + 0.05 : SX + 0.05, deck, deck + 0.85, -SZ, SZ, rail);
    for (let z = -SZ + 2; z < SZ; z += 5.5) box(s * (SX - 0.6) - 0.22, s * (SX - 0.6) + 0.22, 0, deck, z - 0.22, z + 0.22, pillar);
    const back = SX + rows * step;
    box(s < 0 ? -back - 0.5 : back, s < 0 ? -back : back + 0.5, 0, 16, -SZ - 8, SZ + 8, dark);
    for (let z = -SZ; z < SZ; z += 6) box(s < 0 ? -back + 0.02 : back - 0.06, s < 0 ? -back + 0.06 : back - 0.02, 9.6, 14.2, z + 0.3, z + 5.5, MSM({ color: 0x9fb4c8, emissive: 0x2c3a48, roughness: 0.3 }), { receive: false });
  }
  // end balconies (z)
  for (const s of [-1, 1]) {
    box(-SX, SX, 0, deck, s < 0 ? -SZ - 0.3 : SZ, s < 0 ? -SZ : SZ + 0.3, darker);
    for (let i = 0; i < rows; i++) {
      const a = SZ + i * step, y = deck + i * rise;
      box(-SX - rows * step, SX + rows * step, deck - 0.4, y, s < 0 ? -(a + step) : a, s < 0 ? -a : a + step, i % 2 ? standA : standB);
      for (let x = -SX - i * step + 0.3; x < SX + i * step - 0.3; x += 0.58) {
        if (Math.abs(x) < 1.6 && s < 0) continue; // aisle behind the target basket
        if (Math.random() > 0.1) crowd.push([x + rand(-0.05, 0.05), y, s * (a + 0.42), s < 0 ? 0 : Math.PI]);
      }
    }
    box(-SX, SX, deck, deck + 0.85, s < 0 ? -SZ - 0.05 : SZ - 0.05, s < 0 ? -SZ + 0.05 : SZ + 0.05, rail);
    for (let x = -SX + 2; x < SX; x += 5.2) box(x - 0.22, x + 0.22, 0, deck, s * (SZ - 0.6) - 0.22, s * (SZ - 0.6) + 0.22, pillar);
    const back = SZ + rows * step;
    box(-SX - 10, SX + 10, 0, 16, s < 0 ? -back - 0.5 : back, s < 0 ? -back : back + 0.5, dark);
    for (let x = -SX - 4; x < SX + 4; x += 6) box(x + 0.3, x + 5.5, 9.6, 14.2, s < 0 ? -back + 0.02 : back - 0.06, s < 0 ? -back + 0.06 : back - 0.02, MSM({ color: 0x9fb4c8, emissive: 0x2c3a48, roughness: 0.3 }), { receive: false });
  }
  // tunnel door behind the target basket
  box(-1.4, 1.4, 0, 2.6, -SZ - 0.32, -SZ - 0.28, MSM({ color: 0x1c222b }));

  // tables
  const table = MSM({ color: 0x3a3f48 }), top = MSM({ color: 0x6b5a46 });
  box(-10.4, -9.4, 0, 0.78, -4.2, -1.2, table, { cast: true });
  box(-10.45, -9.35, 0.78, 0.84, -4.25, -1.15, top, { cast: true });
  box(9.4, 10.4, 0, 0.78, -1.8, 4.2, table, { cast: true });
  box(9.35, 10.45, 0.78, 0.84, -1.85, 4.25, top, { cast: true });
  for (let z = -3.7; z <= -1.6; z += 0.8) person(-10.9, z, 0x2d6a6a, false, Math.PI / 2);
  for (let z = -1.2; z <= 3.8; z += 0.85) person(10.9, z, 0xe9ecef, false, -Math.PI / 2);
  // bench (seated, white) and the red team standing at the far end
  box(10.5, 11.2, 0, 0.45, 5, 12.4, MSM({ color: 0x2a3140 }), { cast: true });
  for (let z = 5.4; z <= 12; z += 0.74) person(10.85, z, 0xf4f4f4, false, -Math.PI / 2);
  for (let z = -13.4; z <= -8.6; z += 0.55) person(10.2, z, 0xd8312c, true, -Math.PI / 2 + 0.3);
}
const personGeo = {
  sit: new THREE.BoxGeometry(0.42, 0.62, 0.3).translate(0, 0.31, 0),
  stand: new THREE.BoxGeometry(0.42, 0.75, 0.28).translate(0, 1.05, 0),
  legs: new THREE.BoxGeometry(0.36, 0.7, 0.24).translate(0, 0.35, 0),
  head: new THREE.SphereGeometry(0.13, 10, 8),
};
function person(x, z, shirt, standing, yaw) {
  const g = new THREE.Group();
  const skin = MSM({ color: [0x8d5a3b, 0xc68d64, 0xe7b98f, 0x5a3a26][(Math.random() * 4) | 0] });
  const add = (geo, mat, y = 0) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.castShadow = true; g.add(m); };
  if (standing) {
    add(personGeo.legs, MSM({ color: 0x24305a }));
    add(personGeo.stand, MSM({ color: shirt }));
    add(personGeo.head, skin, 1.58);
  } else {
    add(personGeo.sit, MSM({ color: shirt }), 0.45);
    add(personGeo.head, skin, 1.2);
  }
  g.position.set(x, 0, z);
  g.rotation.y = yaw;
  scene.add(g);
}

const crowdBodyGeo = new THREE.BoxGeometry(0.38, 0.55, 0.3).translate(0, 0.275, 0);
const crowdHeadGeo = new THREE.SphereGeometry(0.13, 8, 6);
let crowdBodies, crowdHeads;
const crowdAnim = [];
function buildCrowd() {
  const n = crowd.length;
  crowdBodies = new THREE.InstancedMesh(crowdBodyGeo, MSM({ color: 0xffffff }), n);
  crowdHeads = new THREE.InstancedMesh(crowdHeadGeo, MSM({ color: 0xffffff }), n);
  const shirts = [0x3f5f8f, 0xffffff, 0x8b9aa8, 0x2a3c66, 0xc94a4a, 0x6d7f5a, 0x222831, 0xd9d2c3, 0x4b74a8, 0xa04545];
  const skins = [0x8d5a3b, 0xc68d64, 0xe7b98f, 0x5a3a26, 0xf1c9a5];
  const c = new THREE.Color();
  crowd.forEach((p, i) => {
    c.setHex(shirts[(Math.random() * shirts.length) | 0]).offsetHSL(0, 0, rand(-0.05, 0.05));
    crowdBodies.setColorAt(i, c);
    crowdHeads.setColorAt(i, c.setHex(skins[(Math.random() * skins.length) | 0]));
    crowdAnim.push({ x: p[0], y: p[1], z: p[2], ph: Math.random() * 6.28, f: rand(5, 9), s: rand(0.92, 1.08) });
  });
  scene.add(crowdBodies, crowdHeads);
  updateCrowd(0, 0);
}
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = V3(), _p = V3();
let crowdTime = 0;
function updateCrowd(dt, excite) {
  crowdTime += dt;
  for (let i = 0; i < crowdAnim.length; i++) {
    const a = crowdAnim[i];
    const hop = Math.max(0, Math.sin(crowdTime * a.f + a.ph)) * (0.02 + excite * 0.4);
    _p.set(a.x, a.y + hop, a.z); _s.set(a.s, a.s, a.s);
    crowdBodies.setMatrixAt(i, _m4.compose(_p, _q, _s));
    _p.y += 0.55 * a.s + 0.12;
    crowdHeads.setMatrixAt(i, _m4.compose(_p, _q, _s));
  }
  crowdBodies.instanceMatrix.needsUpdate = true;
  crowdHeads.instanceMatrix.needsUpdate = true;
}

// ---------- hoops ----------
const nets = [];
function buildHoop(rim, sign, ghost) {
  const T = (o) => ghost ? { ...o, transparent: true, opacity: 0.16, depthWrite: false } : o;
  const coll = !ghost;
  const poleMat = MSM(T({ color: 0x2456a6, roughness: 0.5 }));
  const pz = rim.z + sign * 2.3;
  box(-0.14, 0.14, 0, 3.5, pz - 0.14, pz + 0.14, poleMat, { cast: !ghost, collide: coll });
  box(-0.4, 0.4, 0, 0.3, pz - 0.5, pz + 0.5, MSM(T({ color: 0x1d3f7a })), { cast: !ghost });
  const bz = rim.z + sign * 0.6;
  box(-0.07, 0.07, 3.3, 3.44, Math.min(pz, bz), Math.max(pz, bz), poleMat, { cast: !ghost });
  const boardTex = canvasTex(256, 150, (g, w, h) => {
    g.fillStyle = 'rgba(225,240,250,.35)'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff'; g.lineWidth = 9; g.strokeRect(5, 5, w - 10, h - 10);
    g.lineWidth = 6; g.strokeRect(w / 2 - 38, h - 72, 76, 54);
  });
  const board = box(-0.9, 0.9, 2.9, 3.95, Math.min(bz, bz + sign * 0.05), Math.max(bz, bz + sign * 0.05),
    MSM({ map: boardTex, transparent: true, opacity: ghost ? 0.3 : 0.95, roughness: 0.15, depthWrite: !ghost }), { collide: coll });
  board.renderOrder = 2;
  const rimMat = MSM(T({ color: 0xff5a14, roughness: 0.4, metalness: 0.3 }));
  const torus = new THREE.Mesh(new THREE.TorusGeometry(rim.r, rim.tube, 8, 36), rimMat);
  torus.rotation.x = Math.PI / 2;
  torus.position.set(rim.x, rim.y, rim.z);
  torus.castShadow = !ghost;
  scene.add(torus);
  box(-0.05, 0.05, rim.y - 0.04, rim.y + 0.01, Math.min(bz, rim.z + sign * rim.r), Math.max(bz, rim.z + sign * rim.r), rimMat);
  const N = 14, RINGS = 4, segs = [];
  for (let j = 0; j < RINGS - 1; j++) for (let k = 0; k < N; k++) segs.push([j, k, j + 1, k], [j, k, j + 1, (k + N - 1) % N]);
  for (let k = 0; k < N; k++) segs.push([RINGS - 1, k, RINGS - 1, (k + 1) % N]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segs.length * 6), 3));
  const net = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf4f4f4, transparent: true, opacity: ghost ? 0.15 : 0.9 }));
  scene.add(net);
  const n = { rim, net, segs, N, RINGS, swish: 0 };
  nets.push(n);
  updateNet(n, 0);
  return n;
}
function updateNet(n, dt) {
  n.swish = Math.max(0, n.swish - dt * 1.4);
  const s = Math.sin(n.swish * 9) * n.swish;
  const { rim, N, RINGS } = n;
  const pt = (j, k) => {
    const f = j / (RINGS - 1);
    const r = rim.r * (1 - 0.38 * f) * (1 - s * 0.25 * f);
    const a = ((k + j * 0.5) / N) * Math.PI * 2;
    return [rim.x + Math.cos(a) * r, rim.y - f * 0.5 * (1 + s * 0.5), rim.z + Math.sin(a) * r];
  };
  const arr = n.net.geometry.attributes.position.array;
  n.segs.forEach((sg, i) => { arr.set(pt(sg[0], sg[1]), i * 6); arr.set(pt(sg[2], sg[3]), i * 6 + 3); });
  n.net.geometry.attributes.position.needsUpdate = true;
}

buildFloor();
buildArena();
buildCrowd();
const targetNet = buildHoop(RIM, -1, false);
buildHoop(NEAR, 1, true);

// ---------- ball ----------
const ballTex = canvasTex(512, 256, (g, w, h) => {
  g.fillStyle = '#e0631a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,40,0' : '255,170,100'},.22)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  g.strokeStyle = '#2a1408'; g.lineWidth = 7;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  for (const x of [w / 4, w * 3 / 4]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (const cx of [0, w / 2, w]) for (const sgn of [1, -1]) {
    g.beginPath();
    for (let y = 0; y <= h; y += 4) { const lat = (y / h - 0.5) * Math.PI; const x = cx + sgn * Math.cos(lat) * 70; y === 0 ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.stroke();
  }
});
const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 36, 24), MSM({ map: ballTex, roughness: 0.7 }));
ballMesh.castShadow = true;
scene.add(ballMesh);
// green outline = ready to shoot
const outline = new THREE.Mesh(new THREE.SphereGeometry(BALL_R * 1.2, 32, 20), new THREE.MeshBasicMaterial({ color: 0x46e65a, side: THREE.BackSide }));
outline.visible = false;
scene.add(outline);
// soft blob under the ball
const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialTex, color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
blob.rotation.x = -Math.PI / 2;
scene.add(blob);

const ball = {
  p: START.clone(), v: V3(), prev: START.clone(),
  green: false,     // flying from a green-area bounce
  shot: null,       // { target, phase }
  scoredT: 0, lostT: 0, spin: V3(),
};

// ---------- defenders ----------
const skins = [0x8d5a3b, 0xc68d64, 0xe7b98f, 0x5a3a26, 0xb57a52];
const G = {
  torso: new THREE.BoxGeometry(0.5, 0.62, 0.28),
  shorts: new THREE.BoxGeometry(0.52, 0.3, 0.3),
  head: new THREE.SphereGeometry(0.135, 14, 10),
  arm: new THREE.BoxGeometry(0.12, 0.64, 0.12).translate(0, -0.3, 0),
  leg: new THREE.BoxGeometry(0.17, 0.86, 0.17).translate(0, -0.43, 0),
  thigh: new THREE.BoxGeometry(0.19, 0.32, 0.19).translate(0, -0.12, 0),
  shoe: new THREE.BoxGeometry(0.17, 0.1, 0.3),
  hair: new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2.1),
};
const M = {
  jersey: MSM({ color: 0xe23a30, roughness: 0.7 }),
  shorts: MSM({ color: 0x24305a, roughness: 0.7 }),
  shoe: MSM({ color: 0xf5f5f5, roughness: 0.6 }),
  hair: MSM({ color: 0x1b1410 }),
  hull: new THREE.MeshBasicMaterial({ color: 0xff2a2a, side: THREE.BackSide }),
};
function numberTex(n) {
  return canvasTex(128, 160, (g, w, h) => {
    g.fillStyle = '#e23a30'; g.fillRect(0, 0, w, h);
    g.font = '900 84px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#fff'; g.fillText(String(n), w / 2, h / 2 + 6);
  });
}
// floor arrow that shows where a defender is about to slide
const arrowMat = () => new THREE.MeshBasicMaterial({ color: 0xff4a3a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
function makeArrow() {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 1).translate(0, 0.5, 0), arrowMat());
  const hs = new THREE.Shape(); hs.moveTo(-0.62, 0); hs.lineTo(0.62, 0); hs.lineTo(0, 0.95); hs.closePath();
  const head = new THREE.Mesh(new THREE.ShapeGeometry(hs), arrowMat());
  shaft.rotation.x = head.rotation.x = Math.PI / 2;
  g.add(shaft, head);
  g.position.y = 0.03;
  g.visible = false;
  scene.add(g);
  return {
    g, shaft, head,
    set(x, z, yaw, len, op) {
      g.visible = op > 0.01; g.position.x = x; g.position.z = z; g.rotation.y = yaw;
      // shaft along local +z after rotation
      shaft.scale.y = Math.max(0.1, len - 0.95); head.position.z = Math.max(0.1, len - 0.95);
      shaft.material.opacity = head.material.opacity = op;
    },
  };
}

const defenders = [];
const _e = new THREE.Euler();
function uprightQ(yaw, pitch = 0, out = new THREE.Quaternion()) { return out.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ')); }

class Defender {
  constructor(i) {
    this.i = i;
    this.home = V3(); this.wStart = V3(); this.feet = V3(); this.vel = V3(); this.yaw = 0;
    this.rp = V3(); this.rq = new THREE.Quaternion();
    this.state = 'guard'; this.t = 0; this.cool = rand(0.2, 1.0);
    this.dir = V3(0, 0, 1); this.len = 5; this.minDist = 99; this.hit = false;
    this.phase = Math.random() * 6; this.runAmt = 0;
    this.startQ = new THREE.Quaternion(); this.startY = 0;
    const skin = MSM({ color: skins[i % skins.length], roughness: 0.75 });
    const numMat = MSM({ map: numberTex([4, 8, 10, 13, 23, 31][i % 6]), roughness: 0.7 });
    const root = new THREE.Group();
    this.hulls = [];
    const add = (geo, mat, parent, x, y, z, hs = 1.14) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m);
      const h = new THREE.Mesh(geo, M.hull); h.scale.setScalar(hs); h.visible = false; m.add(h); this.hulls.push(h);
      return m;
    };
    add(G.torso, [M.jersey, M.jersey, M.jersey, M.jersey, numMat, numMat], root, 0, 0.45, 0, 1.1);
    add(G.shorts, M.shorts, root, 0, 0.04, 0, 1.1);
    add(G.head, skin, root, 0, 0.98, 0, 1.2);
    const limb = (x, y, geo, mat) => { const p = new THREE.Group(); p.position.set(x, y, 0); root.add(p); add(geo, mat, p, 0, 0, 0, 1.3); return p; };
    const hair = new THREE.Mesh(G.hair, M.hair); hair.position.set(0, 1.0, -0.01); root.add(hair);
    this.armL = limb(-0.32, 0.7, G.arm, skin);
    this.armR = limb(0.32, 0.7, G.arm, skin);
    this.legL = limb(-0.13, -0.06, G.leg, skin);
    this.legR = limb(0.13, -0.06, G.leg, skin);
    for (const l of [this.legL, this.legR]) {
      const s = new THREE.Mesh(G.shoe, M.shoe); s.position.set(0, -0.88, 0.05); s.castShadow = true; l.add(s);
      const th = new THREE.Mesh(G.thigh, M.shorts); th.castShadow = true; l.add(th);
    }
    this.root = root;
    scene.add(root);
    this.arrow = makeArrow();
    this.arrowOp = 0;
    this.pose = { aLx: 0, aLz: 0, aRx: 0, aRz: 0, lLx: 0, lRx: 0 };
    this.lit = false;
  }
  place(x, z) {
    this.home.set(x, 0, z);
    this.feet.set(x, 0, z); this.vel.set(0, 0, 0); this.state = 'guard'; this.t = 0; this.y = 0; this.start = null;
    this.yaw = 0; this.cool = rand(0.2, 1.0); this.arrowOp = 0;
    this.rp.set(x, HIP - 0.12, z); uprightQ(this.yaw, 0.15, this.rq);
  }
  setLit(on) { if (on !== this.lit) { this.lit = on; for (const h of this.hulls) h.visible = on; } }
}
function setLimbs(d, dt, t, k = 16) {
  const p = d.pose;
  p.aLx = damp(p.aLx, t.aLx, k, dt); p.aRx = damp(p.aRx, t.aRx ?? t.aLx, k, dt);
  p.aLz = damp(p.aLz, t.aLz, k, dt); p.aRz = damp(p.aRz, t.aRz ?? -t.aLz, k, dt);
  p.lLx = damp(p.lLx, t.lLx, k, dt); p.lRx = damp(p.lRx, t.lRx ?? t.lLx, k, dt);
  d.armL.rotation.set(p.aLx, 0, p.aLz); d.armR.rotation.set(p.aRx, 0, p.aRz);
  d.legL.rotation.set(p.lLx, 0, 0); d.legR.rotation.set(p.lRx, 0, 0);
}

// ---------- particles ----------
const parts = [], partPool = [];
function spawnPart(pos, o) {
  let s = partPool.pop();
  if (!s) s = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex, transparent: true, depthWrite: false }));
  const m = s.material;
  const blend = o.add ? THREE.AdditiveBlending : THREE.NormalBlending;
  if (m.blending !== blend) { m.blending = blend; m.needsUpdate = true; }
  m.color.setHex(o.color ?? 0xffffff); m.opacity = o.opacity ?? 1;
  s.position.copy(pos); s.scale.setScalar(o.size ?? 0.5);
  scene.add(s);
  parts.push({ s, v: o.v ? o.v.clone() : V3(), life: o.life ?? 0.6, t: 0, s0: o.size ?? 0.5, s1: o.size1 ?? (o.size ?? 0.5), o0: o.opacity ?? 1, g: o.g ?? 0 });
}
function updateParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.t += dt;
    const k = p.t / p.life;
    if (k >= 1) { scene.remove(p.s); partPool.push(p.s); parts.splice(i, 1); continue; }
    p.v.y -= p.g * dt;
    p.s.position.addScaledVector(p.v, dt);
    p.s.scale.setScalar(lerp(p.s0, p.s1, k));
    p.s.material.opacity = p.o0 * (1 - k);
  }
}
// ring burst at the rim when the ball goes in
const burst = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 48), new THREE.MeshBasicMaterial({ color: 0x9fe2ff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
burst.position.set(RIM.x, RIM.y + 0.25, RIM.z + 0.05);
scene.add(burst);
let burstT = 1;

// ---------- audio ----------
const sfx = (() => {
  let ctx = null, master = null, noise = null;
  const init = () => {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { ctx = null; }
  };
  const env = (g, t, a, peak, dec) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec); };
  const osc = (type, f0, f1, dur, vol) => {
    if (!ctx) return;
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    env(g, t, 0.005, vol, dur); o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.05);
  };
  const nz = (ftype, f0, f1, q, dur, vol, attack = 0.005) => {
    if (!ctx) return;
    const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; s.loop = true; f.type = ftype; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, attack, vol, dur); s.connect(f).connect(g).connect(master); s.start(t, Math.random() * 0.5); s.stop(t + attack + dur + 0.05);
  };
  let lastBounce = 0;
  return {
    init,
    bounce(str) { if (!ctx || ctx.currentTime - lastBounce < 0.05) return; lastBounce = ctx.currentTime; const v = clamp(str / 12, 0.05, 0.7); osc('sine', 150, 55, 0.14, v); nz('lowpass', 900, 300, 1, 0.05, v * 0.4); },
    rim() { osc('triangle', 520, 480, 0.25, 0.18); osc('sine', 1310, 1250, 0.18, 0.06); },
    dash() { nz('bandpass', 600, 2600, 1.4, 0.22, 0.3); },
    slide() { nz('bandpass', 400, 1400, 0.8, 0.35, 0.3); },
    swish() { nz('highpass', 3500, 2000, 0.7, 0.4, 0.25, 0.04); },
    shoot() { osc('sine', 300, 900, 0.18, 0.15); nz('bandpass', 1200, 3200, 1.2, 0.2, 0.2); },
    near() { osc('sine', 400, 1400, 0.22, 0.12); },
    whistle() { osc('square', 2900, 2800, 0.45, 0.05); osc('square', 3010, 2950, 0.45, 0.04); },
    cheer(vol = 0.35, dur = 1.8) { nz('bandpass', 1100, 900, 0.6, dur, vol, 0.25); nz('bandpass', 2400, 1800, 1.2, dur * 0.8, vol * 0.4, 0.2); },
  };
})();

// ---------- HUD ----------
const popups = $('popups');
const lastPop = {};
function popup(text, cls = '') {
  const now = performance.now();
  if (lastPop[text] && now - lastPop[text] < 600) return;
  lastPop[text] = now;
  const el = document.createElement('div');
  el.className = 'pop ' + cls;
  el.textContent = text;
  popups.appendChild(el);
  while (popups.children.length > 2) popups.firstChild.remove();
  setTimeout(() => el.remove(), 1300);
}
function updateHUD() {
  $('sMe').textContent = game.me;
  $('sOp').textContent = game.op;
  $('goalTo').textContent = target ? `${target}点先取` : '';
  $('goalTo').classList.toggle('hidden', !target);
}

// ---------- game state ----------
const game = { state: 'title', me: 0, op: 0, excite: 0, paused: false, guided: false, winner: null };
let timeScale = 1;

function formation() {
  defenders.forEach((d, i) => d.place(SLOTS[i][0], SLOTS[i][1]));
}
function resetBall() {
  const b = ball;
  b.p.copy(START); b.prev.copy(START); b.v.set(0, 0, 0);
  b.green = false; b.shot = null; b.scoredT = 0; b.lostT = 0; b.slam = false;
}
function setDefenders(n) {
  while (defenders.length > n) { const d = defenders.pop(); scene.remove(d.root); scene.remove(d.arrow.g); }
  while (defenders.length < n) defenders.push(new Defender(defenders.length));
}
function newRound(addDef) {
  nextWindup = simClock + 0.3;
  if (addDef) setDefenders(Math.min(dif().max, defenders.length + 1));
  resetBall();
  formation();
  snapCamera();
}
function startGame() {
  sfx.init();
  game.state = 'play'; game.me = 0; game.op = 0; game.paused = false; game.winner = null;
  setDefenders(dif().start);
  newRound(false);
  updateHUD();
  $('title').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('result').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (!game.guided) $('guide').classList.remove('hidden');
}
function toTitle() {
  game.state = 'title'; game.paused = false; game.winner = null;
  $('pause').classList.add('hidden');
  $('result').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('guide').classList.add('hidden');
  $('title').classList.remove('hidden');
  newRound(false);
}
// someone reached the target: decided now, shown once the goal / steal has played out
function checkWin() {
  if (!target || game.winner) return;
  if (game.me >= target) game.winner = 'me';
  else if (game.op >= target) game.winner = 'op';
}
function showResult() {
  const win = game.winner === 'me';
  game.state = 'over';
  $('hud').classList.add('hidden');
  $('guide').classList.add('hidden');
  $('resTitle').textContent = win ? '勝利！' : '敗北…';
  $('resTitle').className = 'h ' + (win ? 'win' : 'lose');
  $('resScore').textContent = `${game.me} - ${game.op}`;
  $('resSub').textContent = `${target}点先取 ・ ${LEVELS[level].name}`;
  $('result').classList.remove('hidden');
  if (win) sfx.cheer(0.6, 2.5); else sfx.whistle();
  newRound(false);
}
function togglePause() {
  if (game.state !== 'play') return;
  game.paused = !game.paused;
  $('pause').classList.toggle('hidden', !game.paused);
}

// ---------- ball actions ----------
const canShoot = () => ball.green && !ball.shot && ball.scoredT <= 0 && ball.lostT <= 0 && ball.p.y > SHOOT_Y;
function tap() {
  const b = ball;
  if (game.state !== 'play' || game.paused) return;
  if (!game.guided) { game.guided = true; $('guide').classList.add('hidden'); }
  if (b.scoredT > 0 || b.lostT > 0 || b.shot) return;
  if (canShoot()) { shoot(); return; }
  if (b.slam) return;
  // slam it down: the harder it was already moving, the higher it comes back (capped)
  const E = b.v.y * b.v.y + 2 * GRAV * Math.max(0, b.p.y - BALL_R);
  b.slamV = Math.min(TAP_MAX, Math.sqrt(TAP_MIN * TAP_MIN + 1.6 * E));
  b.slam = true;
  b.v.y = -SLAM_V;
}
function dash(dx, dz) {
  const b = ball;
  if (game.state !== 'play' || game.paused || b.scoredT > 0 || b.lostT > 0 || b.shot) return;
  const l = Math.hypot(dx, dz) || 1;
  b.v.x = (dx / l) * DASH_V;
  b.v.z = (dz / l) * DASH_V;
  sfx.dash();
}
function shoot() {
  const b = ball;
  b.shot = { phase: 'fly', target: V3(RIM.x, RIM.y + 0.45, RIM.z) };
  b.slam = false;
  b.green = false;
  sfx.shoot();
}
function scored() {
  const b = ball;
  b.scoredT = 1.3;
  b.shot = null; b.green = false;
  targetNet.swish = 1;
  burstT = 0;
  for (let i = 0; i < 14; i++) spawnPart(V3(RIM.x, RIM.y + 0.1, RIM.z), { add: true, color: 0xbfe9ff, size: 0.28, size1: 0.04, life: rand(0.25, 0.45), v: V3(rand(-5, 5), rand(1, 6), rand(-3, 4)), g: 14 });
  sfx.swish();
  if (game.state !== 'play') return;
  game.me += 2;
  game.excite = 1;
  sfx.cheer(0.45, 2.0);
  popup('ゴール！', 'goal');
  updateHUD();
  checkWin();
}
function stolen(d) {
  const b = ball;
  b.lostT = 1.1; b.green = false; b.shot = null; b.slam = false;
  b.v.set(d.dir.x * 7, 4.5, d.dir.z * 7);
  game.op += 2;
  sfx.whistle();
  updateHUD();
  checkWin();
}

// ---------- input ----------
const ptr = { id: null, x0: 0, y0: 0, t0: 0, used: false };
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  sfx.init();
  if (ptr.id !== null) return;
  ptr.id = e.pointerId; ptr.x0 = e.clientX; ptr.y0 = e.clientY; ptr.t0 = performance.now(); ptr.used = false;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  tap();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== ptr.id || ptr.used) return;
  const dx = e.clientX - ptr.x0, dy = e.clientY - ptr.y0;
  if (performance.now() - ptr.t0 > 320) { ptr.used = true; return; }
  if (Math.hypot(dx, dy) > Math.min(innerWidth, innerHeight) * 0.045 + 8) {
    ptr.used = true;
    dash(dx, dy); // screen right = +x, screen down = +z (towards the camera)
  }
});
const endPtr = (e) => { if (e.pointerId === ptr.id) ptr.id = null; };
canvas.addEventListener('pointerup', endPtr);
canvas.addEventListener('pointercancel', endPtr);
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); sfx.init(); tap(); }
  else if (k === 'arrowup' || k === 'w') { tap(); dash(0, -1); }
  else if (k === 'arrowdown' || k === 's') { tap(); dash(0, 1); }
  else if (k === 'arrowleft' || k === 'a') { tap(); dash(-1, 0); }
  else if (k === 'arrowright' || k === 'd') { tap(); dash(1, 0); }
  else if (k === 'p' || k === 'escape') togglePause();
  else if (k === 'r' && game.state === 'play' && !game.paused) { resetBall(); snapCamera(); }
});
$('startBtn').addEventListener('click', startGame);
function showLevel() {
  for (const el of document.querySelectorAll('#levels button')) el.classList.toggle('on', el.dataset.lv === level);
}
for (const el of document.querySelectorAll('#levels button')) {
  el.addEventListener('click', () => { level = el.dataset.lv; localStorage.setItem('oreball-level', level); showLevel(); });
}
showLevel();
function showTarget() {
  for (const el of document.querySelectorAll('#targets button')) el.classList.toggle('on', +el.dataset.pt === target);
}
for (const el of document.querySelectorAll('#targets button')) {
  el.addEventListener('click', () => { target = +el.dataset.pt; localStorage.setItem('oreball-target', target); showTarget(); });
}
showTarget();
$('againBtn').addEventListener('click', startGame);
$('resTitleBtn').addEventListener('click', toTitle);
$('pauseBtn').addEventListener('click', togglePause);
$('resumeBtn').addEventListener('click', togglePause);
$('quitBtn').addEventListener('click', toTitle);

// ---------- collision helpers ----------
const _n = V3();
function sphereAABB(p, r, c) {
  if (p.x + r < c.min.x || p.x - r > c.max.x || p.y + r < c.min.y || p.y - r > c.max.y || p.z + r < c.min.z || p.z - r > c.max.z) return -1;
  const qx = clamp(p.x, c.min.x, c.max.x), qy = clamp(p.y, c.min.y, c.max.y), qz = clamp(p.z, c.min.z, c.max.z);
  const nx = p.x - qx, ny = p.y - qy, nz = p.z - qz;
  const d2 = nx * nx + ny * ny + nz * nz;
  if (d2 > r * r) return -1;
  if (d2 > 1e-10) { const d = Math.sqrt(d2); _n.set(nx / d, ny / d, nz / d); return r - d; }
  const ds = [p.x - c.min.x, c.max.x - p.x, p.y - c.min.y, c.max.y - p.y, p.z - c.min.z, c.max.z - p.z];
  let mi = 0;
  for (let i = 1; i < 6; i++) if (ds[i] < ds[mi]) mi = i;
  _n.set(0, 0, 0); _n.setComponent(mi >> 1, mi & 1 ? 1 : -1);
  return ds[mi] + r;
}
const _ab = V3(), _ap = V3(), _cp = V3(), _sa = V3(), _sb = V3();
function closestOnSeg(p, a, b, out) {
  _ab.subVectors(b, a); _ap.subVectors(p, a);
  const t = clamp(_ap.dot(_ab) / Math.max(1e-6, _ab.lengthSq()), 0, 1);
  return out.copy(a).addScaledVector(_ab, t);
}
function collideRim(rim) {
  const p = ball.p, v = ball.v;
  const dx = p.x - rim.x, dz = p.z - rim.z;
  const hd = Math.hypot(dx, dz) || 1e-6;
  if (Math.abs(p.y - rim.y) > 0.4 || Math.abs(hd - rim.r) > 0.4) return;
  const cx = rim.x + (dx / hd) * rim.r, cz = rim.z + (dz / hd) * rim.r;
  let nx = p.x - cx, ny = p.y - rim.y, nz = p.z - cz;
  const d = Math.hypot(nx, ny, nz), minD = BALL_R + rim.tube;
  if (d < minD && d > 1e-6) {
    nx /= d; ny /= d; nz /= d;
    p.x += nx * (minD - d); p.y += ny * (minD - d); p.z += nz * (minD - d);
    const vn = v.x * nx + v.y * ny + v.z * nz;
    if (vn < 0) { v.x -= 1.55 * vn * nx; v.y -= 1.55 * vn * ny; v.z -= 1.55 * vn * nz; if (-vn > 1.5) sfx.rim(); }
  }
}

// ---------- ball physics ----------
const _t = V3();
function ballStep(dt) {
  const b = ball;
  if (b.shot && b.shot.phase === 'fly') {
    const rem = _t.subVectors(b.shot.target, b.p);
    const sp = 21;
    if (rem.length() < sp * dt * 1.2) { b.p.copy(b.shot.target); b.shot.phase = 'drop'; b.v.set(0, -4, 0); }
    else b.v.copy(rem.setLength(sp));
  } else {
    if (!b.slam) b.v.y -= GRAV * dt;
    const drag = Math.exp(-0.12 * dt);
    b.v.x *= drag; b.v.z *= drag;
  }
  b.prev.copy(b.p);
  b.p.addScaledVector(b.v, dt);

  // floor
  if (b.p.y < BALL_R) {
    b.p.y = BALL_R;
    if (b.v.y < 0) {
      const iv = -b.v.y;
      const live = game.state === 'play' && b.scoredT <= 0 && b.lostT <= 0;
      if (live && iv > 1.5 && inGreen(b.p.x, b.p.z)) {
        // big bounce: rise up in front of the basket
        b.v.y = BIG_V;
        const T = BIG_V / GRAV;
        const hx = b.p.x - RIM.x, hz = b.p.z - RIM.z, hd = Math.hypot(hx, hz) || 1;
        const r = clamp(hd, 2.4, 3.8);
        const ax = RIM.x + (hx / hd) * r, az = RIM.z + Math.max(1.2, (hz / hd) * r);
        b.v.x = clamp((ax - b.p.x) / T, -9, 9);
        b.v.z = clamp((az - b.p.z) / T, -9, 9);
        b.green = true;
        sfx.bounce(14);
      } else if (b.slam) {
        b.green = false;
        b.v.y = b.slamV;
        sfx.bounce(12);
        b.v.x *= 0.92; b.v.z *= 0.92;
      } else {
        b.green = false;
        if (iv > 1.0) { b.v.y = iv * REST_E; sfx.bounce(iv); b.v.x *= 0.8; b.v.z *= 0.8; }
        else b.v.y = 0;
      }
      b.slam = false;
    }
    if (b.v.y === 0) { const f = Math.exp(-2.2 * dt); b.v.x *= f; b.v.z *= f; }
  }
  // invisible walls around the court
  if (Math.abs(b.p.x) > BOUND.x - BALL_R) { b.p.x = Math.sign(b.p.x) * (BOUND.x - BALL_R); b.v.x *= -0.5; }
  if (b.p.z < BOUND.z0 + BALL_R) { b.p.z = BOUND.z0 + BALL_R; b.v.z *= -0.5; }
  if (b.p.z > BOUND.z1 - BALL_R) { b.p.z = BOUND.z1 - BALL_R; b.v.z *= -0.5; }
  // backboard / pole
  if (!(b.shot && b.shot.phase === 'fly')) {
    for (const c of colliders) {
      const pen = sphereAABB(b.p, BALL_R, c);
      if (pen < 0) continue;
      b.p.addScaledVector(_n, pen);
      const vn = b.v.dot(_n);
      if (vn < 0) { b.v.addScaledVector(_n, -1.5 * vn); if (-vn > 2) sfx.bounce(-vn * 0.6); }
    }
    collideRim(RIM);
  }
  // through the hoop
  const hd = Math.hypot(b.p.x - RIM.x, b.p.z - RIM.z);
  if (b.scoredT <= 0 && b.lostT <= 0 && b.prev.y >= RIM.y && b.p.y < RIM.y && hd < RIM.r - 0.05) scored();

  // defenders
  if (b.scoredT > 0 || b.lostT > 0 || b.shot) return;
  for (const d of defenders) {
    if (d.state === 'dive' || d.state === 'down') {
      // sliding body: from the shoulders back to the feet out front
      _sa.set(d.feet.x - d.dir.x * 0.5, 0.5 + d.y, d.feet.z - d.dir.z * 0.5);
      _sb.set(d.feet.x + d.dir.x * 1.05, 0.25 + d.y, d.feet.z + d.dir.z * 1.05);
      closestOnSeg(b.p, _sa, _sb, _cp);
      const dist = _cp.distanceTo(b.p);
      if (d.state === 'dive') {
        d.minDist = Math.min(d.minDist, Math.hypot(b.p.x - _cp.x, b.p.z - _cp.z));
        if (dist < dif().hit + BALL_R && game.state === 'play') { d.hit = true; stolen(d); return; }
      }
      continue;
    }
    // standing body: bounce off
    _sa.set(d.feet.x, 0.2, d.feet.z); _sb.set(d.feet.x, 1.85, d.feet.z);
    closestOnSeg(b.p, _sa, _sb, _cp);
    _n.subVectors(b.p, _cp);
    const l = _n.length();
    if (l > 0.32 + BALL_R || l < 1e-5) continue;
    _n.multiplyScalar(1 / l);
    b.p.addScaledVector(_n, 0.32 + BALL_R - l);
    const vn = b.v.dot(_n);
    if (vn < 0) {
      b.v.addScaledVector(_n, -1.4 * vn);
      if (b.slam) { b.slam = false; }
      const sp = b.v.length();
      if (sp > 6) b.v.multiplyScalar(6 / sp); // a body soaks up the hit
    }
  }
}

// ---------- defenders AI ----------
function angDamp(a, b, l, dt) {
  let d = b - a;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return a + d * (1 - Math.exp(-l * dt));
}
const _gq = new THREE.Quaternion();
let simClock = 0, nextWindup = 0; // defenders start their telegraphs one after another
function updateDefender(d, dt, D) {
  d.t += dt;
  const WINDUP = D.windup;
  const b = ball.p;
  const toBx = b.x - d.feet.x, toBz = b.z - d.feet.z;
  const distB = Math.hypot(toBx, toBz);
  const active = game.state === 'play' && !game.paused && ball.scoredT <= 0 && ball.lostT <= 0 && !ball.shot && !(ball.green && b.y > 2);
  let lit = false;

  switch (d.state) {
    case 'guard':
    case 'return': {
      d.cool -= dt;
      let tx, tz, spMax;
      if (d.state === 'return') { tx = d.home.x; tz = d.home.z; spMax = 4; if (Math.hypot(tx - d.feet.x, tz - d.feet.z) < 0.3) d.state = 'guard'; }
      else {
        tx = d.home.x + clamp((b.x - d.home.x) * 0.4, -1.6, 1.6);
        tz = d.home.z + clamp((b.z - d.home.z) * 0.12, -1, 1.2);
        spMax = 3;
      }
      const ex = tx - d.feet.x, ez = tz - d.feet.z, el = Math.hypot(ex, ez);
      const sp = Math.min(spMax, el * 3);
      d.vel.x = damp(d.vel.x, el > 0.01 ? (ex / el) * sp : 0, 8, dt);
      d.vel.z = damp(d.vel.z, el > 0.01 ? (ez / el) * sp : 0, 8, dt);
      d.feet.addScaledVector(d.vel, dt);
      d.yaw = angDamp(d.yaw, d.state === 'return' && el > 1 ? Math.atan2(ex, ez) : Math.atan2(toBx, toBz), 8, dt);
      const spd = Math.hypot(d.vel.x, d.vel.z);
      d.runAmt = damp(d.runAmt, clamp(spd / 3, 0, 1), 8, dt);
      d.phase += spd * dt * 3;
      const sw = Math.sin(d.phase) * d.runAmt;
      d.rp.set(d.feet.x, HIP - 0.16 - Math.abs(Math.cos(d.phase)) * 0.04 * d.runAmt, d.feet.z);
      uprightQ(d.yaw, 0.18, d.rq);
      setLimbs(d, dt, { aLx: -0.3 - sw * 0.4, aRx: -0.3 + sw * 0.4, aLz: -1.05, aRz: 1.05, lLx: -0.35 + sw * 0.6, lRx: -0.35 - sw * 0.6 });
      let busy = 0;
      for (const o of defenders) if (o.state === 'windup' || o.state === 'dive') busy++;
      if (d.state === 'guard' && active && d.cool <= 0 && busy < D.busy && simClock >= nextWindup && distB < D.range && distB > 1.2 && b.z > d.feet.z - 1.5) {
        d.state = 'windup'; d.t = 0; d.minDist = 99; d.hit = false; d.commit = 0; d.wStart.copy(d.feet);
        nextWindup = simClock + D.gap;
      }
      break;
    }
    case 'windup': {
      // the arrow keeps tracking the ball while he creeps toward it in a low crouch
      // dive once the telegraph has shown long enough and the ball is in reach (or he gets impatient)
      const reach = distB < D.reach || d.t > WINDUP + 0.7;
      if (!d.commit && d.t >= WINDUP && reach) d.commit = d.t;
      if (!d.commit || d.t - d.commit < 0.05) {
        const look = clamp(0.35, 0, 0.8) * D.lead;
        const lx = clamp(b.x + ball.v.x * look, -HW, HW), lz = b.z + clamp(ball.v.z * look, -4, 4);
        const ax = lx - d.feet.x, az = lz - d.feet.z, al = Math.hypot(ax, az) || 1;
        d.dir.set(ax / al, 0, az / al);
        d.len = clamp(al + 1.5, 4, 7);
      }
      const creep = distB > 3.5 && !d.commit && Math.hypot(d.feet.x - d.wStart.x, d.feet.z - d.wStart.z) < 1.6 ? 2.0 : 0;
      d.vel.x = damp(d.vel.x, d.dir.x * creep, 10, dt);
      d.vel.z = damp(d.vel.z, d.dir.z * creep, 10, dt);
      d.feet.addScaledVector(d.vel, dt);
      d.yaw = angDamp(d.yaw, Math.atan2(d.dir.x, d.dir.z), 14, dt);
      const k = clamp(d.t / WINDUP, 0, 1);
      d.phase += Math.hypot(d.vel.x, d.vel.z) * dt * 3.5;
      const sw = Math.sin(d.phase) * clamp(creep, 0, 1);
      d.rp.set(d.feet.x, HIP - 0.24 - 0.1 * k, d.feet.z);
      uprightQ(d.yaw, 0.3 + 0.15 * k, d.rq);
      setLimbs(d, dt, { aLx: -0.5, aRx: -0.5, aLz: -0.95, aRz: 0.95, lLx: -0.75 + sw * 0.5, lRx: -0.3 - sw * 0.5 });
      d.arrowOp = damp(d.arrowOp, 0.6, 14, dt);
      lit = d.t > WINDUP - 0.3;
      if (!active) { d.state = 'guard'; d.cool = rand(0.6, 1.2); break; }
      if (d.commit && d.t - d.commit >= 0.12) {
        d.state = 'dive'; d.t = 0; d.start = d.feet.clone(); d.yaw = Math.atan2(d.dir.x, d.dir.z);
        d.vel.set(d.dir.x * D.speed, 0, d.dir.z * D.speed);
        d.y = 0; d.vy = 2.4; d.air = true;
        sfx.slide();
      }
      break;
    }
    case 'dive': {
      // jump feet-first, land on the back and keep sliding past the arrow
      d.feet.addScaledVector(d.vel, dt);
      d.y += d.vy * dt; d.vy -= 20 * dt;
      if (d.y <= 0) { d.y = 0; d.vy = 0; d.air = false; }
      if (!d.air) d.vel.multiplyScalar(Math.exp(-4.6 * dt));
      d.feet.x = clamp(d.feet.x, -BOUND.x, BOUND.x);
      d.feet.z = clamp(d.feet.z, BOUND.z0, BOUND.z1);
      const sp = Math.hypot(d.vel.x, d.vel.z);
      const e = Math.min(1, d.t / 0.2), ee = e * e * (3 - 2 * e);
      d.rp.set(d.feet.x - d.dir.x * 0.35 * ee, lerp(HIP - 0.34, 0.3, ee) + d.y, d.feet.z - d.dir.z * 0.35 * ee);
      uprightQ(d.yaw, lerp(0.45, -1.48, ee), d.rq);
      setLimbs(d, dt, { aLx: -0.9, aRx: -2.4, aLz: -1.25, aRz: 0.9, lLx: -0.35, lRx: -1.0 }, 26);
      d.arrowOp = d.t < 0.35 ? 0.6 : damp(d.arrowOp, 0, 6, dt);
      lit = sp > 3;
      if (sp > 4 && Math.random() < 0.8) {
        spawnPart(V3(d.feet.x + d.dir.x * 0.7 + rand(-0.15, 0.15), 0.18 + d.y, d.feet.z + d.dir.z * 0.7 + rand(-0.15, 0.15)),
          { add: true, color: Math.random() < 0.5 ? 0xff6a2a : 0xff3a2a, size: 0.42, size1: 0.12, life: 0.28, opacity: 0.8 });
      }
      if (!d.air && sp < 1.2) {
        if (!d.hit && game.state === 'play' && ball.lostT <= 0 && ball.scoredT <= 0 && d.minDist < 1.3) { popup('ギリギリ回避！'); sfx.near(); }
        d.state = 'down'; d.t = 0; d.vel.set(0, 0, 0);
      }
      break;
    }
    case 'down': {
      d.arrowOp = damp(d.arrowOp, 0, 8, dt);
      setLimbs(d, dt, { aLx: -2.6, aRx: -2.8, aLz: -0.6, aRz: 0.6, lLx: -0.15, lRx: -0.7 }, 8);
      if (d.t > 0.55) { d.state = 'getup'; d.t = 0; d.startQ.copy(d.rq); d.startY = d.rp.y; d.feet.set(d.rp.x, 0, d.rp.z); }
      break;
    }
    case 'getup': {
      d.arrowOp = 0;
      const k = clamp(d.t / 0.55, 0, 1), e = k * k * (3 - 2 * k);
      d.rq.slerpQuaternions(d.startQ, uprightQ(d.yaw, 0.18, _gq), e);
      d.rp.set(d.feet.x, lerp(d.startY, HIP - 0.16, e), d.feet.z);
      setLimbs(d, dt, { aLx: -0.4, aLz: -0.9, lLx: -1.3 + e * 1.0, lRx: -0.3 });
      if (k >= 1) { d.state = 'return'; d.t = 0; d.cool = rand(D.cool[0], D.cool[1]); }
      break;
    }
  }
  d.setLit(lit);
  d.arrow.set(d.state === 'windup' ? d.feet.x : (d.start ? d.start.x : d.feet.x), d.state === 'windup' ? d.feet.z : (d.start ? d.start.z : d.feet.z), Math.atan2(d.dir.x, d.dir.z), d.len + 0.6, d.arrowOp);
  d.root.position.copy(d.rp);
  d.root.quaternion.copy(d.rq);
}

// ---------- camera ----------
const camPos = V3(), camLook = V3(), _cw = V3(), _cl = V3();
function camTarget(outPos, outLook) {
  const b = ball.p;
  if (ball.scoredT > 0 || (ball.shot && ball.lostT <= 0)) {
    outPos.set(b.x * 0.15, 5.0, RIM.z + 7.6);
    outLook.set(0, 3.2, RIM.z);
    return 4;
  }
  if (ball.green && ball.lostT <= 0) {
    outPos.set(b.x * 0.3, 6.1, RIM.z + 9.6);
    outLook.set(b.x * 0.12, 3.9, RIM.z);
    return 3;
  }
  const back = lerp(6.0, 8.5, portrait), h = lerp(5.75, 7.2, portrait);
  const z = camPos.z || b.z + back;
  outPos.set(b.x * 0.55, h, b.z + back);
  outLook.set(b.x * 0.3, 0, Math.max(z - lerp(16.7, 15, portrait), RIM.z - 1.6));
  return 1.8; // lags behind while running, like the video
}
function snapCamera() {
  camTarget(camPos, camLook);
  camPos.z = ball.p.z + lerp(6.0, 8.5, portrait);
  camTarget(camPos, camLook);
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}
function updateCamera(dt) {
  const rate = camTarget(_cw, _cl);
  camPos.x = damp(camPos.x, _cw.x, rate * 1.4, dt);
  camPos.y = damp(camPos.y, _cw.y, rate, dt);
  camPos.z = damp(camPos.z, _cw.z, rate, dt);
  camLook.x = damp(camLook.x, _cl.x, rate * 1.4, dt);
  camLook.y = damp(camLook.y, _cl.y, rate * 1.2, dt);
  camLook.z = damp(camLook.z, _cl.z, rate * 1.2, dt);
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}

// ---------- main loop ----------
const STEP = 1 / 120;
function step(dt) {
  const b = ball;
  // idle dribble on the title screen
  if (game.state !== 'play' && b.p.y <= BALL_R + 0.001 && b.v.y === 0) b.v.y = 6;
  ballStep(dt);
  simClock += dt;
  const D = dif();
  for (const d of defenders) updateDefender(d, dt, D);
  if (b.scoredT > 0) { b.scoredT -= dt; if (b.scoredT <= 0) { if (game.winner && game.state === 'play') showResult(); else newRound(true); } }
  if (b.lostT > 0) { b.lostT -= dt; if (b.lostT <= 0) { if (game.winner && game.state === 'play') showResult(); else newRound(false); } }
  updateParts(dt);
  for (const n of nets) updateNet(n, dt);
}

const guideEl = $('guide');
let last = performance.now(), acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const rdt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const running = !game.paused;
  // slow motion while the ball can be shot
  const want = canShoot() && game.state === 'play' ? 0.28 : 1;
  timeScale = want < timeScale ? want : damp(timeScale, want, 10, rdt);
  if (running) {
    acc += rdt * timeScale;
    let n = 0;
    while (acc >= STEP && n < 12) { step(STEP); acc -= STEP; n++; }
    if (n >= 12) acc = 0;
  }
  // ball visuals
  const b = ball;
  ballMesh.position.copy(b.p);
  const hs = Math.hypot(b.v.x, b.v.z);
  if (running && hs > 0.1) { ballMesh.rotateOnWorldAxis(_t.set(b.v.z, 0, -b.v.x).normalize(), (hs / BALL_R) * rdt * timeScale); }
  outline.visible = canShoot();
  outline.position.copy(b.p);
  blob.position.set(b.p.x, 0.02, b.p.z);
  const sh = clamp(1 - b.p.y / 7, 0.25, 1);
  blob.scale.setScalar(0.75 * (1.4 - sh * 0.4));
  blob.material.opacity = 0.4 * sh;
  // rim burst
  if (burstT < 1) {
    burstT += rdt / 0.45;
    burst.scale.setScalar(0.6 + burstT * 2.2);
    burst.material.opacity = Math.max(0, 1 - burstT) * 0.9;
  } else burst.material.opacity = 0;
  burst.lookAt(camera.position);
  game.excite = Math.max(0, game.excite - rdt * 0.5);
  updateCrowd(rdt, game.excite);
  updateCamera(rdt);
  if (!guideEl.classList.contains('hidden')) {
    // keep the how-to box just above the ball
    _t.copy(ball.p).project(camera);
    const by = (1 - _t.y) / 2 * innerHeight;
    guideEl.style.bottom = `${Math.max(8, innerHeight - by + BALL_R * 120 + 14)}px`;
  }
  renderer.render(scene, camera);
}

setDefenders(dif().start);
newRound(false);
requestAnimationFrame(frame);

// debug hook
window.__ore = {
  game, ball, defenders, camera, startGame, tap, dash, shoot, canShoot, inGreen, scored, stolen,
  setLevel(l) { level = l; }, setDefenders,
  sim(sec, cb) { for (let i = 0; i < sec / STEP; i++) { if (cb && cb() === false) break; step(STEP); } },
};
