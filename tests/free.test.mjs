// Run with node --test tests/free.test.mjs (Node.js 22.7+).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, PerspectiveCamera, Vector3 } from '../vendor/three.module.min.js';
import { freeCourt, frameCourt } from '../free.js';

const rim = new Vector3(0, 3.05, -12.3);

function setup() {
  const player = new Group();
  const input = { x: 0, z: 0 };
  const court = freeCourt(player, input, rim, 7.5, 14);
  court.reset();
  function run(x, z, seconds) {
    Object.assign(input, { x, z });
    let bounces = 0;
    for (let i = 0; i < Math.round(120 * seconds); i++) {
      if (court.move(1 / 120, true)) bounces++;
    }
    return bounces;
  }
  return { player, pos: player.position, court, run };
}

test('analog motion is proportional and diagonals have a speed cap', () => {
  function distance(x, z) {
    const { run, pos } = setup();
    const start = pos.clone();
    run(x, z, 1);
    return start.distanceTo(pos);
  }
  assert.ok(Math.abs(distance(1, 0) - distance(1, 1)) < 1e-6);
  assert.ok(distance(.4, 0) < distance(1, 0) / 2);
  assert.ok(distance(1, 0) > 4);
});

test('the player can reach every corner, slide along the boundary and leave it', () => {
  const { run, pos } = setup();
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      run(x, z, 9);
      assert.ok(pos.x * x > 7 && Math.abs(pos.x) < 7.5);
      assert.ok(pos.z * z > 13 && Math.abs(pos.z) < 14);
      const end = pos.clone();
      run(x, -z, .5);
      assert.equal(pos.x, end.x);
      assert.ok((end.z - pos.z) * z > 1);
    }
  }
});

test('a paused run leaves no movement, and restarting restores the original stance', () => {
  const { run, court, pos, player } = setup();
  const start = pos.clone();
  run(-1, 1, .8);
  const before = pos.clone();
  court.stop();
  run(0, 0, .3);
  assert.deepEqual(pos, before);
  court.reset();
  assert.deepEqual(pos, start);
  assert.equal(court.motion.speed, 0);
  assert.equal(court.motion.beat, 0);
  assert.equal(player.rotation.y, 0);
});

test('the gather faces the hoop without changing the shot location', () => {
  const { run, court, pos, player } = setup();
  run(1, 1, 1.2);
  const atShot = pos.clone();
  for (let i = 0; i < 60; i++) court.gather(1 / 120);
  assert.deepEqual(pos, atShot);
  const facing = new Vector3(0,0,-1).applyQuaternion(player.quaternion);
  const target = rim.clone().sub(pos).setY(0).normalize();
  assert.ok(facing.dot(target) > .999);
});

test('dribbles quicken when running and the ball crosses over on a turn', () => {
  const { run, court } = setup();
  const idle = run(0, 0, 2);
  const running = run(-1, 1, 2);
  assert.ok(idle > 0 && running > idle);
  assert.equal(court.motion.hand, -1);
  run(1, 0, 1.2);
  assert.equal(court.motion.hand, 1);
});

test('both wings allow shots, directly under or behind the backboard does not', () => {
  const { pos, court } = setup();
  for (const x of [-7, 7]) {
    pos.set(x, 0, -13.5);
    assert.equal(court.blocked(), '');
  }
  pos.set(0, 0, -13.5);
  assert.ok(court.blocked());
  pos.set(0, 0, rim.z);
  assert.ok(court.blocked());
});

test('the full player and rim stay on screen throughout the court', () => {
  const eye = new Vector3(), look = new Vector3(), pos = new Vector3();
  for (const aspect of [9/21, 9/16, 3/4, 1, 4/3, 16/9, 21/9]) {
    const portrait = Math.min(1, Math.max(0, (1-aspect)*2));
    for (const shot of [0, 1]) {
      const fov = Math.max(shot ? 70 + 16*portrait : 61, Math.min(78, 360/Math.PI * Math.atan(Math.tan(37.5*Math.PI/180)/aspect)));
      const camera = new PerspectiveCamera(fov, aspect, .1, 300);
      for (const x of [-7.06,-4,-1,0,1,4,7.06]) {
        for (const z of [-13.56,-12.3,-10,-6,0,8,13.56]) {
          pos.set(x, 0, z);
          frameCourt(eye, look, pos, rim, camera, portrait, shot);
          camera.position.copy(eye);
          camera.lookAt(look);
          camera.updateMatrixWorld();
          for (const point of [pos, pos.clone().setY(2.35), rim]) {
            const ndc = point.clone().project(camera);
            assert.ok(Math.abs(ndc.x) < .9 && Math.abs(ndc.y) < .9 && ndc.z < 1,
              JSON.stringify({aspect, x, z, shot, point, ndc}));
          }
        }
      }
    }
  }
});

test('the top of a corner shot remains visible if the shooter runs past the hoop', () => {
  const camera = new PerspectiveCamera(70, 932/430, .1, 300);
  const eye = new Vector3(), look = new Vector3();
  for (const side of [-1, 1]) {
    const shooter = new Vector3(6.8 * side, 0, -13.56);
    frameCourt(eye, look, shooter, rim, camera, 0, 1);
    camera.position.copy(eye);
    camera.lookAt(look);
    camera.updateMatrixWorld();
    // Upper edge of the ball midway from the corner to the rim.
    const top = new Vector3(3.4 * side, 4.62, -12.15).project(camera);
    assert.ok(top.y < .9 && top.y > 0);
  }
});
