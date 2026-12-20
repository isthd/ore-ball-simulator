import { guardState, defend, bodyContact, canBlock } from './guard.js?v=41';
import { chooseMove, labels, planMove, movePose } from './moves.js?v=41';
import { freeCourt, movementInput, frameCourt } from './free.js?v=41';
import { athlete } from './athlete.js?v=41';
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
const RIM = { x: 0, y: 3.05, z: -12.3, r: .345, tube: .029 };
const NEAR = { x: 0, y: 3.05, z: 12.3, r: .345, tube: .029 };
const START = V3(0, BALL_R, 11.7);
const BOUND = { x: 9.2, z0: -15.4, z1: 15.6 };
const SLAM_V = 45;           // a tap drives the ball straight into the floor
const TAP_MIN = 5.6;         // rebound when tapped from rest (~1.2m)
const TAP_MAX = 9.0;         // full rebound (~2.9m)
const REST_E = 0.55;         // untouched bounces die out quickly
const DASH_V = 7.2;          // swipe move speed
const BIG_V = 14.2;          // rise above the backboard (~6.7m)
const SHOOT_Y = 5.65;         // the outline turns green above this height
const PLAYER_SCALE = .87;
const SLOTS = [[-3.6, -0.6], [0, 0.5], [3.6, -0.6], [-3.9, -4.2], [3.9, -4.2], [0, -6.6]];
// defender strength per difficulty; it also creeps up with every goal
const LEVELS = {
  easy:   { name: 'やさしい', windup: 0.85, speed: 12, range: 5.6, busy: 1, gap: 0.8, reach: 3.6, cool: [2.2, 3.2], lead: 0.35, start: 2, max: 3, hit: 0.28, ramp: 0.8 },
  normal: { name: 'ふつう',   windup: 0.66, speed: 14, range: 6.3, busy: 3, gap: 0.55, reach: 4.0, cool: [1.6, 2.5], lead: 0.5, start: 3, max: 5, hit: 0.29, ramp: 0.8 },
  hard:   { name: 'つよい',   windup: 0.52, speed: 15, range: 7.0, busy: 3, gap: 0.45, reach: 4.4, cool: [1.1, 1.8], lead: 0.75, start: 4, max: 6, hit: 0.31, ramp: 0.6 },
};
let level = LEVELS[localStorage.getItem('oreball-level')] ? localStorage.getItem('oreball-level') : 'normal';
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
scene.fog = new THREE.FogExp2(0x657686, .022);
scene.background = new THREE.Color(0x232a35);
const camera = new THREE.PerspectiveCamera(56, 1, 0.1, 300);

scene.add(new THREE.HemisphereLight(0xf2f5ff, 0x858698, 1.95));
const sun = new THREE.DirectionalLight(0xfff4e6, 1.76);
sun.position.set(-6, 30, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 19, bottom: -19, near: 1, far: 80 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

let baseFov = 0;
let portrait = 0; // 0 = landscape tablet framing, 1 = tall phone framing
function resize() {
  const w = innerWidth, h = innerHeight, a = w / h;
  renderer.setSize(w, h, false);
  camera.aspect = a;
  portrait = clamp((1.0 - a) / 0.5, 0, 1);
  // keep roughly the same court width on screen as a landscape tablet
  baseFov = clamp(2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(37.5)) / a)), 50, 78);
  camera.fov = baseFov;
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
        g.fillStyle = `hsl(${rand(30, 36)}, ${rand(52, 64)}%, ${rand(56, 69)}%)`;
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
    g.fillStyle = 'rgba(88,148,84,.78)';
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
  const rail = (length) => {
    const map = canvasTex(128, 64, g => {
      g.fillStyle = '#37414b';
      g.fillRect(0, 0, 128, 6); g.fillRect(0, 59, 128, 5);
      for (let i = 0; i < 128; i += 16) g.fillRect(i, 0, 3, 64);
    });
    map.wrapS = THREE.RepeatWrapping;
    map.repeat.x = length / 1.5;
    return MSM({ map, alphaTest: .35, side: THREE.DoubleSide });
  };
  const sideRail = rail(39), endRail = rail(26);
  const rows = 8, step = 0.8, rise = 0.48, deck = 3.2;
  const SX = 13, SZ = 19.5;
  const glass = MSM({ map: canvasTex(256, 192, (g, w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#728fa4'); sky.addColorStop(1, '#bbced6');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    g.fillStyle = '#2e3845';
    g.fillRect(0, 95, w, 4);
    for (let x = 0; x <= 256; x += 64) g.fillRect(x - 2, 0, 4, h);
    g.fillRect(0, h - 5, w, 5);
  }), emissive: 0x263240 });
  // side balconies (x)
  for (const s of [-1, 1]) {
    box(s < 0 ? -SX - 0.3 : SX, s < 0 ? -SX : SX + 0.3, 0, deck, -SZ, SZ, darker);
    for (let i = 0; i < rows; i++) {
      const a = SX + i * step, y = deck + i * rise;
      box(s < 0 ? -(a + step) : a, s < 0 ? -a : a + step, deck - 0.4, y, -SZ, SZ, i % 2 ? standA : standB);
      for (let z = -SZ + 0.4; z < SZ - 0.3; z += 0.58) if (Math.random() > 0.1) crowd.push([s * (a + 0.42), y, z + rand(-0.05, 0.05), s < 0 ? Math.PI / 2 : -Math.PI / 2]);
    }
    box(s < 0 ? -SX - 0.05 : SX - 0.05, s < 0 ? -SX + 0.05 : SX + 0.05, deck, deck + 0.85, -SZ, SZ, sideRail);
    for (let z = -SZ + 2; z < SZ; z += 5.5) box(s * (SX - 0.6) - 0.22, s * (SX - 0.6) + 0.22, 0, deck, z - 0.22, z + 0.22, pillar);
    const back = SX + rows * step;
    box(s < 0 ? -back - 0.5 : back, s < 0 ? -back : back + 0.5, 0, 16, -SZ - 8, SZ + 8, dark);
    for (let z = -SZ; z < SZ; z += 6) box(s < 0 ? -back + 0.02 : back - 0.06, s < 0 ? -back + 0.06 : back - 0.02, 8.15, 12.6, z + 0.3, z + 5.5, glass, { receive: false });
  }
  // end balconies (z)
  for (const s of [-1, 1]) {
    box(-SX, SX, 0, deck, s < 0 ? -SZ - 0.3 : SZ, s < 0 ? -SZ : SZ + 0.3, darker);
    for (let i = 0; i < rows; i++) {
      const a = SZ + i * step, y = deck + i * rise;
      const edge = SX + rows * step;
      if (s < 0) {
        for (const [left, right] of [[-edge, -1.55], [1.55, edge]]) {
          box(left, right, deck - .4, y, -a - step, -a, i % 2 ? standA : standB);
        }
        box(-1.55, 1.55, deck - .4, deck, -a - step, -a, standA);
      } else box(-edge, edge, deck - .4, y, a, a + step, standB);
      for (let x = -SX - i * step + 0.3; x < SX + i * step - 0.3; x += 0.58) {
        if (s < 0 && (Math.abs(x) < 1.65 || Math.abs(Math.abs(x) - 8.5) < .85)) continue; // aisle behind the target basket
        if (Math.random() > 0.1) crowd.push([x + rand(-0.05, 0.05), y, s * (a + 0.42), s < 0 ? 0 : Math.PI]);
      }
    }
    if (s < 0) {
      box(-SX, -1.55, deck, deck + .85, -SZ - .05, -SZ + .05, endRail);
      box(1.55, SX, deck, deck + .85, -SZ - .05, -SZ + .05, endRail);
    } else box(-SX, SX, deck, deck + .85, SZ - .05, SZ + .05, endRail);
    for (let x = -10; x < SX; x += 4) box(x - 0.22, x + 0.22, 0, deck, s * (SZ - 0.6) - 0.22, s * (SZ - 0.6) + 0.22, pillar);
    const back = SZ + rows * step;
    box(-SX - 10, SX + 10, 0, 16, s < 0 ? -back - 0.5 : back, s < 0 ? -back : back + 0.5, dark);
    for (let x = -SX - 4; x < SX + 4; x += 6) box(x + 0.3, x + 5.5, 8.15, 12.6, s < 0 ? -back + 0.02 : back - 0.06, s < 0 ? -back + 0.06 : back - 0.02, glass, { receive: false });
  }
  const exit = -SZ - step * 3;
  box(-1.55, 1.55, deck, deck + 2.65, exit - .2, exit, dark);
  for (const x of [-.55, .55]) {
    box(x - .53, x + .53, deck, deck + 2, exit, exit + .06, darker);
    box(x - .38, x + .38, deck + 1, deck + 1.73, exit + .06, exit + .08, pillar);
  }
  box(-.27, .27, deck + 2.12, deck + 2.28, exit, exit + .1, new THREE.MeshBasicMaterial({ color: 0x60ba97 }));
  // tunnel door behind the target basket
  box(-1.4, 1.4, 0, 2.6, -SZ - 0.32, -SZ - 0.28, MSM({ color: 0x1c222b }));

  // tables
  const table = MSM({ color: 0x3a3f48 }), top = MSM({ color: 0x6b5a46 });
  box(-10.4, -9.4, 0, 0.78, -4.2, -1.2, table, { cast: true });
  box(-10.45, -9.35, 0.78, 0.84, -4.25, -1.15, top, { cast: true });
  box(8.25, 9.25, 0, 0.78, -1.8, 4.2, table, { cast: true });
  box(8.2, 9.3, 0.78, 0.84, -1.85, 4.25, top, { cast: true });
  for (let z = -3.7; z <= -1.6; z += 0.8) person(-10.9, z, 0x2d6a6a, false, Math.PI / 2);
  for (let z = -1.2; z <= 3.8; z += 0.85) person(9.65, z, 0xe9ecef, false, -Math.PI / 2);
  for (let z = -1.2; z <= 3.8; z += .85) box(8.64, 9.04, .84, .87, z - .25, z + .25, darker);
  // bench (seated, white) and the red team standing at the far end
  box(8.55, 9.25, 0, 0.45, 4.5, 12.4, MSM({ color: 0x2a3140 }), { cast: true });
  for (let z = 4.8; z <= 12; z += 0.74) person(8.88, z, 0xf4f4f4, false, -Math.PI / 2);
  for (let z = -13.4; z <= -8.6; z += 0.55) person(8.7, z, 0xd8312c, true, -Math.PI / 2 + 0.3);
}
// Batch the static sideline figures so extra limbs cost a single draw call.
const benchParts = [];
function person(x, z, shirt, standing, yaw) {
  const skin = [0x8d5a3b, 0xc68d64, 0xe7b98f, 0x5a3a26][Math.floor(Math.random() * 4)];
  const part = (color, dx, y, dz, w, h, depth, tilt = 0) => {
    const position = V3(x + dx * Math.cos(yaw) + dz * Math.sin(yaw), y, z - dx * Math.sin(yaw) + dz * Math.cos(yaw));
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ'));
    benchParts.push([new THREE.Matrix4().compose(position, rotation, V3(w, h, depth)), color]);
  };
  const hip = standing ? .84 : .52;
  part(shirt, 0, hip + .31, 0, .38, .61, .24);
  part(skin, 0, hip + .75, 0, .21, .26, .22);
  part(0x211b19, 0, hip + .86, -.02, .23, .11, .24);
  for (const side of [-1, 1]) {
    part(skin, side * .235, hip + .27, .08, .09, .57, .1, -.28);
    part(0x203053, side * .11, hip - (standing ? .15 : 0), standing ? 0 : .15, .18, standing ? .4 : .16, standing ? .2 : .45);
    const knee = standing ? 0 : .35;
    part(skin, side * .11, .29, knee, .12, .46, .12);
    part(0xeef3ff, side * .11, .065, knee + .06, .15, .11, .26);
  }
}
function buildBench() {
  const figures = new THREE.InstancedMesh(new THREE.BoxGeometry(), MSM({}), benchParts.length);
  benchParts.forEach(([matrix, color], i) => {
    figures.setMatrixAt(i, matrix);
    figures.setColorAt(i, new THREE.Color(color));
  });
  figures.castShadow = true;
  scene.add(figures);
  benchParts.length = 0;
}

