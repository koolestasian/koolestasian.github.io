// Coordinates are in the 1080 × 360 painting, independent of viewport or zoom.
(() => {
  const canvas = document.querySelector('.alpine canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const button = document.querySelector('.ride');
  const label = button.querySelector('span');
  const ink = '#1c173a', shell = '#ff677e', shade = '#ad305c', light = '#ffb597';
  const white = '#fffaff', ice = '#83efff';
  const {sin, cos, PI, abs, round} = Math;
  const clamp = t => Math.max(0, Math.min(1,t));
  const still = () => document.body.classList.contains('still');
  let night, time = 0, progress = 1, flight = 1, gust = 0, pose = 0;
  let visible = false, frame, previous, landing = 0, thanks = 0;

  function rect(color,x,y,w,h) {
    ctx.fillStyle = color;
    ctx.fillRect(round(x),round(y),w,h);
  }

  function line(color,width,...points) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i=0;i<points.length;i+=2) ctx.lineTo(round(points[i]),round(points[i+1]));
    ctx.stroke();
  }

  function shape(color,...points) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i=0;i<points.length;i+=2) ctx.lineTo(round(points[i]),round(points[i+1]));
    ctx.fill();
  }

  function star(x,y,size) {
    rect('#fff5bf',x-size,y,2*size+1,1);
    rect(white,x,y-size,1,2*size+1);
    rect(white,x-1,y-1,3,3);
  }

  // High zipped collar, charcoal vents and a blue mirrored lens under the hood.
  function helmet(glint) {
    shape(ink,-16,5,-18,-10,-14,-19,-7,-23,7,-23,14,-19,18,-12,16,6,10,11,-10,11);
    shape(shell,-14,5,-16,-10,-12,-18,-6,-21,6,-21,13,-17,16,-10,14,5,7,8,-9,8);
    line(light,2,-15,-9,-12,-17,-6,-20,5,-20);
    shape(ink,-14,-2,-14,-10,-10,-16,-5,-18,6,-18,12,-14,14,-8,13,2,6,7,-8,6);
    shape('#475071',-13,-8,-10,-14,-5,-17,5,-17,10,-14,13,-8);
    line('#80869e',1,-12,-10,-9,-14,-5,-16,3,-16);
    rect('#11162d',-10,-11,5,2);
    rect('#11162d',5,-11,5,2);
    shape('#2275bb',-13,-6,-9,-7,10,-7,13,-5,12,1,9,4,4,4,0,0,-4,4,-10,3,-13,0);
    shape('#13326b',-13,0,-10,-2,-8,0,-4,-3,0,-1,3,-4,7,0,11,-3,13,-1,10,3,5,3,0,-1,-5,3,-10,2);
    shape(ice,-11,-6,-7,-6,-10,1,-12,0);
    shape('#43cced',2,-6,6,-6,4,2,1,-1);
    line(white,1,-5,-6,-8,2);
    line('#8affff',1,10,-5,8,2);
    shape(shade,-13,3,-6,6,0,3,6,6,14,3,12,11,-9,11);
    shape(shell,-14,3,-7,6,0,4,9,7,14,4,11,9,2,12,-9,10);
    rect(ink,0,5,2,6);
    if (glint>0) star(-8,-4,glint);
  }

  function rider(scale,lean,tuck,air,wave) {
    ctx.save();
    ctx.scale(scale,scale);
    ctx.rotate(-.085 + .15*lean + .34*air);
    // The bindings turn with the board. Knees flex between ankles and hips.
    shape(ink,-50,-5,-45,-6,-37,-2,37,-2,46,-6,50,-5,46,2,35,5,-35,5,-46,2);
    line('#5cf4ee',2,-48,-4,-43,0,-35,2,36,2,44,-1,48,-4);
    rect('#ff708a',-30,1,14,2);
    const hip = -37 + 10*tuck;
    ctx.lineJoin = 'round';
    for (const side of [-1,1]) {
      const foot = 16*side, knee = side*(15+5*tuck)-5*lean-2;
      const leg = [8*side+4*lean,hip, knee,hip*.58,foot,-7];
      line(ink,16,...leg);
      line('#383654',12,...leg);
      line('#626480',3,8*side+4*lean-4,hip,knee-4,hip*.58,foot-4,-9);
      line('#22223f',3,knee-3,hip*.58+1,knee+5,hip*.58-1);
      rect(ink,foot-7,-11,14,11);
      rect(ink,foot-6+side*4,-6,13,6);
      rect('#8085a3',foot-6,-9,11,2);
      rect('#cbd7ef',foot-5,-5,10,2);
      rect(white,foot+side*8-2,-4,4,2);
    }
    ctx.translate(4*lean,hip);
    ctx.rotate(.32*lean-.16*air);
    for (const side of [-1,1]) {
      const lift = side===1 ? wave : 0;
      const elbow = side*(21+10*tuck+5*air);
      const hand = side*(21+20*tuck+13*air+8*lift);
      const y = 1-26*tuck-15*air-42*lift;
      const arm = [side*11,-25,elbow,-14-10*tuck-6*lift,hand,y];
      line(ink,15,...arm);
      line(shade,11,...arm);
      line(shell,8,side*11,-26,elbow-1,-15-10*tuck-6*lift,hand-1,y-1);
      line(light,2,side*12,-28,elbow-3,-17-10*tuck-6*lift);
      line(shade,2,elbow-4,-12-10*tuck-6*lift,elbow+2,-14-10*tuck-6*lift);
      rect(ink,hand-5,y-4,11,11);
      rect('#524a68',hand-4,y-3,7,3);
      rect(ink,hand-side*6-2,y-2,4,6);
    }
    shape(ink,-16,-27,-8,-33,10,-33,16,-26,18,1,11,5,-14,4,-18,0);
    shape(shade,-14,-26,-7,-31,9,-31,14,-26,16,0,10,3,-13,2,-16,-1);
    shape(shell,-14,-26,-6,-30,9,-29,12,-23,11,-10,15,-4,7,-1,-14,0,-12,-16);
    line(light,2,-14,-23,-11,-27,-7,-28);
    line('#dd405f',3,11,-20,9,-9,13,-6);
    line(ink,2,1,-29,0,-10,2,2);
    line(shade,2,-9,-11,-12,-4);
    line('#ed495f',1,-11,-4,-3,-6,-8,-2);
    line(light,1,4,-28,11,-25);
    line(ink,1,-7,-24,-6,-18);
    rect(ink,-7,-19,2,3);
    line(ink,1,5,-18,10,-19);
    rect(white,6,-16,4,2);
    ctx.translate(-lean*3,-37+3*tuck);
    ctx.rotate(-lean*.22);
    const blink = time%5;
    helmet(blink<.45 ? round(4*sin(PI*blink/.45)) : 0);
    ctx.restore();
  }

  // A pair of red cabins crosses the valley on the same sagging cable.
  function gondola() {
    const height = x => 54+.225*(x-355)+20*sin((x-355)/460*PI);
    const cable = [];
    for (let x=355;x<=815;x+=10) cable.push(x,height(x));
    line('#393357',1.5,...cable);
    line(ink,4,815,155,807,217);
    line(ink,4,815,155,822,217);
    line('#8a87aa',2,815,155,807,217);
    rect(ink,804,154,22,5);
    rect(white,806,153,17,2);
    for (let i=0;i<2;i++) {
      const t = (time/36 + .68 + i*.5)%1;
      const x = 355+460*t;
      ctx.save();
      ctx.translate(round(x),round(height(x)));
      ctx.globalAlpha = clamp((1-t)*16);
      ctx.rotate(.025*sin(time*2));
      rect(ink,-6,-2,13,4);
      line(ink,2,3,0,-2,7,-2,13);
      shape(ink,-17,14,-13,11,14,11,18,15,16,33,11,36,-11,36,-16,32);
      rect('#fd3341',-14,14,29,18);
      rect('#9e1c46',-12,32,25,2);
      rect('#ffac77',-13,14,24,2);
      rect('#fff8e8',-11,11,22,2);
      for (const col of [-13,-4,6]) {
        rect('#211932',col,17,8,10);
        rect(night ? '#feb16b' : '#699ee0',col+1,18,6,6);
        rect('#fff3c6',col+2,18,1,4);
      }
      rect(white,-3,29,7,2);
      rect('#ffcb80',-13,28,2,2);
      ctx.restore();
    }
  }

  // Cubic arcs turn across the fall line. The rider grows with proximity.
  const bends = [
    [986,218, 950,224, 738,244, 771,267],
    [771,267, 787,279, 903,271, 861,289],
    [861,289, 819,307, 718,326, 687,332]
  ];
  function track(p) {
    const index = Math.min(2, Math.floor(p*3));
    const u = p*3-index, v = 1-u;
    const b = bends[index];
    const point = i => v**3*b[i]+3*v*v*u*b[i+2]+3*v*u*u*b[i+4]+u**3*b[i+6];
    return [point(0),point(1)];
  }

  const powder = [];
  function spray(x,y,direction,count) {
    for (let i=0;i<count;i++) {
      const speed = 30 + Math.random()*95;
      powder.push({x,y,dx:direction*speed,dy:-Math.random()*100,age:0});
    }
  }
  function draw(dt) {
    night = document.documentElement.classList.contains('night');
    ctx.clearRect(0,0,1080,360);
    gondola();
    const [x,y] = track(progress);
    const scale = .45+.79*progress;
    const air = 4*flight*(1-flight);
    const riding = progress<1;
    const turn = sin(PI*progress*3);
    const lean = -turn + .15*clamp((progress-.9)*10);
    const tuck = .11+.66*clamp((1-progress)*10)*(.65+.35*abs(turn))+.18*air+.36*landing;
    const trail = [];
    for (let i=0;i<progress;i+=.009) trail.push(...track(i));
    if (trail.length) {
      line(night?'#4245969c':'#976eb681',2,...trail,x,y);
      ctx.save();
      ctx.translate(0,2);
      line(night?'#bbcfff9e':'#fffaeacc',1,...trail,x,y);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(scale,scale);
    shape(night?'#172362aa':'#69479580',-48,4,42,-5,83,-2,53,4,-33,8);
    ctx.restore();
    if (riding && !air && dt) spray(x,y,turn>0?1:-1,4);
    ctx.save();
    ctx.translate(x,y-62*air);
    const greeting = thanks ? .9 : time%10;
    const wave = riding || air || still() || greeting>1.7 ? 0 :
      clamp(2*sin(PI*greeting/1.7))*(.9+.1*cos(time*15));
    rider(scale,lean,tuck,air,wave);
    if (thanks) {
      // Echo the little heart the robot sends from the Seattle overlook.
      ctx.translate(39*scale,-100*scale-10*(2-thanks));
      shape(ink,-10,-6,-7,-9,-2,-9,0,-6,3,-9,7,-9,10,-6,10,-1,0,9,-10,-1);
      shape(shell,-8,-5,-6,-7,-3,-7,0,-3,4,-7,6,-7,8,-5,8,-2,0,6,-8,-2);
      rect(white,-6,-5,3,2);
    }
    ctx.restore();
    for (let i=powder.length-1;i>=0;i--) {
      const flake = powder[i];
      flake.age += dt;
      flake.x += flake.dx*dt;
      flake.dy += 300*dt;
      flake.y += flake.dy*dt;
      if (flake.age>.55) { powder.splice(i,1); continue; }
      ctx.globalAlpha = 1-flake.age/.55;
      rect(i%2?white:ice,flake.x,flake.y,2+i%4,2+i%3);
    }
    for (let i=0;i<88;i++) {
      const fx = 370+((i*131 + sin(time*.68+i)*14 + time*6 + gust)%725+725)%725;
      const fy = (i*91 + time*(9+i%8*2))%360;
      ctx.globalAlpha = .4+.35*sin(time*1.4+i);
      const size = 1+i%3;
      rect(white,fx,fy,size,size);
    }
    ctx.globalAlpha = 1;
  }

  function updateLabel() {
    const names = button.dataset;
    label.textContent = still() ? names.pose : progress < 1 ? names.jump : names.ride;
  }

  function tick(now) {
    frame = 0;
    if (!visible || still() || document.hidden) return;
    const dt = Math.min(.066,(now-previous)/1000);
    if (dt>=1/36) {
      previous=now;
      time+=dt;
      thanks=Math.max(0,thanks-dt);
      const landed = flight < 1 && flight+dt/.86 >= 1;
      landing = landed ? 1 : clamp(landing-dt*4);
      flight = clamp(flight+dt/.86);
      if (progress<1) {
        progress = clamp(progress+dt/5.2);
        if (progress===1) {
          spray(...track(1),1,75);
          updateLabel();
        }
      }
      if (landed) spray(...track(progress),1,55);
      draw(dt);
    }
    frame=requestAnimationFrame(tick);
  }

  function sync() {
    updateLabel();
    cancelAnimationFrame(frame);
    if (!visible || document.hidden) return;
    draw(0);
    previous=performance.now();
    if (!still()) frame=requestAnimationFrame(tick);
  }

  function ride() {
    landing=0;
    if (still()) {
      powder.length=0;
      pose=(pose+1)%3;
      progress=[1,.28,.68][pose];
      flight=pose===2 ? .5 : 1;
    } else if (progress===1) {
      progress=0;
      flight=1;
      powder.length=0;
    } else if (flight===1) {
      flight=0;
      spray(...track(progress),1,28);
    }
    sync();
  }

  button.hidden=false;
  button.onclick=ride;
  canvas.onclick=ride;
  canvas.onpointermove=e=>{ if (!still()) gust+=Math.max(-6,Math.min(6,e.movementX*.16)); };
  const contact = document.querySelector('#contact');
  new MutationObserver(()=>{
    thanks=contact.classList.contains('sent') ? 2 : 0;
    sync();
  }).observe(contact,{attributes:true,attributeFilter:['class']});
  new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting;
    sync();
  }).observe(canvas);
  const changes = new MutationObserver(sync);
  for (const el of [document.documentElement,document.body]) {
    changes.observe(el,{attributes:true,attributeFilter:['class']});
  }
  document.addEventListener('visibilitychange',sync);
})();
