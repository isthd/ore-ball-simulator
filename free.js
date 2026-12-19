// Free movement uses court coordinates. Up always points to the scoring end.
const keys = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const TAU = 2 * Math.PI;

export function movementInput(pad) {
  const pressed = new Set();
  const knob = pad.querySelector('span');
  let pointer = null;
  let cx, cy, radius;
  let x = 0, z = 0;

  function drag(e) {
    if (pointer !== e.pointerId) return;
    const dx = e.clientX - cx, dz = e.clientY - cy;
    const dist = Math.hypot(dx, dz);
    const amount = clamp(dist / radius, 0, 1);
    const scale = amount * radius / (dist || 1);
    knob.style.transform = `translate(${dx * scale}px,${dz * scale}px)`;
    // A small neutral region lets the thumb rest without moving the player.
    const speed = Math.max(0, (amount - .12) / .88) / (dist || 1);
    x = dx * speed;
    z = dz * speed;
  }

  function center() {
    x = z = 0;
    pointer = null;
    knob.style.transform = '';
    pad.classList.remove('active');
  }

  pad.addEventListener('pointerdown', e => {
    if (pointer !== null || e.button !== 0) return;
    e.preventDefault();
    pointer = e.pointerId;
    pad.setPointerCapture(pointer);
    const rect = pad.getBoundingClientRect();
    cx = rect.left + rect.width / 2;
    cy = rect.top + rect.height / 2;
    radius = rect.width * .36;
    pad.classList.add('active');
    drag(e);
  });
  pad.addEventListener('pointermove', drag);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    pad.addEventListener(event, e => { if (pointer === e.pointerId) center(); });
  }

  const down = dir => Number(pressed.has(dir));
  return {
    key(key, held) {
      if (!keys.has(key)) return false;
      if (held) pressed.add(key);
      else pressed.delete(key);
      return true;
    },
    get x() { return x + down('d') + down('arrowright') - down('a') - down('arrowleft'); },
    get z() { return z + down('s') + down('arrowdown') - down('w') - down('arrowup'); },
    clear() {
      pressed.clear();
      center();
    },
  };
}

// Low-level movement and dribble state. Positions are metres, time is seconds.
export function freeCourt(root, input, rim, halfWidth, halfLength) {
  const pos = root.position;
  const limitX = halfWidth - .44, limitZ = halfLength - .44;
  const runSpeed = 5.45;
  const initial = {
    speed: 0, stride: 0, beat: 0, hand: 1, nextHand: 1,
    turn: 0, time: 0, strideLength: 0,
  };
  const motion = { ...initial };
  let vx = 0, vz = 0;
  const distance = () => Math.hypot(pos.x - rim.x, pos.z - rim.z);
  const aim = () => Math.atan2(pos.x - rim.x, pos.z - rim.z);
  function turnTo(angle, rate, dt) {
    const err = angle - root.rotation.y;
    const delta = Math.atan2(Math.sin(err), Math.cos(err));
    root.rotation.y += delta * (1 - Math.exp(-rate * dt));
    return delta;
  }

  function reset() {
    pos.set(0, 0, rim.z + 7.6);
    root.rotation.y = vx = vz = 0;
    Object.assign(motion, initial);
  }

  function move(dt, dribbling) {
    const dx = input.x, dz = input.z;
    const scale = runSpeed / Math.max(1, Math.hypot(dx, dz));
    // Limit acceleration as a vector so diagonal runs and stops take the same time.
    const ax = dx * scale - vx, az = dz * scale - vz;
    const limit = (dx || dz ? 24 : 33) * dt;
    const factor = Math.min(1, limit / (Math.hypot(ax, az) || 1));
    vx += ax * factor;
    vz += az * factor;
    pos.x = clamp(pos.x + vx * dt, -limitX, limitX);
    pos.z = clamp(pos.z + vz * dt, -limitZ, limitZ);
    if (Math.abs(pos.x) >= limitX) vx = 0;
    if (Math.abs(pos.z) >= limitZ) vz = 0;

    const speed = Math.hypot(vx, vz);
    const pace = speed / runSpeed;
    const weight = 1 - Math.exp(-17 * dt);
    motion.speed += (pace - motion.speed) * weight;
    motion.time += dt;
    if (speed > .05) {
      const delta = turnTo(Math.atan2(-vx, -vz), 15, dt);
      motion.turn += (clamp(delta, -.8, .8) * pace - motion.turn) * weight;
      const cadence = (1.1 + .72 * pace) * Math.min(1, speed / 1.2);
      motion.strideLength += (speed / cadence - motion.strideLength) * weight;
      motion.stride = (motion.stride + TAU * cadence * dt) % TAU;
    } else {
      if (distance() > .35) turnTo(aim(), 6, dt);
      motion.turn *= 1 - weight;
      motion.strideLength *= 1 - weight;
    }

    if (!dribbling) return false;
    const prev = motion.beat;
    motion.beat += (1.45 + .75 * pace) * dt;
    // Change hands during the bounce, never while the ball is in a palm.
    if (motion.beat >= 1) {
      motion.beat -= 1;
      motion.hand = motion.nextHand;
    }
    if (motion.beat < .12) {
      if (Math.abs(vx) > 1.25) motion.nextHand = Math.sign(vx);
      else if (pace < .1 && Math.abs(pos.x) > .8) motion.nextHand = -Math.sign(pos.x);
    }
    return prev < .5 && motion.beat >= .5;
  }

  function stop() {
    vx = vz = 0;
  }

  function gather(dt) {
    stop();
    turnTo(aim(), 23, dt);
  }

  function blocked() {
    // Avoid shooting through the underside of the rim or the back of the glass.
    if (distance() < .94) return 'リングから少し離れよう';
    if (pos.z < rim.z - .42 && Math.abs(pos.x) < (rim.z - pos.z) * 2.45) return 'ボードの前へ移動しよう';
    return '';
  }

  return { reset, stop, move, motion, distance, gather, blocked };
}

// The view stays parallel to the sidelines, so a direction key always
// corresponds to the same movement on screen, even under the basket.
export function frameCourt(eye, look, pos, rim, camera, portrait, shot) {
  const dz = pos.z - rim.z;
  const tanV = Math.tan(camera.fov * Math.PI / 360);
  const tanH = tanV * camera.aspect;
  const playerSpace = .42 + .18 * portrait;
  const rimSpace = .68;
  // Balance the horizontal space either side of the optical axis at the
  // two different depths. On a phone the camera must retreat at the corners.
  const required = (Math.abs(pos.x) / tanH - dz * rimSpace) / (playerSpace + rimSpace);
  // A corner shot rises almost parallel to the screen. Leave space
  // above the glass for its arc even when the player runs under it.
  const nearBasket = 1 - clamp(dz / 5, 0, 1);
  const base = 4.15 - .4 * portrait * (1 - shot) + (.65 + 1.05 * shot) * nearBasket;
  const back = Math.max(base, required);
  const shift = pos.x * playerSpace * back / ((playerSpace + rimSpace) * back + rimSpace * dz);
  const height = 2.45 - .4 * shot + .08 * (back - base);
  // Keep space under the shoes for the controls, and above the hoop for
  // the apex of a long shot. The camera eases to this target in main.js.
  const footY = .47 - .26 * portrait + .045 * shot;
  const pitch = Math.atan2(height, back) - Math.atan(footY * tanV);
  eye.set(pos.x - shift, height, pos.z + back);
  look.set(eye.x, height - Math.tan(pitch) * back, pos.z);
}
