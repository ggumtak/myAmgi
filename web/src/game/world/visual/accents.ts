import { centerOf, type Frame } from '../paths';
import { clamp } from '../placement';

const tau = Math.PI * 2;

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, tint='#fff6bd') {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = i*tau/8;
    const length = i % 2 ? r*.319 : r;
    ctx.lineTo(x+Math.cos(a)*length, y+Math.sin(a)*length*1.28);
  }
  ctx.closePath();
  ctx.fillStyle = tint;
  ctx.strokeStyle = '#df8318';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fill();
}

function heart(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(scale,scale);
  ctx.rotate(.22);
  ctx.fillStyle = '#ff7180';
  ctx.strokeStyle = '#fff2d5';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0,20);
  ctx.bezierCurveTo(-42,-4,-11,-30,0,-12);
  ctx.bezierCurveTo(12,-30,42,-4,0,20);
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

function bubble(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x,y,r,0,tau);
  ctx.fillStyle='#7adcf87d';
  ctx.fill();
  ctx.strokeStyle='#e6fffc';
  ctx.lineWidth=2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x-r*.32,y-r*.36,r*.23,0,tau);
  ctx.fillStyle='#ffffec';
  ctx.fill();
}

export function bookLight() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const glow = ctx.createRadialGradient(64,64,0,64,64,62);
  glow.addColorStop(0,'rgba(255,251,192,.91)');
  glow.addColorStop(1,'rgba(255,169,26,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0,0,128,128);
  return canvas;
}

function stamp(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(.32);
  ctx.fillStyle='#ffe8be';
  ctx.strokeStyle='#ae3927';
  ctx.lineWidth=r*.085;
  ctx.beginPath();
  ctx.arc(0,0,r,0,tau);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle='#c74530';
  for(const [dx,dy,size] of [[0,.21,.392],[-.461,-.179,.183],[0,-.457,.194],[.457,-.174,.185]]) {
    ctx.beginPath();
    ctx.arc(dx*r,dy*r,size*r,0,tau);
    ctx.fill();
  }
  ctx.restore();
}