const crowdBodyGeo = new THREE.CylinderGeometry(.22, .17, .54, 6).scale(1, 1, .85).translate(0, .27, 0);
// Instance the seated silhouette once per spectator. The upper cap and
// trousers share a dark material and follow the same pose as the shirt.
function spectatorDetails() {
  const vertices = [], normals = [];
  const append = geometry => {
    const g = geometry.toNonIndexed();
    vertices.push(...g.attributes.position.array);
    normals.push(...g.attributes.normal.array);
    g.dispose(); geometry.dispose();
  };
  append(new THREE.SphereGeometry(.137, 8, 4, 0, 2 * Math.PI, 0, 1.56).translate(0, .69, -.018));
  for (const x of [-.105, .105]) {
    append(new THREE.BoxGeometry(.16, .17, .36).translate(x, .025, .12));
    append(new THREE.BoxGeometry(.125, .34, .14).translate(x, -.115, .24));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}
const crowdHeadGeo = new THREE.SphereGeometry(.126, 8, 6).translate(0, .66, 0);
let crowdBodies, crowdHeads, crowdDetails;
const crowdAnim = [];
function buildCrowd() {
  const n = crowd.length;
  crowdBodies = new THREE.InstancedMesh(crowdBodyGeo, MSM({ color: 0xffffff }), n);
  crowdHeads = new THREE.InstancedMesh(crowdHeadGeo, MSM({ color: 0xffffff }), n);
  crowdDetails = new THREE.InstancedMesh(spectatorDetails(), MSM({ color: 0x282833 }), n);
  // All three meshes have the same transforms, including during celebrations.
  crowdHeads.instanceMatrix = crowdDetails.instanceMatrix = crowdBodies.instanceMatrix;
  const shirts = [0x3f5f8f, 0xffffff, 0x8b9aa8, 0x2a3c66, 0xc94a4a, 0x6d7f5a, 0x222831, 0xd9d2c3, 0x4b74a8, 0xa04545];
  const skins = [0x8d5a3b, 0xc68d64, 0xe7b98f, 0x5a3a26, 0xf1c9a5];
  const c = new THREE.Color();
  crowd.forEach((p, i) => {
    c.setHex(shirts[(Math.random() * shirts.length) | 0]).offsetHSL(0, 0, rand(-0.05, 0.05));
    crowdBodies.setColorAt(i, c);
    crowdHeads.setColorAt(i, c.setHex(skins[(Math.random() * skins.length) | 0]));
    crowdAnim.push({ x: p[0], y: p[1], z: p[2], yaw: p[3], ph: Math.random() * 6.28, f: rand(5, 9), s: rand(0.92, 1.08) });
  });
  scene.add(crowdBodies, crowdHeads, crowdDetails);
  updateCrowd(0, 0);
}
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = V3(), _p = V3();
const upAxis = V3(0, 1, 0);
let crowdTime = 0, lastCrowdUpdate = -1;
function updateCrowd(dt, excite) {
  crowdTime += dt;
  if (crowdTime - lastCrowdUpdate < (excite > 0 ? 1 / 30 : 1 / 12)) return;
  lastCrowdUpdate = crowdTime;
  for (let i = 0; i < crowdAnim.length; i++) {
    const a = crowdAnim[i];
    const hop = Math.max(0, Math.sin(crowdTime * a.f + a.ph)) * (0.02 + excite * 0.4);
    _p.set(a.x, a.y + hop, a.z); _s.set(a.s, a.s, a.s);
    _q.setFromAxisAngle(upAxis, a.yaw);
    crowdBodies.setMatrixAt(i, _m4.compose(_p, _q, _s));

  }
  crowdBodies.instanceMatrix.needsUpdate = true;

}

// ---------- hoops ----------
const nets = [];
function buildHoop(rim, sign, ghost) {
  const T = (o) => ghost ? { ...o, transparent: true, opacity: 0.16, depthWrite: false } : o;
  const coll = !ghost;
  const poleMat = MSM(T({ color: 0x2456a6, roughness: 0.5 }));
  const pz = rim.z + sign * 2.3;
  box(-0.37, 0.37, 0, 3.5, pz - 0.14, pz + 0.14, poleMat, { cast: !ghost, collide: coll });
  box(-0.4, 0.4, 0, 0.3, pz - 0.5, pz + 0.5, MSM(T({ color: 0x1d3f7a })), { cast: !ghost });
  const bz = rim.z + sign * 0.6;
  box(-0.07, 0.07, 3.3, 3.44, Math.min(pz, bz), Math.max(pz, bz), poleMat, { cast: !ghost });
  const boardTex = canvasTex(256, 150, (g, w, h) => {
    g.fillStyle = 'rgba(225,240,250,.35)'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.strokeRect(5, 5, w - 10, h - 10);
    g.lineWidth = 5; g.strokeRect(w / 2 - 38, h - 66, 76, 48);
  });
  const board = box(-1.16, 1.16, 2.83, 4.2, Math.min(bz, bz + sign * 0.05), Math.max(bz, bz + sign * 0.05),
    MSM({ map: boardTex, transparent: true, opacity: ghost ? 0.3 : 0.95, roughness: 0.15, depthWrite: !ghost }), { collide: coll });
  board.renderOrder = 2;
  const rimMat = MSM(T({ color: 0xff5a14, roughness: 0.4, metalness: 0.3 }));
  const torus = new THREE.Mesh(new THREE.TorusGeometry(rim.r, rim.tube, 8, 36), rimMat);
  torus.rotation.x = Math.PI / 2;
  torus.position.set(rim.x, rim.y, rim.z);
  torus.castShadow = !ghost;
  scene.add(torus);
  box(-0.05, 0.05, rim.y - 0.04, rim.y + 0.01, Math.min(bz, rim.z + sign * rim.r), Math.max(bz, rim.z + sign * rim.r), rimMat);
  const N = 12, RINGS = 6, segs = [];
  for (let j = 0; j < RINGS - 1; j++) for (let k = 0; k < N; k++) segs.push([j, k, j + 1, k], [j, k, j + 1, (k + N - 1) % N]);
  for (let k = 0; k < N; k++) segs.push([RINGS - 1, k, RINGS - 1, (k + 1) % N]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segs.length * 6), 3));
  const net = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xdde2eb, transparent: true, opacity: ghost ? .12 : .68 }));
  scene.add(net);
  const n = { rim, net, segs, N, RINGS, swish: 0 };
  nets.push(n);
  updateNet(n, 0);
  return n;
}
function updateNet(n, dt) {
  if (!n.swish && n.settled) return;
  n.swish = Math.max(0, n.swish - dt * 1.4);
  n.settled = n.swish === 0;
  const s = Math.sin(n.swish * 9) * n.swish;
  const { rim, N, RINGS } = n;
  const pt = (j, k) => {
    const f = j / (RINGS - 1);
    const bulge = Math.max(0, 1 - Math.abs(f - (1 - n.swish) * 3) * 2.2) * n.swish;
    const r = rim.r * (1 - .36 * f + .32 * bulge * f) * (1 - s * .25 * f);
    const a = ((k + j * 0.5) / N) * Math.PI * 2;
    return [rim.x + Math.cos(a) * r, rim.y - f * .61 * (1 + s * .45), rim.z + Math.sin(a) * r];
  };
  const arr = n.net.geometry.attributes.position.array;
  n.segs.forEach((sg, i) => { arr.set(pt(sg[0], sg[1]), i * 6); arr.set(pt(sg[2], sg[3]), i * 6 + 3); });
  n.net.geometry.attributes.position.needsUpdate = true;
}

