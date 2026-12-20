import test from 'node:test';
import assert from 'node:assert/strict';
import { guardState, bodyContact, defend, canBlock } from '../guard.js';
import { planMove, movePose } from '../moves.js';

const rim = {x:0,z:-12.3};
const dt = 1/120;
function duel(x,z,level='normal') {
  const g = guardState(level), feet={x:0,z:-9.45}, v={x:0,z:0};
  const player={position:{x:0,z:-8.3}};
  const plan=planMove(player,rim,{x,z});
  const a={plan,phase:'hold'};
  function tick(held,t) {
    const pose=movePose(plan,held,t,player,7.5,14);
    defend(g,feet,v,player.position,rim,a,dt,7.5,14);
    return pose;
  }
  for(let i=1;i<=84;i++) tick(i*dt,0);
  const takeoff={...feet};
  a.phase='jump';
  let pose;
  for(let i=1;i*dt<=plan.release;i++) pose=tick(.7,i*dt);
  const p=player.position;
  const ball={x:p.x+.09,y:2.18+pose.jump,z:p.z-.27+(plan.kind==='fade'?.24:0)};
  return {blocked:canBlock(g,feet,p,ball,rim),takeoff,feet,p};
}

test('same start and timing: a straight shot is blocked, fading away gets clear',()=>{
  const straight=duel(0,0);
  const fade=duel(0,1);
  assert.ok(straight.blocked);
  assert.ok(!fade.blocked);
  assert.ok(fade.p.z>straight.p.z);
  assert.deepEqual(fade.takeoff,fade.feet);
});

test('both Euro steps draw the guard to the first side and finish on the other side',()=>{
  for(const side of [-1,1]){
    const {feet,p,blocked}=duel(side,-1);
    assert.ok(feet.x*side>0 && p.x*side<0);
    assert.equal(blocked,false);
  }
});

test('an open shot, a trailing defender and a high dunk cannot be blocked',()=>{
  const g={...guardState('hard'),arms:1,jump:.52};
  const p={x:0,z:-8};
  const ball={x:0,z:-8.3,y:2.5};
  for(const feet of [{x:2,z:-9},{x:0,z:-7.95}]) assert.ok(!canBlock(g,feet,p,ball,rim));
  const feet={x:0,z:-8.65};
  assert.ok(canBlock(g,feet,p,ball,rim));
  assert.ok(!canBlock(g,feet,p,{...ball,y:3.25},rim));
  assert.ok(!canBlock({...g,arms:0},feet,p,ball,rim));
});

test('contact slows a direct drive without moving an open ball handler',()=>{
  const p={x:0,z:-8};
  bodyContact(p,{x:0,z:-8.5},7.5,14);
  assert.ok(p.z>-8);
  const before={...p};
  bodyContact(p,{x:1.4,z:-8.5},7.5,14);
  assert.deepEqual(p,before);
});