export function accents(ctx: CanvasRenderingContext2D, frame: Frame, gleam: HTMLCanvasElement) {
  const { display, time:t, objects, focus, trail, actors }=frame;
  const { motion, room }=display;
  ctx.save();
  ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);
  ctx.scale(ctx.canvas.width/960,ctx.canvas.height/720);
  if (room.light===1 && !display.portrait) {
    const day=ctx.createLinearGradient(0,60,800,695);
    day.addColorStop(0,'#fff6ad36');
    day.addColorStop(.58,'#ffeacf11');
    day.addColorStop(1,'#ffbd7031');
    ctx.fillStyle=day;
    ctx.fillRect(0,0,960,720);
    ctx.save();
    ctx.globalCompositeOperation='screen';
    const sun=ctx.createLinearGradient(300,80,521,488);
    sun.addColorStop(0,'#fff5c023');
    sun.addColorStop(1,'#fffbe900');
    ctx.fillStyle=sun;
    for (const edge of [182,330,484]) {
      ctx.beginPath();
      ctx.moveTo(edge,90); ctx.lineTo(edge+96,90);
      ctx.lineTo(edge+486,606); ctx.lineTo(edge+211,606);
      ctx.fill();
    }
    ctx.restore();
  }
  if (room.light===2 && !display.portrait) {
    const sunset=ctx.createLinearGradient(40,0,720,720);
    sunset.addColorStop(0,'#ff9a3e86');
    sunset.addColorStop(.7,'#ff73402e');
    sunset.addColorStop(1,'#a2405338');
    ctx.fillStyle=sunset;
    ctx.fillRect(0,0,960,720);
  }
  const lamp=objects.find(p=>p.id==='m03');
  if (lamp) {
    ctx.globalCompositeOperation='screen';
    const glow=motion?.reaction==='r1'?.33*Math.sin(t*Math.PI):0;
    ctx.globalAlpha=(frame.night ? .61:.27)+glow;
    ctx.drawImage(gleam,lamp.u*960-203,lamp.v*720-315-lamp.lift*240,406,430);
    ctx.globalAlpha=1;
    ctx.globalCompositeOperation='source-over';
  }
  if (trail.length) {
    ctx.beginPath();
    for (const {u,v} of trail) ctx.lineTo(u*960,v*720+13);
    ctx.strokeStyle='#fffae1';
    ctx.lineWidth=7;
    ctx.setLineDash([9,15]);
    ctx.lineCap='round';
    ctx.stroke();
    ctx.setLineDash([]);
    if (frame.stamped && motion?.page) {
      const cell=motion.page.board.stamp;
      stamp(ctx,960*(.166+.221*(cell%4)),720*(.611+Math.floor(cell/4)*.151),27);
    }
  }
  const actor=actors[focus];
  const amp=clamp(4*Math.min(t,1-t));
  if (actor && motion && amp) {
    const x=actor.u*960;
    const side=actor.span*960;
    const y=centerOf(actor)*720;
    ctx.globalAlpha=amp;
    if (motion.clip==='p1') {
      heart(ctx,x+side*.315,y-side*(.219+.197*t),amp*(.91+side/1520));
    }
    if (motion.target) {
      const pane=motion.target==='window';
      for (let i=0;i<5;i++) {
        const px=(pane?200:651)+51*i+Math.sin(7*t+i)*11;
        const py=(pane?175:237)+62*Math.cos(1.54*i)-54*t;
        sparkle(ctx,px,py,(10+6*Math.sin(9*t+2*i))*amp);
      }
    }
    if (motion.reaction==='r0' && motion.partner!==undefined) {
      const other=actors[motion.partner];
      if (other) {
        const d=.5-.5*Math.cos(Math.PI*t);
        heart(ctx,x+(other.u*960-x)*d,y+(centerOf(other)*720-y)*d-113*amp,.86*amp);
      }
    } else if (motion.reaction==='r3' && t>.5) {
      const seal=objects.find(p=>p.id==='m00');
      if (seal) stamp(ctx,seal.u*960+47,seal.v*720+8,30*clamp((t-.5)*14));
    } else if (motion.clip==='p3' && !motion.reaction &&
        (actor.id==='dragon'||actor.id==='otter'||actor.id==='unicorn')) {
      for (let i=0;i<5;i++) {
        const p=clamp((t-.2-i*.064)/.47);
        if (!p || p===1) continue;
        const r=amp*Math.sin(Math.PI*p);
        const dir=actor.id==='dragon'?1:(i%2?1:-1);
        const dx=x+side*dir*(.066+p*(.41-.023*i));
        const dy=y+side*(.018-p*(.38-.05*i));
        if (actor.id==='dragon') heart(ctx,dx,dy,r*(1.12-.118*i));
        if (actor.id==='otter') bubble(ctx,dx,dy,r*(22-i*2));
        if (actor.id==='unicorn') sparkle(ctx,dx,dy-side*(.33-p*.41),r*18,
          ['#ffa4b4','#ffd88a','#fdffab','#a2ffdd','#abd0ff'][i]);
      }
    } else if (motion.clip==='p3') {
      for (let i=0;i<4;i++) {
        const a=(i>1?1:-1)*(.69+.61*(i%2)+.207*t);
        const d=side*(.367+.118*t);
        sparkle(ctx,x+Math.sin(a)*d,y-Math.cos(a)*d,(13+8*Math.sin(11*t+i))*amp);
      }
    }
    if (motion.reaction==='r8') {
      ctx.fillStyle='#fff9df';
      ctx.font='800 34px sans-serif';
      ctx.fillText('쿨쿨',x+side*.29,y-side*.16-36*t);
    }
  }
  ctx.globalAlpha=1;
  const book=objects.find(p=>p.id==='m09');
  if (book && display.ending!==undefined && !motion?.page) {
    const x=book.u*960, y=book.v*720;
    if (objects.some(o=>o.id==='m00')) stamp(ctx,x+48,y-29,17);
    sparkle(ctx,x+57,y-86,16);
    sparkle(ctx,x-82,y-32,9);
  }
  ctx.restore();
}
