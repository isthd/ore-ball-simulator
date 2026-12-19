// Choose at gather time. Directions refer to the screen, like the movement pad.
export const labels = {
  jump:'ジャンプシュート', fade:'フェイダウェイ', hook:'フックシュート',
  euro:'ユーロステップ', layup:'レイアップ', dunk:'ダンク', floater:'フローター',
};

export function chooseMove(distance, x, z) {
  if (z > .25) return 'fade';
  if (z < -.25) {
    if (Math.abs(x) > .25 && distance <= 5) return 'euro';
    if (distance <= 2.3) return 'dunk';
    if (distance <= 4) return 'layup';
    if (distance <= 6) return 'floater';
  }
  if (Math.abs(x) > .25 && distance <= 4.5) return 'hook';
  return 'jump';
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ease = (t, a, b) => {
  const f = clamp((t-a)/(b-a), 0, 1);
  return f*f*(3-2*f);
};

export function planMove(root, rim, input) {
  const { x, z } = root.position;
  const d = Math.hypot(x-rim.x,z-rim.z);
  const kind = chooseMove(d,input.x,input.z);
  const side = Math.abs(input.x) > .25 ? Math.sign(input.x) : x < 0 ? -1 : 1;
  const angle = Math.atan2(x-rim.x,z-rim.z);
  const travel = {jump:0, fade:-.84, hook:.38, euro:1.88, layup:1.64, dunk:d-.4, floater:1.05};
  const drive = kind === 'dunk' ? travel.dunk : Math.min(travel[kind],Math.max(0,d-.94));
  const height = {jump:.332, fade:.39, hook:.44, euro:.53, layup:.56, dunk:1.04, floater:.39}[kind];
  const air = Math.sqrt(8*height/9.81);
  const takeoff = .13;
  return { kind, side, x, z, drive, angle, air, takeoff, landing:takeoff+air,
    release:takeoff + air * (kind === 'dunk' ? .51 : .44) };
}

// The first two contacts happen during the meter, the last part of the
// drive runs during flight. Displacement is absolute to avoid frame drift.
export function movePose(plan, held, t, root, halfWidth, halfLength) {
  const { kind, side, angle, drive, takeoff, air, landing } = plan;
  const first = ease(held+t,0,.31);
  const second = ease(held+t,.31,.65);
  const inAir = clamp((t-takeoff)/air,0,1);
  const jump = 4.905 * air * air * inAir * (1-inAir);
  const plant = .5*(first+second);
  const rise = ease(t,.03,plan.release);
  const recover = 1-ease(t,landing,landing+.32);
  const prep = ease(held+t,0,.27) * recover;
  const cut = kind === 'euro' ? .54*side*(first-1.72*second) : 0;
  const forward = kind === 'fade' ? drive*inAir :
    kind === 'dunk' ? drive*(.62*plant+.38*rise) :
    drive*(.74*plant+.26*inAir);
  if (t <= landing) {
    root.position.x = clamp(plan.x + cut*Math.cos(angle) - forward*Math.sin(angle), -halfWidth+.44, halfWidth-.44);
    root.position.z = clamp(plan.z - cut*Math.sin(angle) - forward*Math.cos(angle), -halfLength+.44, halfLength-.44);
  }
  const stepping = kind !== 'fade' && kind !== 'jump';
  const knee = Math.sin(Math.PI*inAir);
  return {
    kind, side, jump, prep, cut, rise:rise*recover, knee,
    first:stepping ? Math.sin(Math.PI*first) : 0,
    second:stepping ? Math.sin(Math.PI*second) : 0,
    finish:ease(t,plan.release,plan.release+.14)*recover,
  };
}