buildFloor();
buildArena();
buildBench();
buildCrowd();
const targetNet = buildHoop(RIM, -1, false);
const nearStart = scene.children.length;
buildHoop(NEAR, 1, true);
const nearHoop = scene.children.slice(nearStart);

// ---------- ball ----------
const ballTex = canvasTex(512, 256, (g, w, h) => {
  g.fillStyle = '#e0631a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,40,0' : '255,170,100'},.22)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  g.strokeStyle = '#48250f'; g.lineWidth = 4.5;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  for (const x of [w / 4, w * 3 / 4]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (const cx of [0, w / 2, w]) for (const sgn of [1, -1]) {
    g.beginPath();
    for (let y = 0; y <= h; y += 4) { const lat = (y / h - 0.5) * Math.PI; const x = cx + sgn * Math.asin(.61 * Math.cos(lat)) * w / (2 * Math.PI); y === 0 ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.stroke();
  }
});
const ballShape = new THREE.Group();
const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 36, 24), MSM({ map: ballTex, roughness: 0.7 }));
ballMesh.rotation.set(.32, .57, -.44);
ballShape.add(ballMesh); scene.add(ballShape);
// green outline = ready to shoot
const outline = new THREE.Mesh(new THREE.SphereGeometry(BALL_R * 1.14, 32, 20), new THREE.MeshBasicMaterial({ color: 0x46e65a, side: THREE.BackSide }));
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
// Low-poly uniforms and articulated limbs. Local +Z faces the ball.
const taper = (top, bottom, height, depth = 1) =>
  new THREE.CylinderGeometry(top, bottom, height, 10).scale(1, 1, depth);
const G = {
  torso: taper(.32, .245, .6, .59),
  shorts: taper(.24, .26, .21, .65),
  neck: taper(.085, .092, .16),
  head: new THREE.SphereGeometry(.14, 12, 10).scale(.91, 1.15, .97),
  hair: new THREE.SphereGeometry(.145, 12, 8, 0, Math.PI * 2, 0, 1.65),
  sleeve: taper(.108, .095, .21),
  arm: taper(.079, .062, .37),
  forearm: taper(.067, .044, .32),
  hand: new THREE.SphereGeometry(.062, 8, 6).scale(1, 1.48, 1),
  thigh: taper(.126, .105, .48),
  hem: taper(.143, .128, .33),
  shin: taper(.096, .056, .46),
  sock: taper(.073, .064, .16),
  shoe: new THREE.BoxGeometry(.18, .13, .32),
  sole: new THREE.BoxGeometry(.188, .042, .33),
};
const M = {
  jersey: MSM({ color: 0xe52236 }),
  shorts: MSM({ color: 0x172e69 }),
  shoe: MSM({ color: 0x3865a3 }),
  white: MSM({ color: 0xf5f6ff }),
  hair: MSM({ color: 0x251a17 }),
  hull: new THREE.MeshBasicMaterial({ color: 0xff263d, side: THREE.BackSide }),
};
const downAxis = V3(0, -1, 0);
function bone(group, from, to, length) {
  const axis = group.position.subVectors(to, from);
  group.scale.y = axis.length() / length;
  group.quaternion.setFromUnitVectors(downAxis, axis.normalize());
  group.position.copy(from);
}
// floor arrow that shows where a defender is about to slide
const arrowMat = () => new THREE.MeshBasicMaterial({ color: 0xff4a3a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
function makeArrow() {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(0.31, 1).translate(0, 0.5, 0), arrowMat());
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
    this.startY = 0;
    const skin = MSM({ color: skins[i % skins.length], roughness: 0.75 });
    const root = new THREE.Group();
    this.hulls = [];
    const joint = (parent, x = 0, y = 0) => {
      const j = new THREE.Group();
      parent.add(j); j.position.set(x, y, 0);
      return j;
    };
    const add = (parent, geo, mat, y, z = 0) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, y, z); mesh.castShadow = true; parent.add(mesh);
      const h = new THREE.Mesh(geo, M.hull);
      h.scale.set(1.24, 1.12, 1.24); h.visible = false;
      mesh.add(h); this.hulls.push(h);
      return mesh;
    };
    this.chest = joint(root);
    add(this.chest, G.torso, M.jersey, .4);
    add(root, G.shorts, M.shorts, .025);
    add(this.chest, G.neck, skin, .73);
    this.head = joint(this.chest, 0, .88);
    add(this.head, G.head, skin, 0);
    add(this.head, G.hair, M.hair, .03, -.018);
    this.sides = [-1, 1].map(sign => {
      const arm = joint(this.chest, sign * .267, .61);
      add(arm, G.arm, skin, -.17);
      add(arm, G.sleeve, M.jersey, -.072);
      const elbow = joint(arm, 0, -.335);
      add(elbow, G.forearm, skin, -.14);
      add(elbow, G.hand, skin, -.34);
      const thigh = joint(root), shin = joint(root), foot = joint(root);
      add(thigh, G.thigh, skin, -.23);
      add(thigh, G.hem, M.shorts, -.14);
      add(shin, G.shin, skin, -.21);
      add(shin, G.sock, M.white, -.35);
      add(foot, G.shoe, M.shoe, -.018, .05);
      add(foot, G.sole, M.white, -.081, .05);
      return { palm: V3(), anchor: V3(), target: V3(), origin: V3(), sign, arm, elbow, thigh, shin, foot, hip: V3(sign * .13, 0, 0), knee: V3(), ankle: V3(), bend: V3() };
    });
    this.root = root;
    scene.add(root);
    this.arrow = makeArrow();
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12 * 3), 3));
    this.trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xff542c }));
    this.trail.frustumCulled = false;
    this.trail.visible = false;
    scene.add(this.trail);
    this.arrowOp = 0;
    root.scale.setScalar(PLAYER_SCALE);
    this.crouch = 0;
    this.lit = false;
  }
  place(x, z) {
    this.home.set(x, 0, z);
    this.handsFirst = false;
    this.nextHands = x !== 0;
    this.feet.set(x, 0, z); this.vel.set(0, 0, 0); this.state = 'guard'; this.t = 0; this.y = 0; this.start = null;
    this.yaw = 0; this.cool = rand(0.2, 1.0); this.arrowOp = 0; this.runAmt = this.crouch = 0;
    this.rp.set(x, .88, z); uprightQ(0, 0, this.rq);
    this.stepping = null; this.commit = 0;
    for (const leg of this.sides) leg.anchor.set(x + leg.sign * .61 * PLAYER_SCALE, 0, z);
  }
  setLit(on) { if (on !== this.lit) { this.lit = on; for (const h of this.hulls) h.visible = on; } }
}
// Each foot stays planted in court coordinates until the other one lands.
function stepFeet(d, dt, width, crouch) {
  const speed = d.vel.length();
  const duration = clamp(.235 - speed * .032, .105, .235);
  const sin = Math.sin(d.yaw), cos = Math.cos(d.yaw);
  let candidate, error = .115;
  for (const leg of d.sides) {
    const x = leg.sign * width * PLAYER_SCALE, z = leg.sign * crouch * .09;
    leg.target.set(d.feet.x + x * cos + z * sin, 0, d.feet.z - x * sin + z * cos);
    const gap = leg.anchor.distanceTo(leg.target);
    if (gap > error) { candidate = leg; error = gap; }
  }
  if (!d.stepping && candidate && !d.commit) {
    d.stepping = candidate;
    candidate.origin.copy(candidate.anchor);
    d.stepTime = 0;
    d.stepLength = duration;
  }
  const leg = d.stepping;
  if (!leg) return;
  d.stepTime += dt;
  const t = Math.min(1, d.stepTime / d.stepLength);
  leg.target.addScaledVector(d.vel, duration * .55);
  leg.anchor.lerpVectors(leg.origin, leg.target, t * t * (3 - 2 * t));
  leg.anchor.y = Math.sin(Math.PI * t) * clamp(leg.origin.distanceTo(leg.target) * .38, .055, .235);
  if (t === 1) { leg.anchor.y = 0; d.stepping = null; }
}

