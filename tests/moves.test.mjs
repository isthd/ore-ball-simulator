import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseMove, planMove, movePose } from '../moves.js';
const rim = { x:0, z:-12.3 };
const make = (d,x=0) => ({position:{x,z:rim.z+d}});
const pose = (plan,root,t,hold=.7) => movePose(plan,hold,t,root,7.5,14);

test('direction and range select the intended shot at the boundaries',()=>{
  for(const [d,x,z,name] of [[2.3,0,-1,'dunk'],[4,0,-1,'layup'],[6,0,-1,'floater'],
    [6.1,0,-1,'jump'],[5,-1,-1,'euro'],[4.5,1,0,'hook'],[7,0,1,'fade'],[2,0,0,'jump']]){
    assert.equal(chooseMove(d,x,z),name);
  }
});

test('Euro steps mirror the cut and return to the floor',()=>{
  for(const x of [-1,1]){
    const root=make(4);
    const plan=planMove(root,rim,{x,z:-1});
    pose(plan,root,0,.31);
    assert.ok(x*root.position.x>.4);
    pose(plan,root,0);
    assert.ok(x*root.position.x<-.3);
    assert.ok(pose(plan,root,plan.release).jump>.45);
    assert.ok(pose(plan,root,plan.landing).jump<1e-8);
  }
});

test('a dunk clears rim height and a fadeaway creates separation',()=>{
  const root=make(2);
  const dunk=planMove(root,rim,{x:0,z:-1});
  const apex=pose(dunk,root,dunk.release);
  assert.ok(apex.jump+2.22>3.17);
  assert.ok(Math.abs(root.position.z-.4-rim.z)<1e-6);
  const fade=planMove(root,rim,{x:0,z:1});
  pose(fade,root,fade.landing);
  assert.ok(root.position.z-fade.z>.8);
});

test('moves stay inside sidelines and baselines, including repeated sampling',()=>{
  for(const x of [-1,1]){
    const root=make(.2,x*7.06);
    const plan=planMove(root,rim,{x,z:1});
    for(let i=0;i<=120;i++){
      pose(plan,root,i/120);
      assert.ok(Math.abs(root.position.x)<=7.06 && Math.abs(root.position.z)<=13.56);
    }
  }
});
