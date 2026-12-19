import * as THREE from 'three';

const vec = (x=0,y=0,z=0) => new THREE.Vector3(x,y,z);
const up = vec(0,1,0);
const mat = color => new THREE.MeshStandardMaterial({color, roughness:.79});
const skin = mat(0x995032), hair = mat(0x171218), navy = mat(0x10244b);
const blue = mat(0x144caa), white = mat(0xf6f7ef), gold = mat(0xffaa22);
const sphere = new THREE.SphereGeometry(1,20,14);
function mesh(parent, geometry, material, x=0,y=0,z=0) {
  const m = new THREE.Mesh(geometry,material);
  m.position.set(x,y,z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
function oval(parent,material,x,y,z,w,h,d) {
  const m = mesh(parent,sphere,material,x,y,z);
  m.scale.set(w,h,d);
  return m;
}

// Elliptical cross sections [height, half width, half depth, forward offset].
function form(parent,material,rows) {
  const p=[], uv=[], indices=[], n=32;
  rows.forEach(([y,w,d,z=0],j)=>{
    for(let i=0;i<=n;i++){
      const a = (i/n-.5)*2*Math.PI;
      p.push(w*Math.sin(a),y,z+d*Math.cos(a));
      uv.push(i/n,(y-rows[0][0])/(rows.at(-1)[0]-rows[0][0]));
      const k=j*(n+1)+i;
      if(i && j) indices.push(k-n-2,k-n-1,k,k-n-2,k,k-1);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return mesh(parent,g,material);
}

function jersey() {
  const c=document.createElement('canvas');
  c.width=1024; c.height=512;
  const g=c.getContext('2d');
  g.fillStyle='#1247a4'; g.fillRect(0,0,1024,512);
  for(const x of [256,768]){
    g.fillStyle='#0b2150'; g.fillRect(x-40,0,80,512);
    g.fillStyle='#ffb321'; g.fillRect(x-40,0,9,512); g.fillRect(x+31,0,9,512);
  }
  g.textAlign='center'; g.fillStyle='white';
  g.font='bold 46px Arial'; g.fillText('O R E',512,131);
  g.font='900 238px Arial'; g.lineWidth=10; g.strokeStyle='#081b42';
  g.strokeText('07',512,352); g.fillText('07',512,352);
  // The front of the shirt wraps across the UV seam.
  for(const x of [0,1024]){
    g.font='bold 38px Arial'; g.fillText('O R E',x,160);
    g.font='900 145px Arial'; g.strokeText('07',x,300); g.fillText('07',x,300);
  }
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({map,side:THREE.DoubleSide});
}

function shoe(parent,s) {
  const foot=new THREE.Group(); parent.add(foot);
  foot.rotation.y=-s*.1;
  form(foot,navy,[[0,0,0],[.004,.061,.145,-.052],[.024,.066,.15,-.052],[.028,0,0]]);
  form(foot,white,[[.02,.066,.15,-.052],[.044,.068,.15,-.053],[.076,.064,.141,-.048],[.09,.061,.104,-.02],[.142,.058,.071,.012],[.144,0,0]]);
  oval(foot,blue,0,.072,.061,.061,.046,.036);
  for(let i=0;i<4;i++) oval(foot,navy,0,.093+i*.01,-.11+i*.018,.041,.005,.006);
  oval(foot,gold,0,.12,.077,.034,.014,.009);
  return foot;
}

// Place an elbow or knee at the intersection of two fixed-length segments.
function bend(a,b,pole,l1,l2){
  const axis=b.clone().sub(a);
  const d=Math.max(.001,axis.length()); axis.normalize();
  const x=(d*d+l1*l1-l2*l2)/(2*d);
  pole.addScaledVector(axis,-pole.dot(axis)).normalize();
  return a.clone().addScaledVector(axis,x).addScaledVector(pole,Math.sqrt(Math.max(0,l1*l1-x*x)));
}
function align(part,a,b){
  const axis=b.clone().sub(a);
  part.position.copy(a);
  part.scale.y=axis.length();
  part.quaternion.setFromUnitVectors(up,axis.normalize());
}

export function athlete(){
  const root=new THREE.Group(), body=new THREE.Group();
  root.add(body);
  form(body,jersey(),[[-.05,.183,.135],[.018,.19,.14],[.06,.169,.122],[.19,.164,.118],[.32,.206,.139,-.009],[.42,.228,.144,-.016],[.494,.217,.118],[.535,.12,.09],[.54,.08,.07]]);
  oval(body,blue,0,-.052,0,.194,.135,.137);
  oval(body,gold,0,.004,0,.193,.025,.143);
  oval(body,skin,0,.575,0,.082,.126,.083);
  oval(body,gold,0,.528,0,.117,.021,.104);
  const head=new THREE.Group(); body.add(head); head.position.set(0,.70,-.034);
  form(head,skin,[[-.13,.01,.02,-.06],[-.11,.064,.083,-.041],[-.052,.095,.11,-.018],[.042,.106,.12],[.108,.092,.104],[.147,0,0]]);
  oval(head,skin,0,-.028,-.131,.019,.029,.022);
  oval(head,mat(0x632f25),0,-.072,-.125,.033,.005,.007);
  oval(head,hair,0,.063,.023,.114,.119,.122);
  // Draw the curls as a batch, including in the shadow pass.
  const curls = new THREE.InstancedMesh(new THREE.SphereGeometry(1,10,8), hair, 44);
  const curl = new THREE.Matrix4();
  for (let i = 0; i < curls.count; i++) {
    const a = i * 2.4, r = Math.sqrt(i / curls.count);
    curl.makeScale(.032, .035, .032);
    curl.setPosition(.095*r*Math.cos(a), .084+.078*Math.sqrt(1-r*r), .015+.101*r*Math.sin(a));
    curls.setMatrixAt(i, curl);
  }
  curls.castShadow = curls.receiveShadow = true;
  head.add(curls);
  oval(head,white,0,.069,.006,.119,.028,.138);
  const limbs=[-1,1].map(s=>{
    oval(head,skin,.103*s,-.018,.005,.019,.031,.022);
    oval(head,white,.042*s,.002,-.117,.015,.006,.006);
    oval(head,hair,.042*s,.002,-.122,.006,.006,.004);
    oval(head,hair,.042*s,.021,-.117,.022,.005,.006).rotation.z=.14*s;
    const thigh=form(root,skin,[[0,.092,.1],[.52,.098,.105],[.84,.068,.075],[1,.061,.063]]);
    form(thigh,blue,[[.01,.105,.13],[.36,.116,.133],[.67,.113,.117],[.71,.11,.117]]);
    form(thigh,gold,[[.65,.115,.12],[.69,.114,.12]]);
    form(thigh,navy,[[.69,.114,.12],[.74,.115,.121],[.745,0,0]]);
    const knee=oval(root,skin,0,0,0,.064,.071,.069);
    const shin=form(root,skin,[[0,.058,.062],[.27,.066,.076,-.012],[.5,.055,.064,-.01],[.86,.036,.041],[1,.038,.042]]);
    form(shin,white,[[.52,.059,.069,-.01],[.61,.055,.065,-.008],[.88,.044,.048],[1,.043,.045]]);
    form(shin,blue,[[.55,.061,.071,-.01],[.59,.06,.069,-.008]]);
    const foot=shoe(root,s);
    const upper=form(root,skin,[[0,.074,.08],[.24,.08,.079],[.58,.067,.068],[1,.046,.05]]);
    oval(upper,skin,0,0,0,.081,.21,.086);
    const elbow=oval(root,skin,0,0,0,.05,.051,.05);
    const lower=form(root,skin,[[0,.048,.048],[.24,.056,.054],[.66,.041,.041],[1,.029,.031]]);
    if(s===1) form(lower,white,[[.72,.043,.043],[.89,.038,.039]]);
    const hand=new THREE.Group();root.add(hand);
    oval(hand,skin,0,.044,0,.044,.066,.024);
    for(let i=-2;i<=2;i++){
      const finger=oval(hand,skin,i*.019,i===-2?.071:.113,0,.01,.048-.006*Math.abs(i),.011);
      finger.rotation.z=-i*.13;
    }
    return {s,thigh,knee,shin,foot,upper,elbow,lower,hand};
  });
  // The gait and dribble can blend into a planted shooting stance. With
  // no gait supplied this also drives the original fixed-spot mode.
  function pose(load, lift, follow, jump, motion, movement = 0, dribbling = false, action = null) {
    const run = (motion?.speed ?? 0) * movement;
    const phase = motion?.stride ?? 0;
    const step = Math.cos(phase);
    const sway = .024 * run * step;
    const dip = run * (.087 - .032 * Math.cos(2 * phase));
    const turn = (motion?.turn ?? 0) * movement;
    const bob = motion ? .012 * Math.sin(3 * motion.time) * movement : 0;
    body.position.set(sway, 1.013 - .195 * load + jump - dip + bob, .135 * load);
    body.rotation.set(-.07 - .22 * load + .11 * lift - .21 * run, -.16 * run * step, .22 * turn);
    const sideSign = action?.side ?? 1;
    const hook = action?.kind === 'hook';
    const fade = action?.kind === 'fade';
    const dunk = action?.kind === 'dunk';
    const single = hook || ['euro','layup','floater'].includes(action?.kind);
    if (action) {
      if (hook) body.rotation.y += sideSign * 1.06 * action.prep;
      if (fade) body.rotation.x += .29 * action.knee;
      body.rotation.z -= action.cut * .32;
      if (dunk) body.rotation.x -= .12 * action.rise;
    }
    head.rotation.set(-body.rotation.x + .16, -body.rotation.y + .24 * turn, -.4 * body.rotation.z);

    const center = vec(.09 + .105 * (1-lift), 1.19 - .17 * load + .99 * lift + jump, -.365 + .095 * lift);
    if (single || dunk) {
      const high = action.rise;
      const offset = hook ? .61 - .27*high : dunk ? 0 : .265;
      const depth = hook ? -.08 : dunk ? -.4 : -.46;
      const level = (dunk ? 2.22 : hook ? 2.13 : 2.065) + jump;
      if (hook) center.lerp(vec(.43*sideSign,1.17+jump,.085),action.prep);
      if (action.kind === 'euro') center.x = center.x*(1-action.prep) + .58*action.cut;
      center.lerp(vec(sideSign*offset, level, depth),high);
    }
    if (fade) center.z += .24*action.knee;
    const beat = motion?.beat ?? 0;
    const bounce = 4 * Math.min(beat, 1 - beat) ** 2;
    const side = motion ? THREE.MathUtils.lerp(motion.hand, motion.nextHand, THREE.MathUtils.smoothstep(beat,.12,.88)) : 1;
    const top = .985 - .15 * run + bob;
    if (dribbling) {
      const reach = .4 + .075 * run;
      const forward = -.29 - .19 * run - .16 * (1 - Math.abs(side));
      center.lerp(vec(side * reach, top - bounce * (top - .13), forward), movement);
    }

    for (const {s,thigh,knee,shin,foot,upper,elbow,lower,hand} of limbs) {
      // While planted, each shoe travels backwards in local coordinates
      // at the player's ground speed. Recover in the air with a smooth
      // cubic that matches this velocity at toe-off and heel strike.
      const cycle = (phase / (Math.PI * 2) + (s > 0 ? .75 : .25)) % 1;
      const contact = .224 - .096 * run;
      const recovery = THREE.MathUtils.clamp((cycle - contact) / (1 - 2*contact),0,1);
      const swing = Math.sin(Math.PI * recovery);
      const travel = (cycle - recovery * recovery * (3 - 2*recovery)) * (motion?.strideLength ?? 0) * movement;
      const toe = swing * run * (1 - recovery);
      foot.rotation.set(-.85 * jump - toe, -s * (.1 - .075 * run), 0);
      foot.position.set(
        s * (.192 - .04 * jump - .092 * run),
        jump + run * swing * (.26 + .13 * Math.cos(Math.PI * recovery)),
        travel - s * .065 * (1 - run) + .08 * jump,
      );
      if (action) {
        const lead = s === sideSign;
        const stepping = lead ? action.first : action.second;
        foot.position.y += .155*stepping;
        foot.position.z -= .24*stepping;
        if (action.kind === 'euro') foot.position.x += s*.17*stepping;
        if (single && lead) {
          foot.position.y += .34*action.knee;
          foot.position.z -= .21*action.knee;
        }
        if (fade) foot.position.z -= s*.235*action.knee;
        if (dunk) {
          foot.position.z += .27*action.knee;
          foot.position.y += .19*action.knee;
        }
      }
      const ankle = vec(0,.1,0).applyQuaternion(foot.quaternion).add(foot.position);
      const hip = body.position.clone().add(vec(.095*s,0,0));
      const k = bend(hip,ankle,vec(s*.2,0,-1),.464,.464);
      knee.position.copy(k);
      align(thigh,hip,k);
      align(shin,k,ankle);

      const shoulder = vec(.225*s,.462,0).applyQuaternion(body.quaternion).add(body.position);
      const wrist = center.clone().add(s===1 ? vec(.066,-.094,.111) : vec(-.143,-.034,.065));
      wrist.lerp(vec(s === 1 ? .153 : -.24,2.055+jump-(s<0?.19:0),-.335),follow);
      if (single) {
        if (s === sideSign) {
          const grip = center.clone().add(vec(.045*s,-.097,.065));
          grip.z -= action.finish*.12;
          grip.y -= action.finish*.07;
          wrist.lerp(grip,action.prep);
        } else {
          // Shield the ball with the opposite shoulder and forearm.
          wrist.lerp(vec(s*.28,1.34+jump,-.46),action.prep);
        }
      } else if (dunk) {
        wrist.lerp(center.clone().add(vec(s*.115,-.08,.045)),action.prep);
      }
      if (fade) wrist.z += .2*action.knee;
      const ballSide = beat < .5 ? motion?.hand : motion?.nextHand;
      const onBall = dribbling && s === ballSide;
      const armSwing = s * step * run;
      const arm = vec(s * (.304 + .044 * run), .91 + .085 * run - .14 * armSwing + bob, -.24 + .295 * armSwing);
      if (onBall) arm.set(s * (.4 + .075 * run - .06 * bounce), top + .116 - .215 * bounce, -.21 - .19 * run);
      wrist.lerp(arm, movement);
      // Direct the free elbow behind the torso rather than through it.
      const pole = vec(.28*s,-1,-.6).lerp(vec(.35*s,-.45,1),movement);
      if (action) {
        const reach = wrist.clone().sub(shoulder);
        if (reach.length() > .624) wrist.copy(shoulder).add(reach.setLength(.624));
      }
      const e = bend(shoulder,wrist,pole,.332,.292);
      elbow.position.copy(e);
      align(upper,shoulder,e);
      align(lower,e,wrist);
      hand.position.copy(wrist);
      const curl = onBall ? -1.57 - .38 * bounce : -2.27 - .43 * armSwing;
      hand.rotation.set(THREE.MathUtils.lerp(-.48 - (s===1 ? 1.64 * follow : 0), curl, movement),
        -.7 * s * (1 - movement), .34 * s * (1-follow) * (1-movement));
      if (single || dunk) {
        const flick = dunk || s === sideSign ? action.finish : 0;
        hand.rotation.x = THREE.MathUtils.lerp(hand.rotation.x,-.7-1.6*flick,action.prep);
      }
    }
    return center.applyQuaternion(root.quaternion).add(root.position);
  }
  return {root,pose};
}