function posePlayer(d, dt, pitch, crouch, slide, stride) {
  d.crouch = damp(d.crouch, crouch, 19, dt);
  const c = d.crouch;
  const standing = d.state === 'guard' || d.state === 'windup' || d.state === 'return';
  if (standing) stepFeet(d, dt, .61 + .075 * c - .34 * stride, c);
  const sway = Math.sin(d.phase) * stride;
  const prone = d.handsFirst && !standing;
  const kick = d.state === 'dive' ? Math.sin(Math.PI * clamp(d.t / .38, 0, 1)) : 0;
  const side = d.leadSide || -1;
  d.chest.rotation.set(pitch, -.15 * sway + side * .68 * slide,
    -.08 * sway - side * (.21 * slide + .24 * kick), 'ZXY');
  d.head.rotation.x = -pitch * .72 - clamp((ball.p.y - 1.5) * .12, -.12, .42);
  d.head.rotation.y = -side * .48 * slide;
  if (prone) {
    d.chest.rotation.set(pitch, 0, 0);
    d.head.rotation.set(-pitch * .48, 0, 0);
  }
  const sin = Math.sin(d.yaw), cos = Math.cos(d.yaw);
  for (const { sign, arm, elbow, thigh, shin, foot, hip, knee, ankle, bend, anchor } of d.sides) {
    const swing = sign * sway;
    const split = sign === side;
    const reach = split ? 2.3 + .82 * kick : .94;
    arm.rotation.set(lerp(-.32 + swing * .72, split ? -.24 : .35, slide), 0,
      sign * lerp(1.17 - stride * .48 + c * .13, reach, slide), 'ZXY');
    elbow.rotation.x = lerp(-.35 - .86 * c - .74 * stride, -.38, slide);
    elbow.rotation.z = -sign * lerp(.26 + c * .68, .22, slide);
    if (prone) {
      // Extend both arms along the floor, then fold them under the shoulders to rise.
      const push = d.state === 'getup' ? Math.sin(Math.PI * clamp(d.t / .45, 0, 1)) : 0;
      arm.rotation.set(lerp(-.32, -2.84, slide) + .86 * push, 0, sign * lerp(1.17, .09, slide));
      elbow.rotation.set(-.35 + .1 * slide - push, 0, -sign * .23);
    } else if (d.handsFirst && d.state === 'windup') {
      arm.rotation.x -= .64 * c;
      arm.rotation.z *= 1 - .55 * c;
      elbow.rotation.x = -.55;
    }
    if (standing) {
      const dx = (anchor.x - d.feet.x) / PLAYER_SCALE, dz = (anchor.z - d.feet.z) / PLAYER_SCALE;
      ankle.set(dx * cos - dz * sin, .12 - d.rp.y + anchor.y, dx * sin + dz * cos);
    } else {
      ankle.set(sign * lerp(.61, split ? .93 : .44, slide),
        .12 - d.rp.y + slide * (d.y + (split ? .08 + .28 * kick : .035)),
        lerp(0, split ? .4 : .5, slide));
      if (prone) {
        ankle.set(sign * lerp(.61, .26, slide),
          .12 - d.rp.y + slide * (d.y + .08 + .26 * kick),
          -.89 * slide);
      }
      anchor.set(d.feet.x + PLAYER_SCALE * (ankle.x * cos + ankle.z * sin), 0,
        d.feet.z + PLAYER_SCALE * (ankle.z * cos - ankle.x * sin));
    }
    // Limit reach during a rapid pivot before solving the knee.
    const radius = Math.sqrt(Math.max(0, .96 ** 2 - ankle.y ** 2));
    const span = Math.hypot(ankle.x - hip.x, ankle.z);
    if (span > radius) {
      ankle.x = hip.x + (ankle.x - hip.x) * radius / span;
      ankle.z *= radius / span;
    }
    const axis = foot.position.subVectors(ankle, hip);
    const half = axis.length() * .5;
    axis.normalize();
    bend.set(sign * .53, slide * 1.5, 1 - slide * .65);
    if (prone) bend.set(sign * .46, -.15 * slide, 1 - slide);
    bend.addScaledVector(axis, -axis.dot(bend)).normalize();
    knee.copy(hip).lerp(ankle, .5).addScaledVector(bend, Math.sqrt(Math.max(0, .46 ** 2 - half ** 2)));
    if (prone) knee.y = Math.max(knee.y, .12 - d.rp.y);
    bone(thigh, hip, knee, .46);
    bone(shin, knee, ankle, .44);
    foot.position.copy(ankle);
    foot.rotation.set((prone ? .95 : -.65) * slide, sign * (.32 + slide * .48), 0, 'YXZ');
  }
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
const swatRing = new THREE.Mesh(new THREE.RingGeometry(.53, .59, 48),
  new THREE.MeshBasicMaterial({ color: 0xff4937, transparent: true, depthWrite: false }));
swatRing.visible = false;
scene.add(swatRing);
let swatAge = 1;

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
}

// ---------- game state ----------
const game = { state: 'title', mode:'ball', target:6, left:60, me: 0, op: 0, excite: 0, paused: false, guided: false };
let timeScale = 1;

const player = athlete();
scene.add(player.root);
player.root.visible = false;
let guard = null;
const movement = movementInput($('stick'));
const court = freeCourt(player.root, movement, RIM, HW, HL);
const spots = [[0,4.6],[-3,4],[3,4],[-2,6],[2,6]];
const attempt = { phase:'ready', t:0, index:0, origin:V3() };
const freeMode = () => game.mode === 'free';
const playerMode = () => game.mode !== 'ball';
const practice = () => freeMode() && game.target === 0;
const meter = $('meter').querySelector('b');
const zone = $('meter').querySelector('i');
const cue = $('cue');
const smooth = THREE.MathUtils.smoothstep;
const shotPoints = () => freeMode() && !inGreen(player.root.position.x, player.root.position.z) ? 3 : 2;
const interval = () => {
  const width = {easy:.15, normal:.1, hard:.065}[level];
  return freeMode() ? width * clamp(1.4 - court.distance() * .072, .45, 1.24) : width;
};

function setCue(text) {
  if (cue.textContent !== text) cue.textContent = text;
}

function refreshRange() {
  if (freeMode()) {
    const distance = court.distance().toFixed(1) + ' m';
    const value = shotPoints();
    if ($('distance').textContent !== distance) $('distance').textContent = distance;
    if ($('points').textContent !== value + '点') {
      $('points').textContent = value + '点';
      $('points').classList.toggle('long', value === 3);
    }
    if (attempt.phase === 'ready') {
      const kind = chooseMove(court.distance(),movement.x,movement.z);
      setCue(court.blocked() || labels[kind] + '　長押し');
    }
  }
  const width = Number((interval() * 200).toFixed(2)) + '%';
  if (zone.style.width !== width) zone.style.width = width;
}

function dribble(dt) {
  if (court.move(dt, true)) sfx.bounce(4);
  if (guard) bodyContact(player.root.position,defenders[0].feet,HW,HL);
  ball.p.copy(player.pose(.22,0,0,0,court.motion,1,true));
}

function cancelGather() {
  if (attempt.plan) {
    const {x,z} = attempt.plan;
    player.root.position.set(x,0,z);
  }
  readyShot();
}

function readyShot() {
  Object.assign(attempt, {phase:'ready', t:0, input:null, plan:null});
  if (freeMode()) {
    dribble(0);
  } else {
    const [x,z] = spots[attempt.index % spots.length];
    player.root.position.set(x,0,RIM.z+z);
    player.root.rotation.y = Math.atan2(x,z);
    ball.p.copy(player.pose(.14,0,0,0));
  }
  ball.v.set(0,0,0);
  meter.style.left = '0%';
  $('shootBtn').classList.remove('pressed', 'busy');
  $('meter').classList.remove('good');
  setCue('長押しして、緑で離す');
  refreshRange();
}

function hold(input) {
  if (game.state !== 'play' || game.paused || attempt.phase !== 'ready') return;
  if (freeMode() && court.blocked()) {
    setCue(court.blocked());
    return;
  }
  refreshRange();
  const plan = freeMode() ? planMove(player.root,RIM,movement) : null;
  Object.assign(attempt, {phase:'hold', t:0, input, plan, window:interval(), points:shotPoints()});
  $('shootBtn').classList.add('pressed');
  setCue(plan ? labels[plan.kind] + '　緑で離す' : '緑で離す！');
}

function release(input) {
  const a = attempt;
  if (game.paused || game.state !== 'play' || a.phase !== 'hold' || a.input !== input) return;
  const error = a.t - .7;
  a.hit = Math.abs(error) <= a.window + 1e-8;
  a.side = Math.sign(error);
  setCue(a.hit ? 'ナイスタイミング！' : error < 0 ? '早すぎた' : '遅すぎた');
  $('shootBtn').classList.remove('pressed');
  $('shootBtn').classList.add('busy');
  a.load = smooth(a.t, 0, .45);
  a.gatherTime = a.t;
  a.phase = 'jump';
  a.t = 0;
}

