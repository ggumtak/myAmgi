import type { Frame } from '../paths';
import { clamp, lampAt, screen } from '../placement';

const tau = Math.PI * 2;

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = i*tau/8;
    const length = i % 2 ? r*.319 : r;
    ctx.lineTo(x+Math.cos(a)*length, y+Math.sin(a)*length*1.28);
  }
  ctx.closePath();
  ctx.fillStyle = '#fff6bd';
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

export function accents(ctx: CanvasRenderingContext2D, frame: Frame, gleam: HTMLCanvasElement) {
  const { clip, time } = frame;
  ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);
  ctx.save();
  const k = ctx.canvas.width/600;
  ctx.scale(k,k);
  if (frame.stand.z > .1) {
    for (const side of [-1,1] as const) {
      const spot = lampAt(side);
      const { u,v } = screen(spot);
      const active = spot.x === frame.stand.x;
      ctx.save();
      ctx.lineWidth = active ? 4 : 3;
      ctx.strokeStyle = active ? '#fff9a3' : '#fff4d9';
      if (!active) ctx.setLineDash([7,6]);
      ctx.beginPath();
      ctx.ellipse(u*600,v*600,48,18,0,0,Math.PI*2);
      ctx.stroke();
      ctx.restore();
    }
  }
  if (clip === 'p1') {
    const t = clamp((time-.114)/.872);
    const power = Math.sin(Math.PI*t);
    ctx.globalAlpha = Math.min(1,2.5*power);
    heart(ctx, 427-17*t, 315-128*t, power**.5);
    sparkle(ctx, 146+8*t, 308-86*t, 10*power);
    sparkle(ctx, 169-16*t, 263-52*t, 6*power);
  } else if (clip === 'p3') {
    const { u,v } = screen(frame.book);
    const x = u*600, y = v*600-20;
    const dir = frame.world.book;
    const breath = clamp((time-.291)/.196);
    if (breath > 0 && breath < 1) {
      ctx.save();
      ctx.globalAlpha = .91*Math.sin(Math.PI*breath);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ffedad';
      for (let i=-1; i<=1; i++) {
        const h = 35+32*breath-i*4;
        ctx.beginPath();
        ctx.moveTo(x+i*10-dir*11, y-100+h*.65);
        ctx.quadraticCurveTo(x+i*12+dir*4,y-74+h*.78,x+i*12-dir*3,y-58+h*.82);
        ctx.stroke();
      }
      ctx.restore();
    }
    const t = clamp((time-.351)/.613);
    const shine = Math.sin(Math.PI*clamp(t*2.5));
    if (shine > 0) {
      ctx.globalAlpha = shine;
      ctx.drawImage(gleam,x-64,y-64);
      sparkle(ctx,x,y,18*shine);
    }
    for (let i=0; i<26; i++) {
      const age = clamp((t-(i%7)*.03-.1)/.68);
      if (!age || age >= 1) continue;
      const dx = Math.sin(i*91)*206-dir*156;
      const dy = -186-(i*127%411);
      const px = x+dx*(1-(1-age)**2);
      const py = y+dy*age+age*age*461;
      ctx.globalAlpha = Math.min(1,6*age,3*(1-age));
      if (i%4 === 0) {
        sparkle(ctx,px,py,5+i%6);
      } else {
        ctx.save();
        ctx.translate(px,py);
        ctx.rotate(i+age*7);
        ctx.fillStyle = i%2 ? '#ffd152' : '#fff4a6';
        ctx.fillRect(-4,-2,9,5*Math.cos(i+age*13));
        ctx.restore();
      }
    }
  }
  ctx.restore();
}
