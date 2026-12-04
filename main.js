import * as THREE from 'three';

/* =========================================================
   俺ボールシミュレーター — you are the ball.
   ========================================================= */

const $ = (id) => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, l, dt) => lerp(a, b, 1 - Math.exp(-l * dt));
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------- world constants ----------
const GRAV = 22;
const BALL_R = 0.22;
const X0 = -12.5, X1 = 15.5, Z0 = -22.5, Z1 = 22.5; // inner faces of the building walls
const WT = 0.5, WH = 9, PH = 4.2;                   // wall thickness, height, breakable panel height
const RIM = { x: 0, y: 3.05, z: -12.3, r: 0.45, tube: 0.035 };
const IN = { x0: -9.2, x1: 8.7, z0: -16.6, z1: 16.6 }; // where defenders may roam
const GAME_TIME = 90;
const HIP = 0.95;
const ROLL_ACC = 30, ROLL_MAX = 9, AIR_ACC = 10;
const DASH_SPEED = 21, DASH_TIME = 0.26, DASH_CD = 0.85;
const BREAK_SPEED = 11;
const THREE_PT = 6.75;
const START_DEF = 7, MAX_DEF = 11;

// ---------- renderer / scene ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbcd6ee);
scene.fog = new THREE.Fog(0xbcd6ee, 70, 170);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);

scene.add(new THREE.HemisphereLight(0xeef3ff, 0x6b5a48, 1.5));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.5);
sun.position.set(-14, 40, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 120 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

let portrait = false;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  portrait = w / h < 0.8;
  camera.userData.baseFov = portrait ? 64 : 50;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- helpers: textures ----------
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
const radialTex = canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.45, 'rgba(255,255,255,.6)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
});

// ---------- colliders ----------
const colliders = [];
const fadeMeshes = [];
const MSM = (o) => new THREE.MeshStandardMaterial({ roughness: 0.85, ...o });

function addBox(x0, x1, y0, y1, z0, z1, mat, o = {}) {
  const g = o.gap || 0;
  const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 - g, y1 - y0, z1 - z0 - g), mat);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  m.castShadow = !!o.cast;
  m.receiveShadow = o.receive !== false;
  if (o.invisible) m.visible = false;
  scene.add(m);
  if (o.collide !== false) {
    colliders.push({ min: V3(x0, y0, z0), max: V3(x1, y1, z1), mesh: m, breakable: !!o.breakable, broken: false });
  }
  if (o.fade) { m.userData.linked = []; fadeMeshes.push(m); }
  return m;
}
function fadeMat(color) {
  return MSM({ color, transparent: true, opacity: 1 });
}