function launch() {
  const a = attempt, b = ball;
  if (guard && canBlock(guard,defenders[0].feet,player.root.position,b.p,RIM)) {
    // Reuse the rebound and automatic return, with no second scoring check.
    a.phase = 'finish';
    a.crossing = a.t;
    const normal = _t.subVectors(player.root.position,defenders[0].feet).normalize();
    b.v.copy(normal).multiplyScalar(3.2);
    b.v.y = -2;
    game.op++;
    updateHUD();
    sfx.rim();
    setCue('ブロック！　斜め前か後ろで回避');
    $('meter').classList.remove('good');
    popup('ブロック！');
    return;
  }
  a.phase = 'flight';
  const range = court.distance();
  // The flight time grows with range so the ball descends into the basket.
  const kind = a.plan?.kind;
  const loft = kind === 'floater' ? .22 : kind === 'hook' ? .15 : 0;
  const duration = kind === 'dunk' ? .115 : freeMode() ? Math.sqrt(.45 + range * .135) + loft : 1.03;
  const offset = a.hit ? 0 : a.side * .32;
  b.v.set(RIM.x + offset - b.p.x, RIM.y - b.p.y + 4.905 * duration ** 2, RIM.z - b.p.z).divideScalar(duration);
  sfx.shoot();
}

function flight(dt) {
  const a = attempt, b = ball;
  b.prev.copy(b.p);
  b.p.addScaledVector(b.v, dt);
  b.p.y -= 4.905 * dt * dt;
  b.v.y -= 9.81 * dt;
  if (a.phase === 'flight' && b.prev.y > RIM.y && b.p.y <= RIM.y) {
    a.phase = 'finish';
    a.crossing = a.t;
    // Interpolate at rim height for fast shots from the other end of court.
    const f = (b.prev.y - RIM.y) / (b.prev.y - b.p.y);
    const x = lerp(b.prev.x,b.p.x,f), z = lerp(b.prev.z,b.p.z,f);
    if (Math.hypot(x-RIM.x,z-RIM.z) < RIM.r - .12 - RIM.tube) {
      b.v.multiplyScalar(.27);
      b.v.y = -4;
      scored(a.points);
    } else {
      b.v.set(a.side * 2, 1.6, 2.2);
      sfx.rim();
      game.op++;
      updateHUD();
    }
  }
  if (b.p.y < .13) {
    b.p.y = .13;
    b.v.y = Math.abs(b.v.y) * .64;
    sfx.bounce(8);
  }
}

function shootingStep(dt) {
  const a = attempt, b = ball;
  a.t += dt;
  if (a.phase === 'ready') {
    if (freeMode()) dribble(dt);
    else b.p.copy(player.pose(.14 + .028 * Math.sin(a.t * 3),0,0,0));
    return;
  }
  if (a.phase === 'hold') {
    meter.style.left = Math.min(100, a.t * 100) + '%';
    $('meter').classList.toggle('good', Math.abs(a.t - .7) <= a.window);
    const action = a.plan && movePose(a.plan,a.t,0,player.root,HW,HL);
    if (a.plan) court.gather(dt);
    const blend = freeMode() ? 1 - smooth(a.t,0,.24) : 0;
    b.p.copy(player.pose(.14 + .86 * smooth(a.t,0,.45),0,0,0,court.motion,blend,true,action));
    if (a.t >= 1) release(a.input);
    return;
  }

  const t = a.t;
  const landing = a.plan?.landing ?? .65;
  const releaseTime = a.plan?.release ?? .34;
  const action = a.plan && movePose(a.plan,a.gatherTime,t,player.root,HW,HL);
  if (a.plan) {
    if (a.phase === 'jump') court.gather(dt);
    if (t >= landing) court.move(dt, false);
  }
  const jump = action?.jump ?? Math.max(0,4.905 * (t-.13) * (.65-t));
  const load = (.14 + .86 * a.load) * (1-smooth(t,0,.16)) + .14 * smooth(t,landing-.07,landing+.04)
    + .46 * smooth(t,landing-.1,landing+.02) * (1-smooth(t,landing+.02,landing+.31));
  const lift = smooth(t,.02,releaseTime) * (1-smooth(t,landing+.09,landing+.52));
  const gather = 1 - smooth(a.gatherTime + t,0,.24);
  const returning = a.phase === 'return';
  const run = freeMode() ? Math.max(gather, smooth(t,landing,landing+.33)) : 0;
  const follow = smooth(t,releaseTime,releaseTime+.12)*lift;
  const hand = player.pose(load,lift,follow,jump,court.motion,run,returning || gather > 0,action);
  if (a.phase === 'jump') {
    b.p.copy(hand);
    if (t >= releaseTime) launch();
    return;
  }
  if (returning) {
    const fraction = Math.min(1,(t - a.passStart) / a.duration);
    b.p.lerpVectors(a.origin, hand, fraction);
    b.p.y += 4 * fraction * (1 - fraction) * a.arc;
    if (fraction === 1) {
      resetBall();
      readyShot();
    }
    return;
  }
  flight(dt);
  if (a.phase !== 'finish' || game.state !== 'play') return;
  if (freeMode()) {
    if (t - a.crossing >= .42) {
      a.phase = 'return';
      a.passStart = t;
      a.origin.copy(b.p);
      a.duration = clamp(court.distance() / 15, .37, 1.45);
      a.arc = .5 * 9.81 * (a.duration / 2) ** 2;
      court.motion.beat = 0;
      court.motion.hand = court.motion.nextHand;
      setCue('ボールが戻ります');
    }
  } else if (t > 2.22) {
    a.index++;
    resetBall();
    readyShot();
    snapCamera();
  }
}

function finish(won){
  game.state='result';
  clearInput();
  $('hud').classList.add('hidden');
  $('guide').classList.add('hidden');
  $('outcome').textContent=won?'勝利！':'敗北';
  $('summary').textContent=game.me+'点 / 目標 '+game.target+'点　'+(won?'残り '+Math.ceil(game.left)+'秒':'時間切れ');
  $('result').classList.remove('hidden');
  popups.replaceChildren();
  if(!won) sfx.whistle();
}
function showOptions(){
  const full=playerMode();
  $('practice').classList.toggle('hidden', !freeMode());
  if (!freeMode() && !game.target) game.target=6;
  document.querySelector('.lead').textContent = practice()
    ? '時間無制限で練習。終了は一時停止から'
    : '60秒以内に目標達成で勝利！ 未達なら負け';
  $('freeRules').classList.toggle('hidden', !freeMode());
  $('ballRules').classList.toggle('hidden',full);
  $('playerRules').classList.toggle('hidden', game.mode !== 'player');
  document.querySelector('#levels span').textContent=freeMode() && $('guardOn').checked ? '守備とシュートの難しさ' : full?'シュートの難しさ':'ディフェンスの強さ';
  document.querySelector('.small').textContent=freeMode() ? '一時停止で技の一覧を確認できます。着地したら移動できます。' : full?'PC はスペース長押し ・ P で一時停止':'PC はクリック / Space で跳ねる ・ 矢印 / WASD で移動 ・ P で一時停止';
  for(const el of document.querySelectorAll('#targets button,#modes button')){
    const on=el.dataset.mode===game.mode || Number(el.dataset.pts)===game.target;
    el.classList.toggle('on',on);
    el.setAttribute('aria-pressed',on);
  }
}
for(const el of document.querySelectorAll('#targets button,#modes button')){
  el.onclick=()=>{
    if(el.dataset.mode) game.mode=el.dataset.mode;
    else game.target=Number(el.dataset.pts);
    showOptions();
  };
}
$('guardOn').addEventListener('change',showOptions);
showOptions();
$('retry').onclick=startGame;
$('back').onclick=toTitle;

function formation() {
  defenders.forEach((d, i) => d.place(SLOTS[i][0], SLOTS[i][1]));
}
function resetBall() {
  const b = ball;
  swatAge = 1; b.swatLock = 0;
  b.p.copy(START); b.prev.copy(START); b.v.set(0, 0, 0);
  b.green = false; b.shot = null; b.scoredT = 0; b.lostT = 0; b.slam = false;
}
function setDefenders(n) {
  while (defenders.length > n) { const d = defenders.pop(); scene.remove(d.root, d.arrow.g, d.trail); d.trail.geometry.dispose(); d.trail.material.dispose(); }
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
  game.state = 'play'; game.me = 0; game.op = 0; game.paused = false;
  game.left=60;
  last=performance.now();
  timeScale=1;
  acc=0;
  clearInput();
  popups.replaceChildren();
  $('result').classList.add('hidden');
  player.root.visible=playerMode();
  for (const part of nearHoop) part.visible = !freeMode();
  $('moveGuide').classList.toggle('hidden',!freeMode());
  $('freeControls').classList.toggle('hidden',!freeMode());
  $('hud').classList.toggle('free',freeMode());
  $('meter').classList.toggle('hidden',!playerMode());
  document.querySelector('.tm.op').textContent=playerMode()?'ミス':'DEF';
  ballMesh.scale.setScalar(playerMode() ? .12 / BALL_R : 1);
  guard = freeMode() && $('guardOn').checked ? guardState(level) : null;
  $('guardTip').classList.toggle('hidden', !guard);
  $('pressure').classList.toggle('hidden', !guard);
  setDefenders(guard ? 1 : playerMode() ? 0 : dif().start);
  if(playerMode()){
    attempt.index=0;
    if (freeMode()) court.reset();
    if (guard) {
      Object.assign(attempt,{phase:'ready',plan:null});
      const d = defenders[0];
      d.place(.28,RIM.z+4.65);
      d.setLit(false);
      d.trail.visible = d.arrow.g.visible = false;
      d.root.scale.setScalar(.96);
      updateGuard(0);
    }
    resetBall();
    readyShot();
    snapCamera();
  } else newRound(false);
  updateHUD();
  $('title').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (!playerMode() && !game.guided) $('guide').classList.remove('hidden');
}
function toTitle() {
  if (guard) {
    defenders[0].root.scale.setScalar(PLAYER_SCALE);
    guard = null;
  }
  clearInput();
  $('result').classList.add('hidden');
  player.root.visible=false;
  for (const part of nearHoop) part.visible = true;
  ballMesh.scale.setScalar(1);
  setDefenders(dif().start);
  game.state = 'title'; game.paused = false;
  $('pause').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('guide').classList.add('hidden');
  $('title').classList.remove('hidden');
  newRound(false);
}
function togglePause() {
  if (game.state !== 'play') return;
  clearInput();
  game.paused = !game.paused;
  last=performance.now();
  if(playerMode() && attempt.phase==='hold') cancelGather();
  $('pause').classList.toggle('hidden', !game.paused);
}

