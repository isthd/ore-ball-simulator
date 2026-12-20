// Court coordinates in metres. The defender sees movement, not the selected move.
const settings = {
  easy:   { speed: 3.35, reaction: 6, gap: .83, reach: .52 },
  normal: { speed: 4.1, reaction: 9, gap: .72, reach: .61 },
  hard:   { speed: 4.8, reaction: 12, gap: .63, reach: .68 },
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function guardState(level) {
  return { ...settings[level], jump: 0, arms: 0, airTime: 0, commit: 0, lunged: false };
}

// Resolve contact before drawing the dribble. Tangential motion is untouched,
// so the ball handler can get around a defender or slowly back them down.
export function bodyContact(p, feet, hw, hl) {
  const dx = p.x - feet.x, dz = p.z - feet.z;
  const dist = Math.hypot(dx, dz);
  if (dist >= .66) return;
  const overlap = (.66 - dist) * .68;
  p.x = clamp(p.x + overlap * dx / (dist || 1), -hw+.44, hw-.44);
  p.z = clamp(p.z + overlap * dz / (dist || 1), -hl+.44, hl-.44);
}

export function defend(g, feet, velocity, player, rim, attempt, dt, hw, hl) {
  const dx = rim.x-player.x, dz = rim.z-player.z;
  const length = Math.hypot(dx,dz) || 1;
  const holding = attempt.phase === 'hold';
  const rising = attempt.phase === 'jump';
  if (!holding) g.lunged = false;
  if (holding && !g.lunged) {
    // A large first step draws a committed slide. The second step can
    // change direction before the defender plants and recovers.
    const {x,z,angle} = attempt.plan;
    const side = (player.x-x)*Math.cos(angle) - (player.z-z)*Math.sin(angle);
    if (Math.abs(side) > .14) {
      g.lunged = true;
      g.commit = .65;
      g.tx = player.x + dx / length * .82 + Math.sign(side)*.72*Math.cos(angle);
      g.tz = player.z + dz / length * .82 - Math.sign(side)*.72*Math.sin(angle);
    }
  }
  if (rising && !g.airTime && Math.hypot(feet.x-player.x,feet.z-player.z) < 1.9) {
    g.airTime = .66;
  }
  g.airTime = Math.max(0,g.airTime-dt);
  g.commit = Math.max(0,g.commit-dt);
  g.jump = 4.905*g.airTime*(.66-g.airTime);
  const raised = g.airTime > 0 ? 1 : holding ? .38 : 0;
  g.arms += (raised-g.arms)*(1-Math.exp(-16*dt));

  const gap = holding ? g.gap : Math.min(1.15, length*.7);
  const tx = g.commit ? g.tx : player.x + dx/length*gap;
  const tz = g.commit ? g.tz : player.z + dz/length*gap;
  // Resist a head-on drive instead of retreating at full running speed.
  const pressing = attempt.phase === 'ready' && Math.hypot(feet.x-player.x,feet.z-player.z) < .9
    && (feet.x-player.x)*dx + (feet.z-player.z)*dz > 0;
  const speed = pressing ? 2.05 : g.speed;
  const scale = Math.min(g.reaction,speed/(Math.hypot(tx-feet.x,tz-feet.z)||1));
  const weight = 1-Math.exp(-g.reaction*dt);
  if (g.airTime) {
    velocity.x = velocity.z = 0;
  } else {
    velocity.x += ((tx-feet.x)*scale-velocity.x)*weight;
    velocity.z += ((tz-feet.z)*scale-velocity.z)*weight;
    feet.x += velocity.x*dt;
    feet.z += velocity.z*dt;
  }

  const dist = Math.hypot(feet.x-player.x,feet.z-player.z);
  if (dist < .62 && holding && g.commit) {
    // Give ground down the lane on contact while shuffling sideways.
    const along = ((feet.x-player.x)*dx + (feet.z-player.z)*dz)/length;
    const push = Math.sqrt(Math.max(0, .62**2 - dist**2 + along**2)) - along;
    feet.x += push*dx/length;
    feet.z += push*dz/length;
  } else if (dist < .62 && !g.airTime) {
    feet.x = player.x + .62*(dist ? (feet.x-player.x)/dist : dx/length);
    feet.z = player.z + .62*(dist ? (feet.z-player.z)/dist : dz/length);
    velocity.x = velocity.z = 0;
  }
  feet.x = clamp(feet.x,-hw+.14,hw-.14);
  feet.z = clamp(feet.z,-hl+.14,hl-.14);
}

// Test the release point against the raised hands, excluding a trailing
// defender and shots released above the fingertips.
export function canBlock(g, feet, player, ball, rim) {
  const x = feet.x-player.x, z = feet.z-player.z;
  if (x*(rim.x-player.x)+z*(rim.z-player.z) <= 0) return false;
  return g.arms > .8 && ball.y <= 2.22+g.jump &&
    Math.hypot(feet.x-ball.x,feet.z-ball.z) <= g.reach;
}