// ---------- floor ----------
function buildFloor() {
  const PX = 40;
  const W = Math.round((X1 - X0) * PX), H = Math.round((Z1 - Z0) * PX);
  const mx = (x) => (x - X0) * PX, mz = (z) => (z - Z0) * PX;
  const tex = canvasTex(W, H, (g) => {
    // wood planks
    const pw = 0.2 * PX;
    for (let x = 0; x < W; x += pw) {
      let z = -Math.random() * 4 * PX;
      while (z < H) {
        const len = rand(2.2, 5) * PX;
        g.fillStyle = `hsl(${rand(29, 35)}, ${rand(48, 60)}%, ${rand(60, 69)}%)`;
        g.fillRect(x, z, pw + 0.6, len);
        g.fillStyle = 'rgba(90,50,20,.28)';
        g.fillRect(x, z, pw, 1);
        z += len;
      }
      g.fillStyle = 'rgba(80,45,20,.2)';
      g.fillRect(x, 0, 1, H);
    }
    // out of bounds darker
    g.fillStyle = 'rgba(60,30,10,.16)';
    g.fillRect(0, 0, W, H);
    g.clearRect; // no-op
    g.save();
    g.beginPath(); g.rect(mx(-7.5), mz(-14), 15 * PX, 28 * PX); g.clip();
    g.fillStyle = 'rgba(255,240,220,.16)'; g.fillRect(mx(-7.5), mz(-14), 15 * PX, 28 * PX);
    g.restore();

    const lw = 0.06 * PX;
    for (const s of [-1, 1]) {
      const rz = s * 12.3, base = s * 14, ft = s * 8.2, a1 = Math.atan2(1.42, 6.6);
      // 3pt zone tint
      if (s < 0) {
      g.fillStyle = 'rgba(38,120,170,.82)';

      g.beginPath();
      if (s < 0) { g.moveTo(mx(-6.6), mz(base)); g.lineTo(mx(-6.6), mz(rz + 1.42)); g.arc(mx(0), mz(rz), 6.75 * PX, Math.PI - a1, a1, true); g.lineTo(mx(6.6), mz(base)); }
      else { g.moveTo(mx(-6.6), mz(base)); g.lineTo(mx(-6.6), mz(rz - 1.42)); g.arc(mx(0), mz(rz), 6.75 * PX, Math.PI + a1, -a1, false); g.lineTo(mx(6.6), mz(base)); }
      g.closePath(); g.fill();
      }
      // key paint
      g.fillStyle = 'rgba(18,70,120,.55)';
      g.fillRect(mx(-2.45), Math.min(mz(base), mz(ft)), 4.9 * PX, 5.8 * PX);
      g.strokeStyle = '#fff'; g.lineWidth = lw;
      g.strokeRect(mx(-2.45), Math.min(mz(base), mz(ft)), 4.9 * PX, 5.8 * PX);
      g.beginPath(); g.arc(mx(0), mz(ft), 1.8 * PX, 0, Math.PI * 2); g.stroke();
      // 3pt line
      g.beginPath();
      if (s < 0) { g.moveTo(mx(-6.6), mz(base)); g.lineTo(mx(-6.6), mz(rz + 1.42)); g.arc(mx(0), mz(rz), 6.75 * PX, Math.PI - a1, a1, true); g.lineTo(mx(6.6), mz(base)); }
      else { g.moveTo(mx(-6.6), mz(base)); g.lineTo(mx(-6.6), mz(rz - 1.42)); g.arc(mx(0), mz(rz), 6.75 * PX, Math.PI + a1, -a1, false); g.lineTo(mx(6.6), mz(base)); }
      g.stroke();
      // restricted arc
      g.beginPath(); g.arc(mx(0), mz(rz), 1.25 * PX, s < 0 ? 0 : Math.PI, s < 0 ? Math.PI : Math.PI * 2); g.stroke();
    }
    g.strokeStyle = '#fff'; g.lineWidth = lw;
    g.strokeRect(mx(-7.5), mz(-14), 15 * PX, 28 * PX);
    g.beginPath(); g.moveTo(mx(-7.5), mz(0)); g.lineTo(mx(7.5), mz(0)); g.stroke();
    g.fillStyle = '#1f4fa3';
    g.beginPath(); g.arc(mx(0), mz(0), 1.8 * PX, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#ff8a2a';
    g.font = `900 ${2.2 * PX}px "Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('俺', mx(0), mz(0) + 0.1 * PX);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, Z1 - Z0), MSM({ map: tex, roughness: 0.55 }));
  m.rotation.x = -Math.PI / 2;
  m.position.set((X0 + X1) / 2, 0.015, (Z0 + Z1) / 2);
  m.receiveShadow = true;
  scene.add(m);
}

// ---------- building ----------
const wallColor = 0x4b5463;
function buildWalls() {
  const winMat = () => MSM({ color: 0xa9cbe6, roughness: 0.15, metalness: 0.2, emissive: 0x1c2c3c, transparent: true });
  const addWindows = (wall, list) => { for (const w of list) { wall.userData.linked.push(w); } };
  // long walls (along z)
  for (const s of [-1, 1]) {
    const xa = s < 0 ? X0 - WT : X1, xb = s < 0 ? X0 : X1 + WT;
    const n = 15, len = (Z1 - Z0) / n;
    for (let i = 0; i < n; i++) {
      const za = Z0 + i * len;
      const mat = fadeMat(new THREE.Color(wallColor).offsetHSL(0, 0, rand(-0.025, 0.025)));
      addBox(xa, xb, 0, PH, za, za + len, mat, { breakable: true, fade: true, gap: 0.04 });
    }
    const up = addBox(xa, xb, PH, WH, Z0, Z1, fadeMat(0x434b59), { fade: true });
    const wins = [];
    for (let z = Z0 + 1.5; z < Z1 - 3; z += 5) {
      for (const face of [-1, 1]) {
        const x = (face < 0 ? xa : xb) + face * 0.03;
        const w = addBox(x - 0.02, x + 0.02, 5.2, 7.7, z, z + 3.6, winMat(), { collide: false, receive: false });
        wins.push(w);
      }
    }
    addWindows(up, wins);
  }
  // end walls (along x)
  for (const s of [-1, 1]) {
    const za = s < 0 ? Z0 - WT : Z1, zb = s < 0 ? Z0 : Z1 + WT;
    const xa0 = X0 - WT, xb0 = X1 + WT, n = 10, len = (xb0 - xa0) / n;
    for (let i = 0; i < n; i++) {
      const xa = xa0 + i * len;
      const mat = fadeMat(new THREE.Color(wallColor).offsetHSL(0, 0, rand(-0.025, 0.025)));
      addBox(xa, xa + len, 0, PH, za, zb, mat, { breakable: true, fade: true, gap: 0.04 });
    }
    const up = addBox(xa0, xb0, PH, WH, za, zb, fadeMat(0x434b59), { fade: true });
    const wins = [];
    for (let x = xa0 + 1.6; x < xb0 - 3; x += 5) {
      for (const face of [-1, 1]) {
        const z = (face < 0 ? za : zb) + face * 0.03;
        wins.push(addBox(x, x + 3.6, 5.2, 7.7, z - 0.02, z + 0.02, winMat(), { collide: false, receive: false }));
      }
    }
    addWindows(up, wins);
  }
  // roof trim
  const trim = MSM({ color: 0x2e343e });
  addBox(X0 - WT - 0.2, X1 + WT + 0.2, WH, WH + 0.35, Z0 - WT - 0.2, Z0 - WT + 0.3, trim, { collide: false });
}

// ---------- stands + crowd ----------
const crowd = [];
function buildStands() {
  const standMats = [MSM({ color: 0x5c6573 }), MSM({ color: 0x525a68 })];
  const rows = 6, step = 0.9, rise = 0.55;
  const h = (i) => 0.55 + i * rise;
  // side stands (right)
  for (let i = 0; i < rows; i++) {
    addBox(9.6 + i * step, X1, 0, h(i), -17.2, 17.2, standMats[i % 2]);
    for (let z = -16.8; z < 16.8; z += 0.62) if (Math.random() > 0.12) crowd.push([9.6 + i * step + 0.45, h(i), z + rand(-0.06, 0.06)]);
  }
  // end stands
  for (const s of [-1, 1]) {
    for (let i = 0; i < rows; i++) {
      const zi = s * (17.6 + i * step);
      const za = s < 0 ? Z0 : zi, zb = s < 0 ? zi : Z1;
      addBox(X0, 9.6 + i * step, 0, h(i), za, zb, standMats[i % 2]);
      for (let x = X0 + 0.5; x < 9.2 + i * step; x += 0.62) if (Math.random() > 0.12) crowd.push([x + rand(-0.06, 0.06), h(i), zi + s * 0.45]);
    }
  }
  // ad boards
  const ad = canvasTex(1024, 64, (g, w, hh) => {
    const msgs = ['ORE BALL', 'ダッシュで抜け！', 'BOUNCE!', 'ゴールへ飛び込め', 'NO HANDS'];
    const cols = ['#ff7a1a', '#1f4fa3', '#17a39b', '#e8e8e8', '#ffcf3d'];
    for (let i = 0; i < 5; i++) {
      g.fillStyle = cols[i]; g.fillRect(i * w / 5, 0, w / 5, hh);
      g.fillStyle = i === 3 ? '#1f4fa3' : '#fff';
      g.font = '900 30px "Hiragino Sans","Noto Sans JP",sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(msgs[i], i * w / 5 + w / 10, hh / 2 + 2);
    }
  }, [6, 1]);
  const adMat = MSM({ map: ad, roughness: 0.5, emissive: 0x222222 });
  addBox(9.15, 9.4, 0, 1.0, -17.2, 17.2, adMat);
  for (const s of [-1, 1]) {
    const z = s * 17.3;
    addBox(X0, 9.4, 0, 1.0, z - 0.12, z + 0.12, adMat);
  }
  // bench side (left)
  const benchMat = MSM({ color: 0x2a3140 }), tableMat = MSM({ color: 0x1b2230 });
  addBox(-10.8, -10.1, 0, 0.45, -6.5, -1.6, benchMat, { cast: true });
  addBox(-10.8, -10.1, 0, 0.45, 1.6, 6.5, benchMat, { cast: true });
  addBox(-9.9, -9.3, 0, 0.85, -1.2, 1.2, tableMat, { cast: true });
  for (const zz of [-5.8, -4.9, -4.0, -3.1, -2.2, 2.2, 3.1, 4.0, 4.9, 5.8]) crowd.push([-10.45, 0.45, zz, 0x17a39b]);
}

const crowdBodyGeo = new THREE.BoxGeometry(0.38, 0.55, 0.3).translate(0, 0.275, 0);
const crowdHeadGeo = new THREE.SphereGeometry(0.13, 8, 6);
let crowdBodies, crowdHeads;
const crowdAnim = [];
function buildCrowd() {
  const n = crowd.length;
  crowdBodies = new THREE.InstancedMesh(crowdBodyGeo, MSM({ color: 0xffffff }), n);
  crowdHeads = new THREE.InstancedMesh(crowdHeadGeo, MSM({ color: 0xffffff }), n);
  const shirts = [0xff7a1a, 0xffffff, 0x17a39b, 0x2a3c66, 0xe6d45c, 0xc94a4a, 0x8e8e98, 0x3e9b55, 0x222831, 0xff7a1a];
  const skins = [0x8d5a3b, 0xc68d64, 0xe7b98f, 0x5a3a26, 0xf1c9a5];
  const c = new THREE.Color();
  crowd.forEach((p, i) => {
    c.setHex(p[3] ?? shirts[(Math.random() * shirts.length) | 0]).offsetHSL(0, 0, rand(-0.05, 0.05));
    crowdBodies.setColorAt(i, c);
    crowdHeads.setColorAt(i, c.setHex(skins[(Math.random() * skins.length) | 0]));
    crowdAnim.push({ x: p[0], y: p[1], z: p[2], ph: Math.random() * 6.28, f: rand(5, 9), s: rand(0.9, 1.1) });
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
    const hop = Math.max(0, Math.sin(crowdTime * a.f + a.ph)) * (0.04 + excite * 0.45);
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
function buildHoop(rim, sign, target) {
  const poleMat = MSM({ color: 0x1d2633, roughness: 0.6 });
  const pz = rim.z + sign * 2.45;
  addBox(-0.16, 0.16, 0, 3.45, pz - 0.16, pz + 0.16, poleMat, { cast: true });
  addBox(-0.45, 0.45, 0, 1.6, pz - 0.35, pz + 0.35, MSM({ color: 0x1f4fa3 }), { cast: true }); // padding
  const bz = rim.z + sign * 0.6;
  addBox(-0.08, 0.08, 3.28, 3.42, Math.min(pz, bz), Math.max(pz, bz), poleMat, { cast: true });
  const boardTex = canvasTex(256, 150, (g, w, h) => {
    g.fillStyle = 'rgba(255,255,255,.82)'; g.fillRect(0, 0, w, h);
    g.strokeStyle = target ? '#ff6a10' : '#e04a2a'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8);
    g.lineWidth = 6; g.strokeRect(w / 2 - 36, h - 70, 72, 52);
  });
  const board = addBox(-0.9, 0.9, 2.75, 3.8, Math.min(bz, bz + sign * 0.07), Math.max(bz, bz + sign * 0.07),
    MSM({ map: boardTex, transparent: true, opacity: 0.92, roughness: 0.2 }), { cast: true });
  board.userData.isBoard = true;
  const rimMat = MSM({ color: 0xff5a14, roughness: 0.4, metalness: 0.3, emissive: 0x000000 });
  const torus = new THREE.Mesh(new THREE.TorusGeometry(rim.r, rim.tube, 8, 36), rimMat);
  torus.rotation.x = Math.PI / 2;
  torus.position.set(rim.x, rim.y, rim.z);
  torus.castShadow = true;
  scene.add(torus);
  addBox(-0.06, 0.06, rim.y - 0.04, rim.y + 0.01, Math.min(bz, rim.z + sign * rim.r), Math.max(bz, rim.z + sign * rim.r), rimMat, { collide: false });
  // net
  const N = 14, RINGS = 4;
  const segs = [];
  for (let j = 0; j < RINGS - 1; j++) for (let k = 0; k < N; k++) { segs.push([j, k, j + 1, k], [j, k, j + 1, (k + N - 1) % N]); }
  for (let k = 0; k < N; k++) segs.push([RINGS - 1, k, RINGS - 1, (k + 1) % N]);
  const pos = new Float32Array(segs.length * 6);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const net = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf4f4f4, transparent: true, opacity: 0.9 }));
  scene.add(net);
  const n = { rim, net, segs, N, RINGS, swish: 0, mat: rimMat };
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
  n.segs.forEach((sg, i) => {
    const a = pt(sg[0], sg[1]), b = pt(sg[2], sg[3]);
    arr.set(a, i * 6); arr.set(b, i * 6 + 3);
  });
  n.net.geometry.attributes.position.needsUpdate = true;
}

// ---------- the town outside ----------
function buildTown() {
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), MSM({ color: 0x93b77d }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const flat = (x0, x1, z0, z1, y, color) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), MSM({ color }));
    m.rotation.x = -Math.PI / 2; m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); m.receiveShadow = true; scene.add(m); return m;
  };
  flat(X0 - 5, X1 + 5, Z0 - 5, Z1 + 5, 0.008, 0xb7b6b0); // apron
  flat(-28, -21, -120, 120, 0.01, 0x4b5059);             // road
  flat(-21, -17.5, -120, 120, 0.012, 0xcac8c0);          // sidewalk
  flat(-31.5, -28, -120, 120, 0.012, 0xcac8c0);
  const white = MSM({ color: 0xf2f2f2 });
  for (let z = -110; z < 110; z += 6) addBox(-24.62, -24.38, 0.011, 0.02, z, z + 3, white, { collide: false });
  for (const cz of [-30, 0, 30]) for (let x = -27.4; x < -21.5; x += 1.1) addBox(x, x + 0.55, 0.011, 0.02, cz - 1.6, cz + 1.6, white, { collide: false });
  // parking (right)
  flat(X1 + 5, 44, -30, 30, 0.01, 0x575c64);
  for (let z = -28; z < 28; z += 3) addBox(X1 + 8, X1 + 13, 0.011, 0.02, z - 0.06, z + 0.06, white, { collide: false });
  const carCols = [0xd94b3d, 0xf0f0f0, 0x2b5fa8, 0x1e1e22, 0xe3b23c, 0x9aa1ab];
  for (let i = 0; i < 7; i++) {
    const z = -25.5 + i * 7.5 + (i % 2) * 1.5;
    const x = X1 + 10.5;
    const col = MSM({ color: carCols[i % carCols.length], roughness: 0.35, metalness: 0.3 });
    addBox(x - 2, x + 2, 0.2, 0.95, z - 0.9, z + 0.9, col, { cast: true });
    addBox(x - 1.1, x + 1.0, 0.95, 1.5, z - 0.8, z + 0.8, MSM({ color: 0x26303c, roughness: 0.2 }), { cast: true });
  }
  // trees
  const trunk = MSM({ color: 0x6b4a32 }), leaf = MSM({ color: 0x5b9a48, flatShading: true });
  const leafGeo = new THREE.IcosahedronGeometry(1.25, 0);
  const tree = (x, z) => {
    addBox(x - 0.15, x + 0.15, 0, 2.2, z - 0.15, z + 0.15, trunk, { cast: true });
    const l = new THREE.Mesh(leafGeo, leaf); l.position.set(x, 2.9, z); l.castShadow = true; l.scale.setScalar(rand(0.85, 1.15)); scene.add(l);
  };
  for (let z = -90; z <= 90; z += 9) { tree(-19, z + 2); tree(-30, z - 2); }
  for (let x = -6; x <= 12; x += 9) { tree(x, Z1 + 4.5); tree(x, Z0 - 4.5); }
  // houses
  const houseCols = [0xe8dcc0, 0xd9c7a1, 0xc7d3dc, 0xe6c7b8, 0xf0ead8];
  const roofMat = MSM({ color: 0x7c4c3b, flatShading: true });
  const winMat = MSM({ color: 0x86a9c6, roughness: 0.2, emissive: 0x18242f });
  for (let i = 0; i < 9; i++) {
    const z = -60 + i * 14, w = rand(6, 8), d = rand(8, 11), h = rand(4.5, 7);
    const x0 = -34 - w, x1 = -34;
    addBox(x0, x1, 0, h, z - d / 2, z + d / 2, MSM({ color: houseCols[i % houseCols.length] }), { cast: true });
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.72, 2.2, 4), roofMat);
    roof.rotation.y = Math.PI / 4; roof.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
    roof.position.set((x0 + x1) / 2, h + 1.1, z); roof.castShadow = true; scene.add(roof);
    for (let k = -1; k <= 1; k++) for (const wy of [1.4, h - 1.6]) addBox(x1, x1 + 0.05, wy, wy + 1.0, z + k * 2.6 - 0.6, z + k * 2.6 + 0.6, winMat, { collide: false });
  }
  // lamp posts
  const lamp = MSM({ color: 0x30353d });
  for (let z = -45; z <= 45; z += 15) addBox(-20.6, -20.4, 0, 4.2, z - 0.1, z + 0.1, lamp, { cast: true });
  // invisible bounds
  const inv = MSM({});
  addBox(-50, -48, 0, 30, -60, 60, inv, { invisible: true });
  addBox(48, 50, 0, 30, -60, 60, inv, { invisible: true });
  addBox(-50, 50, 0, 30, -60, -58, inv, { invisible: true });
  addBox(-50, 50, 0, 30, 58, 60, inv, { invisible: true });
}

buildFloor();
buildWalls();
buildStands();
buildCrowd();
const targetNet = buildHoop(RIM, -1, true);
buildTown();

// ---------- ball ----------
const ballTex = canvasTex(512, 256, (g, w, h) => {
  g.fillStyle = '#e8691c'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,40,0' : '255,170,100'},.25)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  g.strokeStyle = '#26130a'; g.lineWidth = 7;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  for (const x of [w / 4, w * 3 / 4]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (const cx of [0, w / 2, w]) {
    g.beginPath();
    for (let y = 0; y <= h; y += 4) { const lat = (y / h - 0.5) * Math.PI; const x = cx + Math.cos(lat) * 70 * (cx === w / 2 ? 1 : 1); y === 0 ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.stroke();
    g.beginPath();
    for (let y = 0; y <= h; y += 4) { const lat = (y / h - 0.5) * Math.PI; const x = cx - Math.cos(lat) * 70; y === 0 ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.stroke();
  }
});
const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 36, 24), MSM({ map: ballTex, roughness: 0.75 }));
ballMesh.castShadow = true;
scene.add(ballMesh);
const ballMarker = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.4, 32), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.6, depthWrite: false }));
ballMarker.rotation.x = -Math.PI / 2;
scene.add(ballMarker);
const aimRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 40), new THREE.MeshBasicMaterial({ color: 0x5dff7a, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide }));
aimRing.renderOrder = 10;
aimRing.visible = false;
scene.add(aimRing);

const ball = {
  p: V3(0, BALL_R, 6), v: V3(), prev: V3(), groundT: 0, jumps: 0,
  dashT: 0, dashCD: 0, assist: false, assistT: 0, invuln: 0, held: null, holdT: 0,
  leave: V3(0, 0, 6), scoredT: 0, outside: false,
};

// ---------- defenders ----------
const jerseyCol = 0x17a39b, shortsCol = 0x0f7570;
const skins = [0x8d5a3b, 0xc68d64, 0xe7b98f, 0x5a3a26, 0xb57a52];
const G = {
  torso: new THREE.BoxGeometry(0.5, 0.62, 0.28),
  shorts: new THREE.BoxGeometry(0.52, 0.3, 0.3),
  head: new THREE.SphereGeometry(0.135, 14, 10),
  arm: new THREE.BoxGeometry(0.12, 0.64, 0.12).translate(0, -0.3, 0),
  leg: new THREE.BoxGeometry(0.17, 0.86, 0.17).translate(0, -0.43, 0),
  shoe: new THREE.BoxGeometry(0.17, 0.1, 0.3),
  hair: new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2.1),
};
const M = {
  jersey: MSM({ color: jerseyCol, roughness: 0.7 }),
  shorts: MSM({ color: shortsCol, roughness: 0.7 }),
  shoe: MSM({ color: 0xf5f5f5, roughness: 0.6 }),
  hair: MSM({ color: 0x1b1410 }),
};
function numberTex(n) {
  return canvasTex(128, 160, (g, w, h) => {
    g.fillStyle = '#17a39b'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, 10);
    g.font = '900 92px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = '#0b4f4b'; g.strokeText(String(n), w / 2, h / 2 + 8);
    g.fillStyle = '#fff'; g.fillText(String(n), w / 2, h / 2 + 8);
  });
}
const teleMat = () => new THREE.MeshBasicMaterial({ color: 0xff8a1a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });

const defenders = [];
const _yq = new THREE.Quaternion(), _e = new THREE.Euler();
function uprightQ(yaw, pitch = 0, out = new THREE.Quaternion()) { return out.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ')); }

class Defender {
  constructor(i) {
    this.i = i;
    this.feet = V3(); this.vel = V3(); this.yaw = Math.PI;
    this.rp = V3(); this.rq = new THREE.Quaternion();
    this.state = 'guard'; this.t = 0; this.cool = rand(1.2, 2.6); this.blockCD = 0;
    this.diveDir = V3(); this.y = 0; this.vy = 0; this.minDist = 99;
    this.flyV = V3(); this.angVel = V3(); this.settleT = 0; this.downTime = 1;
    this.f = rand(0.25, 0.75); this.lat = rand(-4, 4); this.tx = 0; this.tz = 0;
    this.phase = Math.random() * 6; this.runAmt = 0; this.knockCD = 0;
    this.startQ = new THREE.Quaternion(); this.startY = 0;
    this.reach = 1.0;
    const skin = MSM({ color: skins[i % skins.length], roughness: 0.75 });
    const num = numberTex([3, 7, 11, 14, 21, 23, 30, 33, 42][i % 9]);
    const numMat = MSM({ map: num, roughness: 0.7 });
    const root = new THREE.Group();
    const add = (geo, mat, parent, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
    add(G.torso, [M.jersey, M.jersey, M.jersey, M.jersey, numMat, numMat], root, 0, 0.45, 0);
    add(G.shorts, M.shorts, root, 0, 0.04, 0);
    add(G.head, skin, root, 0, 0.98, 0);
    add(G.hair, M.hair, root, 0, 1.0, -0.01);
    const limb = (x, y, geo, mat) => { const p = new THREE.Group(); p.position.set(x, y, 0); root.add(p); add(geo, mat, p, 0, 0, 0); return p; };
    this.armL = limb(-0.32, 0.7, G.arm, skin);
    this.armR = limb(0.32, 0.7, G.arm, skin);
    this.legL = limb(-0.13, -0.06, G.leg, skin);
    this.legR = limb(0.13, -0.06, G.leg, skin);
    add(G.shoe, M.shoe, this.legL, 0, -0.88, 0.05);
    add(G.shoe, M.shoe, this.legR, 0, -0.88, 0.05);
    // shorts over thighs
    add(new THREE.BoxGeometry(0.19, 0.32, 0.19).translate(0, -0.12, 0), M.shorts, this.legL, 0, 0, 0);
    add(new THREE.BoxGeometry(0.19, 0.32, 0.19).translate(0, -0.12, 0), M.shorts, this.legR, 0, 0, 0);
    this.root = root;
    scene.add(root);
    // telegraph
    this.tele = new THREE.Group();
    const arc = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.3, 24, 1, -Math.PI / 2 - 0.8, 1.6), teleMat());
    arc.rotation.x = -Math.PI / 2;
    const fan = new THREE.Mesh(new THREE.CircleGeometry(4.6, 20, -Math.PI / 2 - 0.32, 0.64), teleMat());
    fan.rotation.x = -Math.PI / 2; fan.position.y = -0.005;
    this.tele.add(arc, fan);
    this.teleArc = arc; this.teleFan = fan;
    this.tele.position.y = 0.04;
    scene.add(this.tele);
    this.pose = { aLx: 0, aLz: 0, aRx: 0, aRz: 0, lLx: 0, lRx: 0 };
  }
  place(x, z) {
    this.feet.set(x, 0, z); this.vel.set(0, 0, 0); this.state = 'guard'; this.t = 0; this.y = 0;
    this.rp.set(x, HIP - 0.1, z); uprightQ(this.yaw, 0, this.rq);
  }
  axis(out) { return out.set(0, 1, 0).applyQuaternion(this.rq); }
}
function addDefender() {
  const d = new Defender(defenders.length);
  defenders.push(d);
  return d;
}

// ---------- particles / debris ----------
const parts = [];
const partPool = [];
function spawnPart(pos, o) {
  let s = partPool.pop();
  if (!s) { s = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex, transparent: true, depthWrite: false })); }
  const m = s.material;
  const blend = o.add ? THREE.AdditiveBlending : THREE.NormalBlending;
  if (m.blending !== blend) { m.blending = blend; m.needsUpdate = true; }
  m.color.setHex(o.color ?? 0xffffff); m.opacity = o.opacity ?? 1;
  s.position.copy(pos);
  s.scale.setScalar(o.size ?? 0.5);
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
    p.v.multiplyScalar(Math.exp(-1.5 * dt));
    p.s.position.addScaledVector(p.v, dt);
    p.s.scale.setScalar(lerp(p.s0, p.s1, k));
    p.s.material.opacity = p.o0 * (1 - k) * (1 - k * 0.3);
  }
}
function dustBurst(pos, n, spread, color = 0xb9b4aa) {
  for (let i = 0; i < n; i++) {
    spawnPart(pos.clone().add(V3(rand(-spread, spread), rand(-spread, spread) * 0.6, rand(-spread, spread))), {
      color, size: rand(0.6, 1.2), size1: rand(2.2, 3.6), life: rand(0.9, 1.6), opacity: 0.55,
      v: V3(rand(-3, 3), rand(0.5, 3), rand(-3, 3)),
    });
  }
}
function sparks(pos, n, color = 0xffc040) {
  for (let i = 0; i < n; i++) spawnPart(pos, { add: true, color, size: 0.35, size1: 0.05, life: rand(0.25, 0.5), v: V3(rand(-7, 7), rand(1, 8), rand(-7, 7)), g: 18 });
}

const debris = [];
const debrisMat = MSM({ color: wallColor, flatShading: true });
function breakPanel(c, dir) {
  c.broken = true;
  c.mesh.visible = false;
  const sx = c.max.x - c.min.x, sy = c.max.y - c.min.y, sz = c.max.z - c.min.z;
  const alongX = sx > sz;
  const nx = alongX ? 3 : 1, nz = alongX ? 1 : 3, ny = 3;
  const d = V3(dir.x, 0, dir.z).normalize();
  for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) for (let iz = 0; iz < nz; iz++) {
    const w = sx / nx, h = sy / ny, dd = sz / nz;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w * rand(0.7, 0.95), h * rand(0.7, 0.95), dd * rand(0.7, 0.95)), debrisMat);
    m.position.set(c.min.x + (ix + 0.5) * w, c.min.y + (iy + 0.5) * h, c.min.z + (iz + 0.5) * dd);
    m.castShadow = true;
    scene.add(m);
    debris.push({ m, v: d.clone().multiplyScalar(rand(5, 12)).add(V3(rand(-2.5, 2.5), rand(1, 6), rand(-2.5, 2.5))), av: V3(rand(-6, 6), rand(-6, 6), rand(-6, 6)), hy: Math.min(w, h, dd) * 0.4, t: 0 });
  }
  while (debris.length > 160) { const o = debris.shift(); scene.remove(o.m); o.m.geometry.dispose(); }
  const center = c.min.clone().add(c.max).multiplyScalar(0.5);
  dustBurst(center, 18, 1.2);
  dustBurst(center.clone().addScaledVector(V3(dir.x, 0, dir.z).normalize(), 1.5), 10, 1.0);
  if (game.state === 'play' && cut.t <= 0 && !shot.mode && !ball.shot && performance.now() - cut.last > 8000) {
    cut.last = performance.now();
    const n = c.max.x <= X0 + 0.01 ? V3(-1, 0, 0) : c.min.x >= X1 - 0.01 ? V3(1, 0, 0) : c.max.z <= Z0 + 0.01 ? V3(0, 0, -1) : V3(0, 0, 1);
    const tan = V3(-n.z, 0, n.x);
    cut.t = 2.0;
    cut.pos.copy(center).addScaledVector(n, 15).addScaledVector(tan, 7).add(V3(0, 4, 0));
    cut.look.copy(center).addScaledVector(n, 3.5).add(V3(0, -1.2, 0));
    ball.invuln = Math.max(ball.invuln, 2.6);
    slowmo(1.2);
  }
  sfx.crash();
  shake(0.55);
  stats.walls++;
  if (game.state === 'play') award(1, '壁をぶち破った！', 'good');
}
function updateDebris(dt) {
  for (let i = debris.length - 1; i >= 0; i--) {
    const o = debris[i];
    o.t += dt;
    if (o.t > 14) {
      o.m.position.y -= dt * 0.5;
      if (o.t > 16) { scene.remove(o.m); o.m.geometry.dispose(); debris.splice(i, 1); }
      continue;
    }
    if (o.v.lengthSq() < 0.01 && o.m.position.y <= o.hy + 0.001) continue;
    o.v.y -= GRAV * dt;
    o.m.position.addScaledVector(o.v, dt);
    o.m.rotation.x += o.av.x * dt; o.m.rotation.y += o.av.y * dt; o.m.rotation.z += o.av.z * dt;
    if (o.m.position.y < o.hy) {
      o.m.position.y = o.hy;
      if (o.v.y < 0) o.v.y *= -0.25;
      o.v.x *= 0.6; o.v.z *= 0.6; o.av.multiplyScalar(0.5);
      if (Math.abs(o.v.y) < 0.6) o.v.y = 0;
    }
  }
}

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
    dash() { nz('bandpass', 600, 2600, 1.4, 0.28, 0.35); },
    jump() { osc('sine', 260, 520, 0.12, 0.12); },
    crash() { nz('lowpass', 1600, 180, 0.8, 0.7, 0.8); osc('sine', 90, 35, 0.4, 0.5); },
    hit() { osc('sine', 120, 50, 0.18, 0.5); nz('bandpass', 1200, 400, 1, 0.15, 0.35); },
    swish() { nz('highpass', 3500, 2000, 0.7, 0.4, 0.25, 0.04); },
    near() { osc('sine', 400, 1400, 0.22, 0.12); nz('bandpass', 2400, 900, 2, 0.25, 0.15); },
    whistle() { osc('square', 2900, 2800, 0.45, 0.05); osc('square', 3010, 2950, 0.45, 0.04); },
    buzzer() { osc('sawtooth', 210, 200, 0.9, 0.2); osc('square', 105, 100, 0.9, 0.08); },
    cheer(vol = 0.35, dur = 1.8) { nz('bandpass', 1100, 900, 0.6, dur, vol, 0.25); nz('bandpass', 2400, 1800, 1.2, dur * 0.8, vol * 0.4, 0.2); },
    aww() { nz('bandpass', 700, 300, 0.8, 1.0, 0.22, 0.15); },
  };
})();

// ---------- HUD ----------
const popups = $('popups');
let lastPop = {};
function popup(text, cls = '', extra = '') {
  const now = performance.now();
  if (lastPop[text] && now - lastPop[text] < 500) return;
  lastPop[text] = now;
  const el = document.createElement('div');
  el.className = 'pop ' + cls;
  el.innerHTML = text + (extra ? `<small>${extra}</small>` : '');
  popups.appendChild(el);
  while (popups.children.length > 3) popups.firstChild.remove();
  setTimeout(() => el.remove(), 1300);
}
function updateHUD() {
  $('sMe').textContent = game.me;
  $('sOp').textContent = game.op;
  const t = Math.max(0, Math.ceil(game.time));
  $('clock').textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  $('clock').classList.toggle('low', t <= 10);
}

// ---------- game state ----------
const game = { state: 'title', me: 0, op: 0, time: GAME_TIME, excite: 0 };
const stats = { near: 0, knock: 0, walls: 0, steals: 0, shots: 0, attempts: 0, perfect: 0, blocked: 0 };
const shot = { mode: false, t: 0, armed: true };
let tapped = false;
let timeScale = 1, slowT = 0, shakeAmt = 0;
const best = () => +(localStorage.getItem('oreball-best') || 0);
function shake(a) { shakeAmt = Math.max(shakeAmt, a); }
function slowmo(t) { slowT = Math.max(slowT, t); }
function award(pts, text, cls, extra) {
  if (game.state !== 'play') return;
  game.me += pts;
  popup(text, cls, extra ?? `+${pts}`);
}

function resetBall(drop = true, regroup = false) {
  ball.p.set(0, drop ? 1.6 : BALL_R, 9);
  ball.v.set(0, 0, 0);
  ball.held = null; ball.dashT = 0; ball.assist = false; ball.scoredT = 0;
  ball.invuln = 1.6; ball.jumps = 0; ball.shot = null;
  exitShotMode();
  shot.armed = true;
  if (regroup) formation();
  for (const d of defenders) d.cool = Math.max(d.cool, 1.0);
}
function enterShotMode() {
  shot.mode = true; shot.t = 0; shot.armed = false;
  ball.v.y = Math.max(ball.v.y, 7.5);
  aimRing.visible = true;
  $('shotHint').classList.remove('hidden');
  $('tapHint').classList.add('hidden');
  sfx.near();
  // the defence rushes in
  const near = defenders.filter((d) => d.state === 'guard').sort((a, c) => a.feet.distanceToSquared(ball.p) - c.feet.distanceToSquared(ball.p));
  near.slice(0, 2).forEach((d) => (d.cool = Math.min(d.cool, rand(0, 0.3))));
}
function exitShotMode() {
  shot.mode = false;
  aimRing.visible = false;
  $('shotHint').classList.add('hidden');
}
function formation() {
  // spread over the court between the ball and the hoop
  const spots = [[0, 4.5], [-4, 1.5], [4, 1], [-1.5, -1.5], [2.5, -3], [-5, -4.5], [5.5, -6], [0, -6.5], [-3, -9], [3, -10], [0, -12]];
  defenders.forEach((d, k) => {
    const sp = spots[k % spots.length];
    d.place(sp[0] + rand(-0.6, 0.6), sp[1] + rand(-0.6, 0.6));
    d.yaw = 0; d.cool = rand(0.6, 2.2);
    d.f = clamp((sp[1] - 6) / -19, 0.05, 0.95); d.lat = sp[0];
  });
}
function startGame() {
  sfx.init();
  for (const d of defenders) { scene.remove(d.root, d.tele); }
  defenders.length = 0;
  for (let i = 0; i < START_DEF; i++) addDefender();
  formation();
  // rebuild broken walls & clear debris
  for (const c of colliders) if (c.broken) { c.broken = false; c.mesh.visible = true; }
  for (const o of debris) { scene.remove(o.m); o.m.geometry.dispose(); }
  debris.length = 0;
  Object.keys(stats).forEach((k) => (stats[k] = 0));
  game.me = 0; game.op = 0; game.time = GAME_TIME; game.state = 'play';
  resetBall(false);
  $('title').classList.add('hidden'); $('over').classList.add('hidden'); $('pause').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (!touchUI) $('keys').classList.remove('hidden');
  tapped = false;
  $('tapHint').classList.remove('hidden');
  popup('ティップオフ！', 'great', '');
  sfx.whistle();
}
function endGame() {
  game.state = 'over';
  exitShotMode();
  $('tapHint').classList.add('hidden');
  sfx.buzzer();
  setTimeout(() => sfx.cheer(0.4, 2.5), 300);
  $('fMe').textContent = game.me; $('fOp').textContent = game.op;
  $('resTitle').textContent = game.me > game.op ? '勝ち！' : game.me < game.op ? '負け…' : '引き分け';
  const rows = [
    ['シュート', `${stats.shots}/${stats.attempts}`], ['パーフェクト', stats.perfect], ['ブロックされた', stats.blocked], ['ギリギリ回避', stats.near],
    ['同士討ち', stats.knock], ['壁破壊', stats.walls], ['スティールされた', stats.steals], ['得点差', game.me - game.op],
  ];
  $('stats').innerHTML = rows.map(([k, v]) => `<li>${k}<b>${v}</b></li>`).join('');
  const b = best();
  if (game.me > b) { localStorage.setItem('oreball-best', game.me); $('newBest').textContent = `自己ベスト更新！ ${game.me}点`; }
  else $('newBest').textContent = b ? `自己ベスト ${b}点` : '';
  setTimeout(() => { $('over').classList.remove('hidden'); $('keys').classList.add('hidden'); }, 1300);
}
function toTitle() {
  game.state = 'title';
  exitShotMode();
  ['over', 'pause', 'hud', 'keys', 'tapHint'].forEach((id) => $(id).classList.add('hidden'));
  $('title').classList.remove('hidden');
  showBest();
}
function showBest() { const b = best(); $('best').textContent = b ? `自己ベスト ${b}点` : ''; }
function togglePause() {
  if (game.state === 'play') { game.state = 'paused'; $('pause').classList.remove('hidden'); }
  else if (game.state === 'paused') { game.state = 'play'; $('pause').classList.add('hidden'); }
}

// ---------- input ----------
const keys = {};
let tapQ = false, kbShotQ = false, steerX = 0;
const ptr = { id: null, x0: 0, y0: 0, x: 0, y: 0, t0: 0, shot: false };
const touchUI = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.repeat) return;
  if (e.code === 'Space') { tapQ = true; e.preventDefault(); }
  if (e.code === 'ArrowUp' || e.code === 'KeyW') { kbShotQ = true; e.preventDefault(); }
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  if (e.code === 'KeyR' && game.state === 'play' && !ball.held && !ball.shot) resetBall(true);
  if (e.code === 'Enter' && (game.state === 'title' || (game.state === 'over' && !$('over').classList.contains('hidden')))) startGame();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
const joyEl = $('joy'), knob = $('knob');
canvas.addEventListener('pointerdown', (e) => {
  sfx.init();
  if (ptr.id !== null || game.state !== 'play') return;
  Object.assign(ptr, { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), shot: shot.mode });
  if (!shot.mode) {
    tapQ = true;
    joyEl.style.left = e.clientX + 'px'; joyEl.style.top = e.clientY + 'px';
    knob.style.transform = '';
  }
});
addEventListener('pointermove', (e) => {
  if (e.pointerId !== ptr.id) return;
  ptr.x = e.clientX; ptr.y = e.clientY;
  if (!ptr.shot) {
    const dx = clamp(ptr.x - ptr.x0, -60, 60);
    steerX = dx / 60;
    if (Math.abs(dx) > 8) joyEl.style.display = 'block';
    knob.style.transform = `translate(${dx}px,0)`;
  }
});
const endPtr = (e) => {
  if (e.pointerId !== ptr.id) return;
  if (ptr.shot && shot.mode && e.type === 'pointerup') {
    if (Math.hypot(ptr.x - ptr.x0, ptr.y - ptr.y0) < 20) doBounce();
    else handleSwipe(ptr.x - ptr.x0, ptr.y - ptr.y0);
  }
  ptr.id = null; steerX = 0; joyEl.style.display = 'none';
};
addEventListener('pointerup', endPtr);
addEventListener('pointercancel', endPtr);
$('startBtn').onclick = startGame;
$('againBtn').onclick = startGame;
$('titleBtn').onclick = toTitle;
$('quitBtn').onclick = toTitle;
$('resumeBtn').onclick = togglePause;
$('pauseBtn').onclick = togglePause;
$('resetBtn').onclick = () => { if (game.state === 'play' && !ball.held) resetBall(true); };
document.addEventListener('visibilitychange', () => { if (document.hidden && game.state === 'play') togglePause(); });
showBest();

const inputDir = V3();
function readInput() {
  let x = steerX;
  if (keys.KeyA || keys.ArrowLeft) x -= 1;
  if (keys.KeyD || keys.ArrowRight) x += 1;
  x = clamp(x, -1, 1);
  if (Math.abs(x) < 0.08) x = 0;
  inputDir.set(x, 0, 0); // camera faces -z, so screen-right == +x
}

// ---------- collision helpers ----------
const _n = V3(), _tmp2 = V3();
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
  _n.set(0, 0, 0);
  _n.setComponent(mi >> 1, mi & 1 ? 1 : -1);
  return ds[mi] + r;
}
const _ab = V3(), _ap = V3(), _cp = V3();
function closestOnSeg(p, a, b, out) {
  _ab.subVectors(b, a); _ap.subVectors(p, a);
  const t = clamp(_ap.dot(_ab) / Math.max(1e-6, _ab.lengthSq()), 0, 1);
  return out.copy(a).addScaledVector(_ab, t);
}
const _sa = V3(), _sb = V3(), _ax = V3();
function defSeg(d) {
  d.axis(_ax);
  _sa.copy(d.rp).addScaledVector(_ax, -0.78);
  _sb.copy(d.rp).addScaledVector(_ax, d.reach);
  if (_sa.y < 0.15) _sa.y = 0.15;
}

// ---------- ball physics ----------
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
    if (vn < 0) { v.x -= 1.55 * vn * nx; v.y -= 1.55 * vn * ny; v.z -= 1.55 * vn * nz; if (-vn > 1.5) sfx.rim(); if (ball.shot) ball.shot.touched = true; }
  }
}

function ballStep(dt) {
  const b = ball;
  if (b.held) return;
  const grounded = b.groundT > 0;
  if (b.shot && b.shot.phase === 'fly') {
    const rem = _tmp2.subVectors(b.shot.target, b.p);
    if (rem.length() < 0.45 || b.shot.t > b.shot.T) {
      b.shot.phase = 'drop';
      b.v.set(rem.x * 2, -4.5, rem.z * 2);
    } else b.v.copy(rem.setLength(b.shot.speed));
  } else if (!b.shot && b.scoredT <= 0) {
    // the ball keeps pushing up the court; drag steers left/right
    const fwd = game.state === 'play' && !shot.mode && tapped ? -4.2 : 0;
    b.v.x = damp(b.v.x, inputDir.x * 6.5, grounded ? 8 : 5, dt);
    b.v.z = damp(b.v.z, fwd, grounded ? 3 : 1.5, dt);
  }
  if (!(b.shot && b.shot.phase === 'fly')) b.v.y -= GRAV * dt;
  b.prev.copy(b.p);
  b.p.addScaledVector(b.v, dt);

  // floor
  if (b.p.y < BALL_R) {
    b.p.y = BALL_R;
    if (b.v.y < 0) {
      const iv = -b.v.y;
      if (iv > 2.4) { b.v.y = iv * 0.62; sfx.bounce(iv); } else b.v.y = 0;
    }
    b.groundT = 0.1; b.jumps = 0;
  }
  // static boxes
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.broken) continue;
    const pen = sphereAABB(b.p, BALL_R, c);
    if (pen < 0) continue;
    const vn = b.v.dot(_n);
    if (c.breakable && -vn > BREAK_SPEED) { breakPanel(c, b.v); b.v.multiplyScalar(0.72); continue; }
    b.p.addScaledVector(_n, pen);
    if (vn < 0) {
      b.v.addScaledVector(_n, -1.55 * vn);
      if (-vn > 2.4) sfx.bounce(-vn * 0.7);
      if (-vn > 9) shake(0.25);
      if (_n.y > 0.6 && -vn < 2.4) b.v.y = Math.max(0, b.v.y);
    }
    if (_n.y > 0.6) { b.groundT = 0.1; b.jumps = 0; }
  }
  collideRim(RIM);

  // score
  const hd = Math.hypot(b.p.x - RIM.x, b.p.z - RIM.z);
  if (b.scoredT <= 0 && b.prev.y >= RIM.y && b.p.y < RIM.y && hd < RIM.r - 0.06) scored();

  // defenders
  for (const d of defenders) {
    if (b.held) break;
    defSeg(d);
    closestOnSeg(b.p, _sa, _sb, _cp);
    const rad = d.state === 'guard' || d.state === 'windup' || d.state === 'block' ? 0.36 : 0.3;
    const dist = _cp.distanceTo(b.p);
    if (d.state === 'dive') d.minDist = Math.min(d.minDist, dist);
    if (dist > rad + BALL_R) continue;
    const speed = b.v.length();
    if (d.state !== 'fly' && d.knockCD <= 0 && ((b.dashT > 0 && speed > 9) || speed > 15)) {
      knock(d, b.v, speed);
      b.v.multiplyScalar(0.8);
      continue;
    }
    if (d.state === 'dive' && b.invuln <= 0 && b.scoredT <= 0 && !b.shot && game.state === 'play') { steal(d); break; }
    if (b.shot && !b.shot.blocked && game.state === 'play') {
      // rejected!
      b.shot.blocked = true;
      stats.blocked++;
      popup('ブロックされた！', 'bad');
      sfx.hit(); shake(0.3); sparks(b.p, 12, 0xffffff);
      b.v.set(rand(-3, 3), 2.5, Math.abs(b.v.z) * 0.4 + 4);
      continue;
    }
    // push out
    _n.subVectors(b.p, _cp);
    const l = _n.length() || 1;
    _n.multiplyScalar(1 / l);
    b.p.addScaledVector(_n, rad + BALL_R - l);
    const vn = b.v.dot(_n);
    if (vn < 0) b.v.addScaledVector(_n, -1.5 * vn);
    b.v.x += d.vel.x * 0.15; b.v.z += d.vel.z * 0.15;
    // slip around the body instead of getting pinned
    b.v.x += (Math.sign(b.p.x - _cp.x) || (Math.random() < 0.5 ? -1 : 1)) * 0.25;
  }
}

function scored() {
  const b = ball;
  b.scoredT = 1.4;
  targetNet.swish = 1;
  sfx.swish();
  const s = b.shot || {};
  b.shot = null;
  if (game.state !== 'play') return;
  const perfect = s.perfect && !s.touched;
  const pts = perfect ? 3 : 2;
  stats.shots++;
  if (perfect) stats.perfect++;
  game.me += pts;
  popup(perfect ? 'パーフェクト!!' : s.touched ? 'リングイン！' : 'ナイスシュート！', 'great', `+${pts}`);
  sfx.cheer(0.45, 2.2);
  game.excite = 1;
  slowmo(0.5);
  shake(0.3);
  sparks(V3(RIM.x, RIM.y, RIM.z), 28, 0xffd05a);
  if (defenders.length < MAX_DEF) {
    const d = addDefender();
    d.place(-10.4, rand(-4, 4));
  }
}

function steal(d) {
  ball.held = d; ball.holdT = 0;
  d.state = 'caught'; d.t = 0;
  ball.dashT = 0;
  game.op += 2;
  stats.steals++;
  popup('スティールされた…', 'bad', 'DEF +2');
  sfx.whistle(); sfx.aww();
  shake(0.3);
}

function knock(d, dir, speed) {
  const h = V3(dir.x, 0, dir.z);
  if (h.lengthSq() < 0.01) h.set(Math.random() - 0.5, 0, Math.random() - 0.5);
  h.normalize();
  const counter = d.state === 'dive' || d.state === 'windup';
  if (counter) diving--;
  d.state = 'fly'; d.t = 0; d.settleT = 0; d.knockCD = 0.6;
  d.rp.y = Math.max(d.rp.y, 0.6);
  d.flyV.copy(h).multiplyScalar(9 + speed * 0.9 + rand(0, 5)).add(V3(rand(-3, 3), rand(7, 11), rand(-3, 3)));
  const tumble = V3(h.z, 0, -h.x).multiplyScalar(-rand(8, 13));
  d.angVel.copy(tumble).add(V3(rand(-3, 3), rand(-6, 6), rand(-3, 3)));
  d.tele.visible = false;
  sfx.hit();
  shake(0.35);
  slowmo(0.18);
  sparks(d.rp, 14, 0xffffff);
  dustBurst(V3(d.rp.x, 0.4, d.rp.z), 4, 0.3);
  if (game.state === 'play') {
    stats.knock++;
    award(1, '同士討ち！', 'good');
  }
}

function nearMiss() {
  stats.near++;
  award(1, 'ギリギリ回避！', 'good');
  sfx.near();
  slowmo(0.45);
}

// ---------- defenders AI ----------
let diving = 0;
const _tmp = V3();
function aiTargets() {
  const b = ball.p;
  const bx = clamp(b.x, IN.x0, IN.x1), bz = clamp(b.z, IN.z0, IN.z1);
  const hx = RIM.x, hz = RIM.z + 1.0;
  let dx = hx - bx, dz = hz - bz;
  const dl = Math.hypot(dx, dz) || 1;
  dx /= dl; dz /= dl;
  const px = -dz, pz = dx;
  const avail = defenders.filter((d) => d.state === 'guard' || d.state === 'windup');
  avail.sort((a, c) => a.feet.distanceToSquared(b) - c.feet.distanceToSquared(b));
  avail.forEach((d, k) => {
    if (k < 3) {
      const off = k === 0 ? 3.0 : k === 1 ? 4.0 : 5.0;
      d.tx = bx + dx * off + (k === 0 ? 0 : px * Math.sign(d.lat || 1) * (1.5 + k));
      d.tz = bz + dz * off + (k === 0 ? 0 : pz * Math.sign(d.lat || 1) * (1.5 + k));
    } else {
      const ax = lerp(bx, hx, d.f), az = lerp(bz, hz, d.f);
      const spread = d.lat * (0.35 + 0.65 * Math.min(1, dl / 12));
      d.tx = ax + px * spread; d.tz = az + pz * spread;
    }
    d.tx = clamp(d.tx, IN.x0, IN.x1); d.tz = clamp(d.tz, IN.z0, IN.z1);
  });
}

function setLimbTargets(d, dt, t) {
  const p = d.pose, k = 16;
  p.aLx = damp(p.aLx, t.aLx, k, dt); p.aRx = damp(p.aRx, t.aRx ?? t.aLx, k, dt);
  p.aLz = damp(p.aLz, t.aLz, k, dt); p.aRz = damp(p.aRz, t.aRz ?? -t.aLz, k, dt);
  p.lLx = damp(p.lLx, t.lLx, k, dt); p.lRx = damp(p.lRx, t.lRx ?? t.lLx, k, dt);
}
function applyPose(d) {
  const p = d.pose;
  d.armL.rotation.set(p.aLx, 0, p.aLz);
  d.armR.rotation.set(p.aRx, 0, p.aRz);
  d.legL.rotation.set(p.lLx, 0, 0);
  d.legR.rotation.set(p.lRx, 0, 0);
}

const _q2 = new THREE.Quaternion(), _av = V3();
function updateDefender(d, dt, diff) {
  d.t += dt;
  d.knockCD -= dt;
  d.blockCD -= dt;
  const b = ball.p;
  const toBx = b.x - d.feet.x, toBz = b.z - d.feet.z;
  const distB = Math.hypot(toBx, toBz);
  const active = game.state === 'play' && !ball.held && ball.scoredT <= 0;

  switch (d.state) {
    case 'guard': {
      d.cool -= dt;
      const tx = d.tx - d.feet.x, tz = d.tz - d.feet.z;
      const tl = Math.hypot(tx, tz);
      const sp = (5.0 + diff * 1.6) * (tl > 0.05 ? Math.min(1, tl * 1.5) : 0);
      const dvx = tl > 0.01 ? (tx / tl) * sp : 0, dvz = tl > 0.01 ? (tz / tl) * sp : 0;
      d.vel.x = damp(d.vel.x, dvx, 7, dt); d.vel.z = damp(d.vel.z, dvz, 7, dt);
      // separation
      for (const o of defenders) {
        if (o === d) continue;
        const sx = d.feet.x - o.feet.x, sz = d.feet.z - o.feet.z, sl = Math.hypot(sx, sz);
        if (sl < 1.1 && sl > 0.001) { d.vel.x += (sx / sl) * (1.1 - sl) * 10 * dt * 6; d.vel.z += (sz / sl) * (1.1 - sl) * 10 * dt * 6; }
      }
      d.feet.x = clamp(d.feet.x + d.vel.x * dt, IN.x0, IN.x1);
      d.feet.z = clamp(d.feet.z + d.vel.z * dt, IN.z0, IN.z1);
      const want = Math.atan2(toBx, toBz);
      d.yaw = angDamp(d.yaw, want, 8, dt);
      const spd = Math.hypot(d.vel.x, d.vel.z);
      d.runAmt = damp(d.runAmt, clamp(spd / 5, 0, 1), 8, dt);
      d.phase += spd * dt * 2.2;
      const sw = Math.sin(d.phase);
      d.rp.set(d.feet.x, HIP - 0.1 - Math.abs(Math.cos(d.phase)) * 0.05 * d.runAmt, d.feet.z);
      uprightQ(d.yaw, 0.12 + d.runAmt * 0.1, d.rq);
      d.reach = 1.0;
      setLimbTargets(d, dt, {
        aLx: -sw * 0.7 * d.runAmt, aRx: sw * 0.7 * d.runAmt, aLz: -(1.0 - d.runAmt * 0.65), aRz: 1.0 - d.runAmt * 0.65,
        lLx: sw * 0.75 * d.runAmt - 0.15, lRx: -sw * 0.75 * d.runAmt - 0.15,
      });
      // block shots near the rim
      if (d.blockDelay > 0) {
        d.blockDelay -= dt;
        if (d.blockDelay <= 0 && ball.shot) { d.state = 'block'; d.t = 0; d.vy = 7.0 + diff * 0.8; d.y = 0; d.blockCD = 2.2; break; }
      }
      const hoopD = Math.hypot(b.x - RIM.x, b.z - RIM.z);
      if (active && !ball.shot && d.blockCD <= 0 && b.y > 2.2 && hoopD < 6 && distB < 1.9 && ball.v.y > -2) {
        d.state = 'block'; d.t = 0; d.vy = 7.2 + diff; d.y = 0; d.blockCD = 2.2;
        break;
      }
      const maxDivers = 2 + Math.floor(diff * 2.5);
      if (active && d.cool <= 0 && ball.invuln <= 0 && distB > 1.3 && distB < 6.0 && b.y < 1.4 && diving < maxDivers) {
        d.state = 'windup'; d.t = 0; diving++;
        d.windup = lerp(0.42, 0.26, diff);
      }
      break;
    }
    case 'windup': {
      d.vel.multiplyScalar(Math.exp(-8 * dt));
      d.feet.addScaledVector(d.vel, dt);
      const lead = _tmp.set(b.x + ball.v.x * 0.35, 0, b.z + ball.v.z * 0.35);
      d.yaw = angDamp(d.yaw, Math.atan2(lead.x - d.feet.x, lead.z - d.feet.z), 10, dt);
      const k = clamp(d.t / d.windup, 0, 1);
      d.rp.set(d.feet.x, HIP - 0.12 - 0.18 * k, d.feet.z);
      uprightQ(d.yaw, 0.2 + 0.35 * k, d.rq);
      setLimbTargets(d, dt, { aLx: 0.9, aLz: -0.35, lLx: -0.5, lRx: 0.2 });
      d.tele.visible = true;
      d.tele.position.set(d.feet.x, 0.04, d.feet.z);
      d.tele.rotation.y = d.yaw;
      d.teleArc.material.opacity = 0.5 + 0.5 * Math.sin(d.t * 30) * 0.5 + k * 0.3;
      d.teleFan.material.opacity = 0.1 + k * 0.25;
      if (!active) { d.state = 'guard'; d.tele.visible = false; diving--; d.cool = rand(0.8, 1.6); break; }
      if (d.t >= d.windup) {
        const lx = lead.x - d.feet.x, lz = lead.z - d.feet.z, ll = Math.hypot(lx, lz) || 1;
        d.diveDir.set(lx / ll, 0, lz / ll);
        const sp = 12 + diff * 3;
        d.vel.set(d.diveDir.x * sp, 0, d.diveDir.z * sp);
        d.yaw = Math.atan2(d.diveDir.x, d.diveDir.z);
        d.vy = 1.6; d.y = 0; d.state = 'dive'; d.t = 0; d.minDist = 99;
        d.tele.visible = false;
        sfx.dash();
      }
      break;
    }
    case 'dive': {
      d.feet.addScaledVector(d.vel, dt);
      d.y += d.vy * dt; d.vy -= GRAV * dt;
      if (d.y <= 0) { d.y = 0; d.vy = 0; }
      if (d.t > 0.3 && d.y === 0) d.vel.multiplyScalar(Math.exp(-3.2 * dt));
      if (d.t < 0.5 && Math.random() < 0.6) spawnPart(V3(d.rp.x, 0.4, d.rp.z), { add: true, color: 0xff3b3b, size: 0.9, size1: 0.2, life: 0.25, opacity: 0.35 });
      clampOutside(d);
      // a diving defender who misses can wipe out a teammate
      if (d.t < 0.8 && Math.hypot(d.vel.x, d.vel.z) > 4) for (const o of defenders) {
        if (o === d || o.state === 'fly' || o.state === 'down' || o.state === 'caught' || o.knockCD > 0) continue;
        if (Math.hypot(o.feet.x - d.feet.x, o.feet.z - d.feet.z) < 0.85) { knock(o, d.vel, 16); d.vel.multiplyScalar(0.55); }
      }
      const pitch = Math.min(Math.PI / 2, 0.8 + d.t * 9);
      d.rp.set(d.feet.x, lerp(HIP - 0.25, 0.2, pitch / (Math.PI / 2)) + d.y, d.feet.z);
      uprightQ(d.yaw, pitch, d.rq);
      d.reach = 1.55;
      setLimbTargets(d, dt, { aLx: -3.0, aLz: -0.15, lLx: 0.15, lRx: -0.05 });
      if (d.t > 0.95) {
        diving--;
        if (game.state === 'play' && ball.held !== d && d.minDist < 1.2 && d.minDist > 0.3 && ball.scoredT <= 0) nearMiss();
        d.state = 'down'; d.t = 0; d.downTime = rand(0.5, 0.9);
      }
      break;
    }
    case 'caught': {
      d.vel.multiplyScalar(Math.exp(-6 * dt));
      d.feet.addScaledVector(d.vel, dt);
      d.rp.x = d.feet.x; d.rp.z = d.feet.z;
      d.rp.y = damp(d.rp.y, 0.2, 8, dt);
      uprightQ(d.yaw, Math.PI / 2, _q2);
      d.rq.slerp(_q2, 1 - Math.exp(-8 * dt));
      d.reach = 1.55;
      setLimbTargets(d, dt, { aLx: -3.0, aLz: -0.15, lLx: 0.15, lRx: -0.05 });
      if (d.t > 0.2) { // dive is over once caught
      }
      if (d.t > 1.1) {
        if (diving > 0) diving--;
        d.state = 'down'; d.t = 0; d.downTime = 0.3;
        resetBall(true);
      }
      break;
    }
    case 'down': {
      d.rp.y = damp(d.rp.y, 0.2, 6, dt);
      uprightQ(d.yaw, Math.PI / 2, _q2);
      d.rq.slerp(_q2, 1 - Math.exp(-5 * dt));
      d.feet.x = d.rp.x; d.feet.z = d.rp.z;
      setLimbTargets(d, dt, { aLx: -2.6, aLz: -0.4, lLx: 0.1, lRx: -0.1 });
      if (d.t > d.downTime) { d.state = 'getup'; d.t = 0; d.startQ.copy(d.rq); d.startY = d.rp.y; }
      break;
    }
    case 'getup': {
      const k = clamp(d.t / 0.55, 0, 1), e = k * k * (3 - 2 * k);
      d.rq.slerpQuaternions(d.startQ, uprightQ(d.yaw, 0.1, _q2), e);
      d.rp.y = lerp(d.startY, HIP - 0.1, e);
      d.reach = 1.0;
      setLimbTargets(d, dt, { aLx: -1.2 + e * 1.2, aLz: -0.8, lLx: -1.2 + e * 1.1, lRx: -0.3 });
      if (k >= 1) {
        // teleported out of the building? walk back in from the bench
        if (d.feet.x < X0 || d.feet.x > X1 || d.feet.z < Z0 || d.feet.z > Z1) { d.place(-10.4, rand(-5, 5)); dustBurst(V3(-10.4, 0.5, d.feet.z), 5, 0.3, 0xffffff); }
        d.feet.x = clamp(d.feet.x, IN.x0 - 1.5, IN.x1 + 0.5);
        d.feet.z = clamp(d.feet.z, IN.z0, IN.z1);
        d.state = 'guard'; d.t = 0; d.cool = rand(1.0, 2.4) * lerp(1, 0.6, diff);
      }
      break;
    }
    case 'block': {
      d.y += d.vy * dt; d.vy -= GRAV * dt;
      d.feet.x += (toBx / (distB || 1)) * 2 * dt;
      d.feet.z += (toBz / (distB || 1)) * 2 * dt;
      if (d.y <= 0) { d.y = 0; d.state = 'guard'; d.t = 0; }
      d.rp.set(d.feet.x, HIP - 0.05 + d.y, d.feet.z);
      d.yaw = angDamp(d.yaw, Math.atan2(toBx, toBz), 10, dt);
      uprightQ(d.yaw, -0.05, d.rq);
      d.reach = 1.75;
      setLimbTargets(d, dt, { aLx: -3.05, aLz: -0.15, lLx: 0.3, lRx: -0.2 });
      break;
    }
    case 'fly': {
      d.flyV.y -= GRAV * dt;
      d.rp.addScaledVector(d.flyV, dt);
      _av.copy(d.angVel);
      const ang = _av.length();
      if (ang > 1e-4) { _q2.setFromAxisAngle(_av.multiplyScalar(1 / ang), ang * dt); d.rq.premultiply(_q2); }
      if (d.rp.y < 0.3) {
        d.rp.y = 0.3;
        if (d.flyV.y < 0) { if (d.flyV.y < -4) { sfx.bounce(-d.flyV.y * 0.6); dustBurst(V3(d.rp.x, 0.3, d.rp.z), 3, 0.3); } d.flyV.y *= -0.32; }
        d.flyV.x *= Math.exp(-4 * dt); d.flyV.z *= Math.exp(-4 * dt);
        d.angVel.multiplyScalar(Math.exp(-5 * dt));
      }
      // walls & stuff
      for (const c of colliders) {
        if (c.broken) continue;
        const pen = sphereAABB(d.rp, 0.42, c);
        if (pen < 0) continue;
        const vn = d.flyV.dot(_n);
        if (c.breakable && -vn > 8.5) { breakPanel(c, d.flyV); d.flyV.multiplyScalar(0.7); continue; }
        d.rp.addScaledVector(_n, pen);
        if (vn < 0) { d.flyV.addScaledVector(_n, -1.35 * vn); d.angVel.multiplyScalar(0.7); if (-vn > 4) sfx.bounce(-vn * 0.5); }
      }
      // bowling
      const fs = d.flyV.length();
      if (fs > 6) for (const o of defenders) {
        if (o === d || o.state === 'fly' || o.knockCD > 0) continue;
        if (o.rp.distanceTo(d.rp) < 0.95) { knock(o, d.flyV, fs * 0.8); d.flyV.multiplyScalar(0.65); }
      }
      d.reach = 1.0;
      const tt = d.t;
      setLimbTargets(d, dt * 2, { aLx: Math.sin(tt * 21) * 1.4 - 1.4, aRx: Math.cos(tt * 19) * 1.4 - 1.6, aLz: -1.3 - Math.sin(tt * 15) * 0.5, aRz: 1.3, lLx: Math.sin(tt * 17) * 1.0, lRx: Math.cos(tt * 23) * 1.0 });
      if (d.rp.y <= 0.31 && fs < 1.4) d.settleT += dt; else d.settleT = 0;
      if (d.settleT > 0.25 || d.t > 6) {
        d.feet.set(d.rp.x, 0, d.rp.z);
        _ax.set(0, 1, 0).applyQuaternion(d.rq);
        d.yaw = Math.atan2(_ax.x, _ax.z);
        d.state = 'down'; d.t = 0; d.downTime = 1.3;
      }
      break;
    }
  }
  if (d.state !== 'windup') d.tele.visible = false;
  d.root.position.copy(d.rp);
  d.root.quaternion.copy(d.rq);
  applyPose(d);
}
function clampOutside(d) {
  // keep dive slides from passing through walls/stands
  d.feet.x = clamp(d.feet.x, X0 + 0.4, 9.0);
  d.feet.z = clamp(d.feet.z, -17.0, 17.0);
}
function angDamp(a, b, l, dt) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return a + diff * (1 - Math.exp(-l * dt));
}

// ---------- ball actions ----------
function doBounce() {
  const b = ball;
  if (b.held || b.shot || b.scoredT > 0) return;
  if (b.p.y > 0.9) return; // the ball has to be near the floor
  if (!tapped) { tapped = true; $('tapHint').classList.add('hidden'); }
  b.v.y = 9.2;
  b.groundT = 0;
  sfx.bounce(7);
  dustBurst(V3(b.p.x, 0.1, b.p.z), 2, 0.12, 0xddd6c8);
}

function handleSwipe(dx, dy) {
  if (!shot.mode || ball.held || ball.shot) return;
  if (-dy < 28) return; // has to go upward
  const bs = ball.p.clone().project(camera), rs = V3(RIM.x, RIM.y, RIM.z).project(camera);
  const bx = (bs.x + 1) / 2 * innerWidth, by = (1 - bs.y) / 2 * innerHeight;
  const rx = (rs.x + 1) / 2 * innerWidth, ry = (1 - rs.y) / 2 * innerHeight;
  const want = Math.atan2(ry - by, rx - bx), got = Math.atan2(dy, dx);
  let da = got - want;
  da = Math.atan2(Math.sin(da), Math.cos(da));
  const L0 = clamp(Math.hypot(rx - bx, ry - by) * 0.8, 110, 340);
  shoot(da, Math.hypot(dx, dy) / L0);
}

function shoot(da, power) {
  const b = ball;
  exitShotMode();
  const tx = RIM.x - b.p.x, tz = RIM.z - b.p.z, D = Math.hypot(tx, tz) || 1;
  const dx = tx / D, dz = tz / D, px = -dz, pz = dx;
  const perfect = Math.abs(da) < 0.07 && Math.abs(power - 1) < 0.13;
  let lat = perfect ? 0 : clamp(da * D * 0.6, -1.8, 1.8);
  let dep = perfect ? 0 : clamp((power - 1) * 1.4, -2, 2);
  const gx = RIM.x + px * lat + dx * dep, gz = RIM.z + pz * lat + dz * dep;
  // the ball rockets in a straight line to a point above the rim, then drops
  const target = V3(gx, RIM.y + 0.75, gz);
  const H = target.distanceTo(b.p);
  b.shot = { t: 0, T: H / 24 + 0.5, perfect, touched: false, blocked: false, phase: 'fly', target, speed: 24 };
  b.v.subVectors(target, b.p).setLength(24);
  shake(0.2);
  stats.attempts++;
  sfx.dash();
  if (perfect) sparks(b.p, 10, 0xffe27a);
  // the defence jumps to block
  for (const d of defenders) {
    if (d.state !== 'guard') continue;
    const dist = Math.hypot(d.feet.x - b.p.x, d.feet.z - b.p.z);
    if (dist < 1.9) d.blockDelay = rand(0.12, 0.32) + dist * 0.08;
  }
}

function missed() {
  ball.shot = null;
  ball.scoredT = 1.2;
  popup('外れた…', 'bad');
  sfx.aww();
}

// ---------- camera ----------
const camPos = V3(0, 14, 24), camLook = V3(0, 0, 0);
const _ray = new THREE.Raycaster(), _rd = V3();
let titleT = 0;
const cut = { t: 0, pos: V3(), look: V3(), last: -1e9 };
function updateCamera(dt, rdt) {
  const b = ball.p;
  let want, look;
  if (game.state === 'title') {
    titleT += rdt * 0.12;
    want = _tmp.set(Math.sin(titleT) * 26, 15, Math.cos(titleT) * 30 + 2);
    look = V3(0, 1, -2);
    camPos.lerp(want, 1 - Math.exp(-2 * rdt));
    camLook.lerp(look, 1 - Math.exp(-2 * rdt));
  } else if (cut.t > 0) {
    cut.t -= rdt;
    camPos.copy(cut.pos); camLook.copy(cut.look);
  } else if (shot.mode || ball.shot) {
    // close-up toward the rim
    want = _tmp.set(b.x * 0.6 + 2.2, Math.max(4.6, b.y + 3.2), Math.max(b.z + 6.5, RIM.z + 7));
    look = V3((b.x + RIM.x) / 2, (b.y + RIM.y) / 2, (b.z + RIM.z) / 2);
    camPos.lerp(want, 1 - Math.exp(-4 * rdt));
    camLook.lerp(look, 1 - Math.exp(-5 * rdt));
  } else {
    // high, slightly side-on chase camera looking up the court
    const oy = portrait ? 15 : 12, oz = portrait ? 12.5 : 10.5, ox = 3.2;
    want = _tmp.set(b.x * 0.75 + ox, oy, b.z + oz);
    look = V3(b.x * 0.8 - 0.4, 0, b.z - (portrait ? 6.5 : 5.5));
    camPos.x = damp(camPos.x, want.x, 4, rdt); camPos.y = damp(camPos.y, want.y, 3, rdt); camPos.z = damp(camPos.z, want.z, 4, rdt);
    camLook.lerp(look, 1 - Math.exp(-5 * rdt));
  }
  camera.position.copy(camPos);
  if (shakeAmt > 0.001) camera.position.add(V3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(shakeAmt * 0.6));
  shakeAmt *= Math.exp(-7 * rdt);
  camera.lookAt(camLook);
  const fovT = camera.userData.baseFov + (ball.dashT > 0 ? 7 : 0);
  camera.fov = damp(camera.fov, fovT, 8, rdt);
  camera.updateProjectionMatrix();
  // fade walls between camera and ball
  const target = game.state === 'title' || cut.t > 0 ? camLook : b;
  _rd.subVectors(target, camera.position);
  const far = _rd.length();
  _ray.set(camera.position, _rd.normalize());
  _ray.far = far - 0.3;
  const hits = new Set(_ray.intersectObjects(fadeMeshes, false).map((h) => h.object));
  for (const m of fadeMeshes) {
    const tgt = hits.has(m) ? 0.18 : 1;
    const mat = m.material;
    if (mat.opacity === tgt) continue;
    mat.opacity = Math.abs(mat.opacity - tgt) < 0.02 ? tgt : damp(mat.opacity, tgt, 10, rdt);
    mat.depthWrite = mat.opacity > 0.95;
    for (const w of m.userData.linked) { w.material.opacity = mat.opacity; w.material.depthWrite = mat.depthWrite; }
  }
  sun.position.set(camLook.x - 14, 40, camLook.z + 10);
  sun.target.position.set(camLook.x, 0, camLook.z);
}

// ---------- main loop ----------
const _axis = V3();
function update(dt, rdt) {
  readInput();
  if (game.state === 'play') {
    game.time -= dt;
    if (game.time <= 0) { game.time = 0; endGame(); }
  }
  const playing = game.state === 'play' || game.state === 'over' || game.state === 'title';
  if (game.state === 'play') {
    if (tapQ) doBounce();
    if (kbShotQ && shot.mode) shoot(rand(-0.12, 0.12), 1 + rand(-0.2, 0.2));
  } else if (game.state === 'title') {
    // attract mode: the ball dribbles up the court by itself
    const t = performance.now() / 1000;
    inputDir.set(Math.sin(t * 0.8) * 0.6, 0, 0);
    if (ball.p.y < 0.5 && ball.v.y <= 0.5) { ball.v.y = 7.5; ball.v.z = Math.min(ball.v.z, 0) - 2.5; }
    if (ball.p.z < -8 || ball.outside) { ball.p.set(0, 1, 9); ball.v.set(0, 0, 0); }
  }
  tapQ = kbShotQ = false;
  if (!playing) return;

  const n = Math.max(1, Math.ceil(dt / (1 / 120)));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    ballStep(h);
    ball.groundT -= h;
  }
  ball.dashT -= dt; ball.dashCD -= dt; ball.invuln -= dt; ball.assistT -= dt;
  if (ball.dashT <= 0) ball.assist = false;
  if (ball.groundT > 0) ball.leave.copy(ball.p);
  if (ball.scoredT > 0) { ball.scoredT -= dt; if (ball.scoredT <= 0) resetBall(true, game.state === 'play'); }

  // shot flight / shot zone
  if (ball.shot) {
    const s = ball.shot;
    s.t += dt;
    if (s.t > s.T + 0.15 && (ball.p.y < 0.7 || s.t > s.T + 1.6)) missed();
  }
  if (game.state === 'play') {
    const hdR = Math.hypot(ball.p.x - RIM.x, ball.p.z - RIM.z);
    const inside = hdR < THREE_PT && ball.p.z > RIM.z - 0.3;
    if (!shot.mode && shot.armed && inside && !ball.held && !ball.shot && ball.scoredT <= 0) enterShotMode();
    if (shot.mode) {
      shot.t += rdt;
      if (!inside || ball.held) exitShotMode();
    }
    if (!shot.armed && !shot.mode && !inside && !ball.shot) shot.armed = true;
    // out of bounds → back to the start
    if (!ball.shot && !ball.held && ball.scoredT <= 0 && (ball.p.z < -14.2 || Math.abs(ball.p.x) > 7.9 || ball.p.z > 16)) {
      ball.scoredT = 0.9;
      exitShotMode();
      popup('アウト！', 'bad');
      sfx.whistle();
    }
  }

  if (ball.held) {
    const d = ball.held;
    d.axis(_axis);
    ball.p.copy(d.rp).addScaledVector(_axis, 1.5);
    ball.p.y = Math.max(ball.p.y, BALL_R);
    ball.v.set(0, 0, 0);
  }

  const diff = clamp((GAME_TIME - game.time) / GAME_TIME, 0, 1);
  aiTargets();
  for (const d of defenders) updateDefender(d, dt, game.state === 'play' ? diff : 0);
  if (diving < 0) diving = 0;

  // ball visuals
  ballMesh.position.copy(ball.p);
  const hs = Math.hypot(ball.v.x, ball.v.z);
  if (hs > 0.01) {
    _axis.set(ball.v.z, 0, -ball.v.x).normalize();
    _q.setFromAxisAngle(_axis, (hs / BALL_R) * dt);
    ballMesh.quaternion.premultiply(_q);
  }
  ballMesh.visible = ball.invuln <= 0 || Math.floor(ball.invuln * 12) % 2 === 0 || ball.held;
  ballMarker.position.set(ball.p.x, 0.03, ball.p.z);
  ballMarker.material.opacity = ball.p.y > 0.6 ? 0.55 : 0;
  ballMarker.scale.setScalar(1 + ball.p.y * 0.08);
  if (aimRing.visible) {
    aimRing.position.copy(ball.p);
    aimRing.quaternion.copy(camera.quaternion);
    aimRing.scale.setScalar(1 + Math.sin(performance.now() / 90) * 0.12);
  }
  if (ball.shot || ball.v.length() > 13) {
    for (let i = 0; i < 2; i++) spawnPart(ball.p.clone().add(V3(rand(-0.08, 0.08), rand(-0.08, 0.08), rand(-0.08, 0.08))), { add: true, color: 0xff8a2a, size: 0.55, size1: 0.05, life: 0.35, opacity: 0.8 });
  }
  // rim glow when close
  const rimD = ball.p.distanceTo(V3(RIM.x, RIM.y, RIM.z));
  targetNet.mat.emissive.setHex(0xff5a14).multiplyScalar(clamp(1 - rimD / 6, 0, 1) * 0.6 + (Math.sin(performance.now() / 160) * 0.5 + 0.5) * 0.15);

  for (const nt of nets) updateNet(nt, dt);
  updateParts(dt);
  updateDebris(dt);
  game.excite = Math.max(0, game.excite - dt * 0.35);
  updateCrowd(dt, game.excite);
  ball.outside = ball.p.x < X0 || ball.p.x > X1 || ball.p.z < Z0 || ball.p.z > Z1;
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const rdt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (shot.mode) timeScale = damp(timeScale, shot.t < 2.4 ? 0.2 : 0.45, 12, rdt);
  else if (slowT > 0) { slowT -= rdt; timeScale = damp(timeScale, 0.3, 14, rdt); }
  else timeScale = damp(timeScale, ball.shot ? 0.75 : 1, 6, rdt);
  const dt = game.state === 'paused' ? 0 : rdt * timeScale;
  if (game.state !== 'paused') update(dt, rdt);
  updateCamera(dt, rdt);
  if (game.state === 'play' || game.state === 'over') updateHUD();
  renderer.render(scene, camera);
}

// attract-mode setup
for (let i = 0; i < START_DEF; i++) addDefender();
formation();
resetBall(false);
requestAnimationFrame(frame);

// debug hook for automated checks
window.__ore = { game, ball, defenders, colliders, stats, startGame, shot, handleSwipe, camera };