// ---------- ball actions ----------
const canShoot = () => ball.green && !ball.shot && ball.scoredT <= 0 && ball.lostT <= 0 && ball.p.y > SHOOT_Y;
function tap() {
  const b = ball;
  if (game.state !== 'play' || game.paused || player.root.visible) return;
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
function scored(points = 2) {
  const b = ball;
  b.scoredT = 1.3;
  b.shot = null; b.green = false;
  targetNet.swish = 1;
  burstT = 0;
  for (let i = 0; i < 14; i++) spawnPart(V3(RIM.x, RIM.y + 0.1, RIM.z), { add: true, color: 0xbfe9ff, size: 0.28, size1: 0.04, life: rand(0.25, 0.45), v: V3(rand(-5, 5), rand(1, 6), rand(-3, 4)), g: 14 });
  sfx.swish();
  if (game.state !== 'play') return;
  game.me += points;
  game.excite = 1;
  sfx.cheer(0.45, 2.0);
  popup(freeMode() ? '+' + points + ' 点！' : 'ゴール！', 'goal');
  updateHUD();
  if(!practice() && game.me>=game.target) finish(true);
}
function stolen(d) {
  const b = ball;
  b.lostT = 1.1; b.green = false; b.shot = null; b.slam = false;
  b.v.set(d.dir.x * 7, 4.5, d.dir.z * 7);
  game.op += 2;
  sfx.whistle();
  updateHUD();
}

// ---------- input ----------
const ptr = { id: null, x0: 0, y0: 0, t0: 0, used: false };
function clearInput() {
  movement.clear();
  court.stop();
  ptr.id = null;
}
function beginPointer(e) {
  if (game.state !== 'play' || game.paused || e.button !== 0) return;
  if (freeMode() && e.currentTarget === canvas && e.pointerType === 'touch' && e.clientX < innerWidth/2) return;
  e.preventDefault();
  sfx.init();
  if (ptr.id !== null) return;
  ptr.id = e.pointerId; ptr.x0 = e.clientX; ptr.y0 = e.clientY; ptr.t0 = performance.now(); ptr.used = false;
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  if(playerMode()) hold('pointer'); else tap();
}
canvas.addEventListener('pointermove', (e) => {
  if (playerMode() || e.pointerId !== ptr.id || ptr.used) return;
  const dx = e.clientX - ptr.x0, dy = e.clientY - ptr.y0;
  if (performance.now() - ptr.t0 > 320) { ptr.used = true; return; }
  if (Math.hypot(dx, dy) > Math.min(innerWidth, innerHeight) * 0.045 + 8) {
    ptr.used = true;
    dash(dx, dy); // screen right = +x, screen down = +z (towards the camera)
  }
});
function endPointer(e) {
  if (e.pointerId !== ptr.id) return;
  ptr.id = null;
  if (!playerMode()) return;
  if (e.type === 'pointerup') release('pointer');
  else if (attempt.phase === 'hold' && attempt.input === 'pointer') cancelGather();
}
for (const el of [canvas, $('shootBtn')]) {
  el.addEventListener('pointerdown', beginPointer);
  el.addEventListener('pointerup', endPointer);
  el.addEventListener('pointercancel', endPointer);
  el.addEventListener('lostpointercapture', endPointer);
  el.addEventListener('contextmenu', e => e.preventDefault());
}
addEventListener('keydown', (e) => {
  if (e.repeat || game.state!=='play') return;
  const k = e.key.toLowerCase();
  if(freeMode() && !game.paused && movement.key(k,true)) { e.preventDefault(); return; }
  if(playerMode() && k!=='p' && k!=='escape'){
    if(k===' ' && !game.paused){ e.preventDefault(); sfx.init(); hold('key'); }
    return;
  }
  if (k === ' ') { e.preventDefault(); sfx.init(); tap(); }
  else if (k === 'arrowup' || k === 'w') { tap(); dash(0, -1); }
  else if (k === 'arrowdown' || k === 's') { tap(); dash(0, 1); }
  else if (k === 'arrowleft' || k === 'a') { tap(); dash(-1, 0); }
  else if (k === 'arrowright' || k === 'd') { tap(); dash(1, 0); }
  else if (k === 'p' || k === 'escape') togglePause();
  else if (k === 'r' && game.state === 'play' && !game.paused) { resetBall(); snapCamera(); }
});
addEventListener('keyup', e => {
  movement.key(e.key.toLowerCase(), false);
  if (playerMode() && e.key === ' ') release('key');
});
addEventListener('blur', () => {
  if (game.state === 'play' && !game.paused && freeMode()) togglePause();
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden && game.state==='play' && !game.paused) togglePause();
});
$('startBtn').addEventListener('click', startGame);
function showLevel() {
  for (const el of document.querySelectorAll('#levels button')) el.classList.toggle('on', el.dataset.lv === level);
}
for (const el of document.querySelectorAll('#levels button')) {
  el.addEventListener('click', () => { level = el.dataset.lv; localStorage.setItem('oreball-level', level); showLevel(); });
}
showLevel();
// A second finger does not generate a click while the stick is held.
function pauseFromButton() {
  if (!game.paused) togglePause();
}
$('pauseBtn').addEventListener('pointerup', e => {
  if (e.pointerType === 'touch') pauseFromButton();
});
$('pauseBtn').addEventListener('click', pauseFromButton);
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
  const hd = Math.hypot(dx, dz);
  // A centered ball clears the entire ring, including when the radial vector is zero.
  if (hd < rim.r - rim.tube - BALL_R) return;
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
        const r = clamp(hd, 2.2, 2.9);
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
      // A prone dive is resolved at the palms after the pose has advanced.
      if (d.handsFirst) continue;
      // Test both visible legs instead of an invisible line ahead of the player.
      let dist = Infinity;
      for (const leg of d.sides) {
        _sa.copy(leg.hip).multiplyScalar(PLAYER_SCALE).applyQuaternion(d.rq).add(d.root.position);
        for (const joint of [leg.knee, leg.ankle]) {
          _sb.copy(joint).multiplyScalar(PLAYER_SCALE).applyQuaternion(d.rq).add(d.root.position);
          closestOnSeg(b.p, _sa, _sb, _cp);
          dist = Math.min(dist, _cp.distanceTo(b.p));
          d.minDist = Math.min(d.minDist, Math.hypot(b.p.x - _cp.x, b.p.z - _cp.z));
          _sa.copy(_sb);
        }
      }
      if (d.state === 'dive') {
        if (dist < dif().hit + BALL_R && game.state === 'play') { d.hit = true; stolen(d); return; }
      }
      continue;
    }
    // standing body: bounce off
    _sa.set(d.feet.x, 0.2, d.feet.z); _sb.set(d.feet.x, d.root.position.y + .77, d.feet.z);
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

// Free movement uses upright defensive footwork, independent of the ball-mode dives.
function updateGuard(dt) {
  const d = defenders[0], p = player.root.position;
  defend(guard,d.feet,d.vel,p,RIM,attempt,dt,HW,HL);
  const stride = Math.min(1,d.vel.length()/4);
  d.phase += dt*(6+stride*9);
  if (!guard.airTime) d.yaw = angDamp(d.yaw,Math.atan2(p.x-d.feet.x,p.z-d.feet.z),16,dt);
  const crouch = (1-guard.arms)*.6;
  d.rp.set(d.feet.x,.9-.16*crouch,d.feet.z);
  posePlayer(d,dt,.18*crouch,crouch,0,stride);
  for (const {arm,elbow,sign} of d.sides) {
    arm.rotation.x = lerp(-.53,-2.64,guard.arms);
    arm.rotation.z = sign*lerp(1.26,.12,guard.arms);
    elbow.rotation.x = lerp(-.32,-.25,guard.arms);
    elbow.rotation.z = -sign*.22*(1-guard.arms);
  }
  d.root.position.set(d.feet.x,d.rp.y*.96+guard.jump,d.feet.z);
  uprightQ(d.yaw,0,d.root.quaternion);
}

// ---------- defenders AI ----------
function angDamp(a, b, l, dt) {
  let d = b - a;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return a + d * (1 - Math.exp(-l * dt));
}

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
        tx = d.home.x + clamp((b.x - d.home.x) * 0.055, -.65, .65);
        tz = d.home.z + clamp((b.z - d.home.z) * 0.045, -.55, .5);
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
      d.phase += spd * dt * 3.8;
      const breath = Math.sin(simClock * 3 + d.phase);
      d.rp.set(d.feet.x, .88 + breath * .014 - .065 * Math.abs(Math.cos(d.phase)) * d.runAmt, d.feet.z);
      uprightQ(d.yaw, 0, d.rq);
      posePlayer(d, dt, .15 + .14 * d.runAmt, .07 + .05 * breath, 0, d.runAmt);
      let busy = 0;
      for (const o of defenders) if (o.state === 'windup' || o.state === 'dive') busy++;
      if (d.state === 'guard' && active && d.cool <= 0 && busy < D.busy && simClock >= nextWindup && distB < D.range && distB > 1.2 && b.z > d.feet.z - 1.5) {
        d.state = 'windup'; d.t = 0; d.minDist = 99; d.hit = false; d.commit = 0; d.wStart.copy(d.feet);
        d.handsFirst = d.nextHands;
        d.leadSide = d.home.x > 0 ? 1 : -1;
        nextWindup = simClock + D.gap;
      }
      break;
    }
    case 'windup': {
      // the arrow keeps tracking the ball while he creeps toward it in a low crouch
      // dive once the telegraph has shown long enough and the ball is in reach (or he gets impatient)
      const reach = distB < D.reach || d.t > WINDUP + 0.7;
      if (!d.commit && d.t >= WINDUP && reach) d.commit = d.t;
      if (!d.commit && (distB > 2.2 || d.t < .1)) {
        const look = 0.28 * D.lead;
        const lx = clamp(b.x + ball.v.x * look, -HW, HW), lz = b.z + clamp(ball.v.z * look, -4, 4);
        const ax = lx - d.feet.x, az = lz - d.feet.z, al = Math.hypot(ax, az) || 1;
        d.dir.set(ax / al, 0, az / al);
        d.len = clamp(al + 1.5, 4.7, 6);
      }
      const creep = distB > 3.5 && !d.commit && Math.hypot(d.feet.x - d.wStart.x, d.feet.z - d.wStart.z) < 1.6 ? 2.0 : 0;
      d.vel.x = damp(d.vel.x, d.dir.x * creep, 10, dt);
      d.vel.z = damp(d.vel.z, d.dir.z * creep, 10, dt);
      d.feet.addScaledVector(d.vel, dt);
      d.yaw = angDamp(d.yaw, Math.atan2(d.dir.x, d.dir.z), 14, dt);
      const k = clamp(d.t / WINDUP, 0, 1);
      d.phase += Math.hypot(d.vel.x, d.vel.z) * dt * 3.5;
      d.rp.set(d.feet.x, .86 - .23 * k, d.feet.z);
      uprightQ(d.yaw, 0, d.rq);
      posePlayer(d, dt, .22 + .36 * k, k, 0, clamp(creep * .26, 0, 1));
      d.arrowOp = damp(d.arrowOp, .4, 14, dt);
      lit = d.t > WINDUP - 0.42;
      if (!active) { d.state = 'guard'; d.commit = 0; d.cool = rand(0.6, 1.2); break; }
      if (d.commit && d.t - d.commit >= 0.12) {
        d.nextHands = !d.handsFirst;
        d.state = 'dive'; d.t = 0; d.stepping = null; d.commit = 0; d.start = d.feet.clone(); d.yaw = Math.atan2(d.dir.x, d.dir.z);
        d.vel.set(d.dir.x * D.speed, 0, d.dir.z * D.speed);
        d.y = 0; d.vy = d.handsFirst ? 1.65 : 2.65; d.air = true;
        sfx.slide();
      }
      break;
    }
    case 'dive': {
      // Launch with a wide split, then settle onto the trailing hip.
      d.feet.addScaledVector(d.vel, dt);
      d.y += d.vy * dt; d.vy -= 20 * dt;
      if (d.y <= 0) { d.y = 0; d.vy = 0; d.air = false; }
      if (!d.air) d.vel.multiplyScalar(Math.exp(-4.6 * dt));
      d.feet.x = clamp(d.feet.x, -BOUND.x, BOUND.x);
      d.feet.z = clamp(d.feet.z, BOUND.z0, BOUND.z1);
      const sp = Math.hypot(d.vel.x, d.vel.z);
      const e = THREE.MathUtils.smoothstep(d.t, 0, .118);
      const land = THREE.MathUtils.smoothstep(d.t, .22, .43);
      d.rp.set(d.feet.x, lerp(.63, .21, e) + d.y, d.feet.z);
      uprightQ(d.yaw, 0, d.rq);
      if (d.handsFirst) {
        const extension = THREE.MathUtils.smoothstep(d.t, 0, .135);
        posePlayer(d, dt, lerp(.58, 1.53, extension), 0, extension, 0);
      } else posePlayer(d, dt, .58 - .88 * e - .99 * land, 0, e, 0);
      d.arrowOp = d.t < 0.13 ? 0.48 : damp(d.arrowOp, 0, 14, dt);
      lit = d.t < .27;
      if (!d.air && sp > 4 && Math.random() < .2) {
        spawnPart(V3(d.feet.x + d.dir.x * 0.7 + rand(-0.15, 0.15), 0.18 + d.y, d.feet.z + d.dir.z * 0.7 + rand(-0.15, 0.15)),
          { add: true, color: Math.random() < 0.5 ? 0xff6a2a : 0xff3a2a, size: .16, size1: .04, life: .14, opacity: 0.8 });
      }
      if (!d.air && sp < 1.2) {
        if (!d.hit && game.state === 'play' && ball.lostT <= 0 && ball.scoredT <= 0 && d.minDist < 1.3) { popup('ギリギリ回避！'); sfx.near(); }
        d.state = 'down'; d.t = 0; d.vel.set(0, 0, 0);
      }
      break;
    }
    case 'down': {
      d.arrowOp = damp(d.arrowOp, 0, 8, dt);
      const rise = THREE.MathUtils.smoothstep(d.t, .27, .55);
      posePlayer(d, dt, d.handsFirst ? 1.53 - .23 * rise : -1.29 + .45 * rise, 0, 1, 0);
      if (d.t > 0.55) { d.state = 'getup'; d.t = 0; d.startY = d.rp.y; d.feet.set(d.rp.x, 0, d.rp.z); }
      break;
    }
    case 'getup': {
      d.arrowOp = 0;
      const k = clamp(d.t / 0.55, 0, 1), e = k * k * (3 - 2 * k);
      const tuck = THREE.MathUtils.smoothstep(k, 0, .58);
      d.rp.set(d.feet.x, lerp(d.startY, .88, e), d.feet.z);
      posePlayer(d, dt, d.handsFirst ? 1.3 - 1.15 * e : -.84 + 1.6 * tuck - .61 * e, 1 - e, 1 - tuck, 0);
      if (k >= 1) { d.state = 'return'; d.t = 0; d.cool = rand(D.cool[0], D.cool[1]); }
      break;
    }
  }
  if (d.state === 'guard' || d.state === 'return') d.arrowOp = 0;
  d.root.position.copy(d.rp); d.root.position.y *= PLAYER_SCALE;
  d.root.quaternion.copy(d.rq);
  if (d.handsFirst && d.state === 'dive') checkHands(d, active);
  // Trace the swinging wrist for the first tenth of a second behind it.
  const tracing = !d.handsFirst && d.state === 'dive' && d.t < .36;
  if (tracing) {
    const points = d.trail.geometry.attributes.position;
    const hand = d.sides[d.leadSide > 0 ? 1 : 0].elbow.localToWorld(_t.set(0, -.34, 0));
    if (!d.trail.visible) {
      for (let i = 1; i < points.count; i++) points.setXYZ(i, hand.x, hand.y, hand.z);
    } else points.array.copyWithin(3, 0, -3);
    points.setXYZ(0, hand.x, hand.y, hand.z);
    points.needsUpdate = true;
  }
  d.trail.visible = tracing;
  d.setLit(lit);
  d.arrow.set(d.state === 'windup' ? d.feet.x : (d.start ? d.start.x : d.feet.x), d.state === 'windup' ? d.feet.z : (d.start ? d.start.z : d.feet.z), Math.atan2(d.dir.x, d.dir.z), (d.len + .25) * (d.state === 'windup' ? THREE.MathUtils.smoothstep(d.t, 0, .16) : 1), d.arrowOp);

}

// Sweep the moving palms relative to the ball so a fast tap cannot pass
// between samples. The feet and trailing torso never trigger this deflection.
const origin = V3();
function checkHands(d, active) {
  for (const arm of d.sides) {
    _sa.subVectors(arm.palm, ball.prev);
    arm.elbow.localToWorld(arm.palm.set(0, -.34, 0));
    if (!active || d.t < .065 || d.hit || ball.swatLock > 0) continue;
    _sb.subVectors(arm.palm, ball.p);
    closestOnSeg(origin, _sa, _sb, _cp);
    d.minDist = Math.min(d.minDist, Math.hypot(_cp.x, _cp.z));
    if (_cp.lengthSq() > (BALL_R + .085) ** 2) continue;
    d.hit = true;
    ball.swatLock = .32;
    ball.slam = ball.green = false;
    ball.v.set(d.dir.x * 6, 1.65, 8 + Math.abs(d.dir.z) * 3);
    swatAge = 0;
    swatRing.position.copy(ball.p);
    for (let i = 0; i < 12; i++) {
      spawnPart(arm.palm, { add: true, color: 0xffad59, size: .23, size1: .025,
        life: .21, v: V3(rand(-4, 4), rand(.8, 4), rand(-4, 4)), g: 15 });
    }
    sfx.bounce(14);
  }
}

// ---------- camera ----------
const camPos = V3(), camLook = V3(), _cw = V3(), _cl = V3();
function camTarget(outPos, outLook) {
  if(player.root.visible){
    const root=player.root;
    if (freeMode()) {
      const shooting = ['jump', 'flight'].includes(attempt.phase);
      frameCourt(outPos, outLook, root.position, RIM, camera, portrait, shooting ? 1 : 0);
      // Offset the view near mid-lane so the shooter does not hide the guard.
      if (guard) {
        const offset = (1-smooth(Math.abs(root.position.x),0,3.6))*(1.7-.7*portrait);
        outPos.x += offset;
        outPos.y += .42;
        outLook.y += .22;
        outLook.x += offset*.18;
      }
      return 14;
    }
    outPos.set(1.85-portrait*.67,1.57,4.18-portrait*.72).applyQuaternion(root.quaternion).add(root.position);
    outLook.set(0,1.54,-1.65).applyQuaternion(root.quaternion).add(root.position);
    return 12;
  }
  const b = ball.p;
  if (ball.scoredT > 0 || (ball.shot && ball.lostT <= 0)) {
    outPos.set(b.x * .55, 5.45, RIM.z + 7.9);
    outLook.set(0, 3.08, RIM.z);
    return 8;
  }
  if (ball.green && ball.lostT <= 0) {
    outPos.set(b.x * .92, 8.3, RIM.z + 9.3);
    outLook.set(b.x, 6.02, RIM.z + 2.9);
    return 6;
  }
  const back = lerp(5.6, 8.5, portrait), h = lerp(5.75, 7.2, portrait);
  const z = b.z + back;
  outPos.set(b.x * 0.87, h, b.z + back);
  outLook.set(b.x * 0.76, 0, Math.max(z - lerp(12.95, 15, portrait), RIM.z - 1.6));
  return 1.65; // lags behind while running, like the video
}
function updateFov(dt) {
  const roaming = player.root.visible && freeMode();
  const highArc = roaming && ['jump','flight'].includes(attempt.phase);
  const target = roaming ? Math.max(baseFov, highArc ? 70 + 16 * portrait : 61) : baseFov;
  if (camera.fov === target) return;
  camera.fov = dt && Math.abs(target-camera.fov) > .05 ? damp(camera.fov,target,7,dt) : target;
  camera.updateProjectionMatrix();
}
function snapCamera() {
  updateFov(0);
  camTarget(camPos, camLook);
  camPos.z = ball.p.z + lerp(5.6, 8.5, portrait);
  camTarget(camPos, camLook);
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}
function updateCamera(dt) {
  updateFov(dt);
  const rate = camTarget(_cw, _cl);
  camPos.x = damp(camPos.x, _cw.x, rate * 1.4, dt);
  camPos.y = damp(camPos.y, _cw.y, rate, dt);
  camPos.z = damp(camPos.z, _cw.z, rate, dt);
  camLook.x = damp(camLook.x, _cl.x, rate * 1.4, dt);
  camLook.y = damp(camLook.y, _cl.y, rate * 1.2, dt);
  camLook.z = damp(camLook.z, _cl.z, rate * 1.2, dt);
  // Follow a deflection toward the viewer before it leaves the lower edge.
  if (swatAge < 1 && !ball.green && !ball.shot) {
    const retreat = Math.max(0, ball.p.z + lerp(5.48, 8.35, portrait) - camPos.z);
    camPos.z += retreat;
    camLook.z += retreat;
  }
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}

// ---------- main loop ----------
const STEP = 1 / 120;
function step(dt) {
  const b = ball;
  if(game.state==='result' || game.paused) return;
  if(player.root.visible){
    shootingStep(dt);
    if (guard) updateGuard(dt);
    updateParts(dt);
    for(const n of nets) updateNet(n,dt);
    return;
  }
  // idle dribble on the title screen
  if (game.state === 'title' && b.p.y <= BALL_R + 0.001 && b.v.y === 0) b.v.y = 6;
  b.swatLock = Math.max(0, b.swatLock - dt);
  ballStep(dt);
  simClock += dt;
  const D = dif();
  // Resolve simultaneous opportunities in order of proximity.
  const order = defenders.slice().sort((a, b) =>
    a.feet.distanceToSquared(ball.p) - b.feet.distanceToSquared(ball.p));
  for (const d of order) updateDefender(d, dt, D);
  if (b.scoredT > 0) { b.scoredT -= dt; if (b.scoredT <= 0) newRound(true); }
  if (b.lostT > 0) { b.lostT -= dt; if (b.lostT <= 0) newRound(false); }
  updateParts(dt);
  for (const n of nets) updateNet(n, dt);
}

const guideEl = $('guide');
let last = performance.now(), acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed=Math.max(0,(now-last)/1000);
  const rdt = Math.min(.05,elapsed);
  if(game.state==='play' && !game.paused){
    if(!practice()) game.left=Math.max(0,game.left-elapsed);
    const label=practice() ? '練習　時間無制限' : '目標 '+game.target+'点　残り '+Math.ceil(game.left)+'秒';
    if($('clock').textContent!==label) $('clock').textContent=label;
    $('clock').classList.toggle('urgent',game.left<=10);
    if(!practice() && !game.left) finish(false);
  }
  last = Math.max(last,now);
  const running = !game.paused && game.state!=='result';
  // Brief hit stop for a palm deflection, longer slow motion near the hoop.
  if (running) swatAge += rdt;
  swatRing.visible = swatAge < .36;
  if (swatRing.visible) {
    swatRing.lookAt(camera.position);
    swatRing.scale.setScalar(.65 + swatAge * 2.2);
    swatRing.material.opacity = 1 - (swatAge / .36) ** 2;
  }
  let want = 1;
  if (swatAge < .16) want = .04;
  else if (canShoot() && game.state === 'play') want = lerp(.08, .36, clamp(Math.abs(ball.v.y) / 5.6, 0, 1));
  timeScale = want < timeScale ? want : damp(timeScale, want, 10, rdt);
  if (running) {
    acc += player.root.visible ? Math.min(.1,elapsed) : rdt * timeScale;
    let n = 0;
    while (acc >= STEP && n < 12) { step(STEP); acc -= STEP; n++; }
    if (n >= 12) acc = 0;
  }
  if (running && player.root.visible && freeMode() && attempt.phase === 'ready') refreshRange();
  if (guard) {
    const p = player.root.position, feet = defenders[0].feet;
    const close = p.distanceTo(feet) < 1.32 &&
      (feet.x-p.x)*(RIM.x-p.x) + (feet.z-p.z)*(RIM.z-p.z) > 0;
    const message = attempt.phase === 'ready' ? (close ? '密着　↖ ↗ か ↓' : 'フリー') :
      attempt.phase === 'hold' || attempt.phase === 'jump' ? (close ? '守備が接近' : 'フリー') : '';
    $('pressure').classList.toggle('hidden', !message);
    if ($('pressure').textContent !== message) {
      $('pressure').textContent = message;
      $('pressure').classList.toggle('close',close);
    }
  }
  // ball visuals
  const b = ball;
  ballShape.position.copy(b.p);
  const stretch = b.slam ? 1.55 : b.green || b.shot ? 1 : 1 + .53 * Math.min(1, Math.abs(b.v.y) / 9) ** 3;
  const sy = player.root.visible ? 1 : Math.min(stretch, b.p.y / BALL_R);
  ballShape.scale.set(1 / Math.sqrt(sy), sy, 1 / Math.sqrt(sy));
  const hs = Math.hypot(b.v.x, b.v.z);
  if (running && player.root.visible && freeMode() && attempt.phase === 'ready') {
    _t.set(1,0,0).applyQuaternion(player.root.quaternion);
    ballMesh.rotateOnWorldAxis(_t, -(1.5 + 4 * court.motion.speed) * rdt);
  } else if (running && player.root.visible && hs > .1) {
    ballMesh.rotateOnWorldAxis(_t.set(-b.v.z,0,b.v.x).normalize(), 10 * rdt);
  }
  else if (running && hs > 0.1) { ballMesh.rotateOnWorldAxis(_t.set(b.v.z, 0, -b.v.x).normalize(), (hs / BALL_R) * rdt * timeScale); }
  outline.visible = canShoot();
  $('hud').classList.toggle('aiming', outline.visible);
  outline.position.copy(b.p); outline.scale.copy(ballShape.scale);
  blob.position.set(b.p.x, 0.02, b.p.z);
  const sh = clamp(1 - b.p.y / 7, 0.25, 1);
  blob.scale.setScalar(player.root.visible ? .29 : .5 + .24 * (1 - sh));
  blob.material.opacity = .66 * Math.sqrt(sh);
  // rim burst
  if (burstT < 1) {
    burstT += rdt / 0.45;
    burst.scale.setScalar(0.6 + burstT * 2.2);
    burst.material.opacity = Math.max(0, 1 - burstT) * 0.9;
  } else burst.material.opacity = 0;
  burst.lookAt(camera.position);
  game.excite = Math.max(0, game.excite - rdt * 0.5);
  updateCrowd(rdt, game.excite);
  if (running) updateCamera(rdt);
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
  game, ball, defenders, camera, player, attempt, court, startGame, tap, dash, shoot, canShoot, inGreen,
  setLevel(l) { level = l; }, setDefenders,
  sim(sec, cb) { for (let i = 0; i < sec / STEP; i++) { if (cb && cb() === false) break; step(STEP); } },
};
