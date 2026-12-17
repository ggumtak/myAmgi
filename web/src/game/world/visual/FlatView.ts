import { centerOf, propKey, type Frame, type Placed, type Puppet } from '../paths';
import { clamp, type Spot } from '../placement';
import centers from '../assets/centers.json';
import { drawLayer, layers, measurements, portraitSize, turns } from './portraits';

const files = import.meta.glob<string>('../assets/[dfr][0-9]*.webp', { eager: true, query: '?url&no-inline', import: 'default' });
export const plate = (key: string) => files['../assets/'+key+'.webp'];
export type Picture = ImageBitmap | HTMLImageElement;

function walls({ display:{room}, night }: Frame) {
  return [plate('d'+(Number(night)+Number(room.wall)*2))];
}

function back(frame: Frame) {
  const images=walls(frame);
  if (frame.display.room.floor) {
    const form=Number(propKey('m06',frame.display.owned,false,frame.display.room.plain).slice(1));
    images.push(plate('d'+(form+Number(frame.night))));
  }
  return images;
}

function paths(frame: Frame) {
  const urls=frame.display.portrait ? [] : back(frame);
  for (const {id,look} of frame.actors) urls.push(...layers(id,look),...layers(id,look,true));
  for (const p of frame.objects) urls.push(plate(p.key));
  if (frame.display.workshop || frame.display.motion?.page || frame.display.ending!==undefined)
    urls.push(plate('r2'),plate('r3'),plate('r4'));
  return urls;
}

function smallLayer(url: string) {
  if (url.includes('/friends/')) return { resizeWidth:256,resizeHeight:256 };
  return {};
}

function close(image: Picture) {
  if ('close' in image) image.close();
  else image.removeAttribute('src');
}

async function decode(name: string, signal: AbortSignal, constrained: boolean): Promise<Picture> {
  const src = name;
  const response = await fetch(src, { signal });
  if (!response.ok) throw new Error('그림을 불러오지 못했어요.');
  const blob = await response.blob();
  signal.throwIfAborted();
  if (typeof createImageBitmap === 'function') {
    const resize = constrained ? smallLayer(name) : {};
    try {
      const image = await createImageBitmap(blob, {
        premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...resize,
      });
      if (signal.aborted) image.close();
      signal.throwIfAborted();
      return image;
    } catch {
      signal.throwIfAborted();
    }
  }
  // An older WebView may have a working 2D canvas but no ImageBitmap decoder.
  const image = new Image();
  const url = URL.createObjectURL(blob);
  const stop = () => close(image);
  signal.addEventListener('abort',stop);
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    return image;
  } finally {
    signal.removeEventListener('abort',stop);
    URL.revokeObjectURL(url);
  }
}

export class Pictures {
  private readonly loaded = new Map<string, Picture>();
  private readonly pending = new Map<string, Promise<void>>();

  private buffers?: [CanvasRenderingContext2D,CanvasRenderingContext2D];

  blendSurfaces() {
    if (!this.buffers) {
      const make=()=>{
        const bmp=document.createElement('canvas');
        bmp.width=this.constrained?256:400;
        bmp.height=Math.ceil(bmp.width*1.25);
        return bmp.getContext('2d')!;
      };
      this.buffers=[make(),make()];
    }
    return this.buffers;
  }

  private background?: { key:string; image:HTMLCanvasElement|Picture };

  constructor(private readonly constrained = false) {}

  ensure(frame: Frame, signal: AbortSignal) {
    const required = paths(frame);
    const missing = required.filter(name => !this.loaded.has(name));
    if (!missing.length) {
      // Keep a complete fallback for the active look. Release superseded sheets.
      for (const [name,image] of this.loaded) {
        if (!required.includes(name)) {
          this.background=undefined;
          close(image);
          this.loaded.delete(name);
        }
      }
      return;
    }
    return Promise.all(missing.map(name => {
      let task = this.pending.get(name);
      if (!task) {
        task = decode(name, signal, this.constrained).then(image => {
          if (signal.aborted) close(image);
          else this.loaded.set(name, image);
        }).finally(() => this.pending.delete(name));
        this.pending.set(name, task);
      }
      return task;
    }));
  }

  backdrop(frame: Frame) {
    const key=frame.display.portrait?'studio'+frame.night:back(frame).join('|');
    if (this.background?.key!==key) {
      const image=this.compose(frame);
      this.background = { key,image };
    }
    return this.background.image;
  }

  private compose(frame: Frame) {
    const { portrait }=frame.display;
    const [a,b]=back(frame);
    if (!portrait && !b) return this.get(a);
    const page=document.createElement('canvas');
    page.width=this.constrained?576:960;
    page.height=page.width*.75;
    const ctx=page.getContext('2d')!;
    const h=page.height;
    if (portrait) {
      const bg=ctx.createRadialGradient(page.width/2,h*.44,0,page.width/2,h*.44,h*.8);
      bg.addColorStop(0,frame.night?'#91686a':'#fffbda');
      bg.addColorStop(.79,frame.night?'#392f4b':'#ffc98f');
      ctx.fillStyle=bg;
      ctx.fillRect(0,0,page.width,h);
    } else {
      ctx.drawImage(this.get(a),0,0,page.width,h);
      ctx.drawImage(this.get(b),0,h*7/12,page.width,h*5/12);
    }
    return page;
  }

  get(name: string) {
    return this.loaded.get(name)!;
  }

  get bytes() {
    let bytes = 0;
    this.loaded.forEach(image => { bytes += image.width * image.height * 4; });
    const page=this.background?.image;
    if (page instanceof HTMLCanvasElement) bytes+=page.width*page.height*4;
    for (const surface of this.buffers??[]) bytes+=surface.canvas.width*surface.canvas.height*4;
    return bytes;
  }

  dispose() {
    this.background=undefined;
    this.buffers?.forEach(({canvas})=>canvas.width=canvas.height=0);
    this.buffers=undefined;
    this.loaded.forEach(close);
    this.loaded.clear();
    this.pending.clear();
  }
}

export type Shadow = Spot & { width: number; opacity: number; depth: number };

export function shadows(frame: Frame) {
  const list: Shadow[]=[];
  for (const a of frame.actors) {
    const riding=frame.objects.find(p=>(p.id==='m01'||p.id==='m02') && Math.abs(p.u-a.u)<.08 &&
      a.v<p.v-.023 && a.v>p.v-.141 && p.depth<=a.depth+.041);
    const depth=riding?riding.depth+.057:.04;
    list.push({u:a.u,v:a.v,depth,width:a.span*(riding ? .62:.857),opacity:riding ? .59:.45});
    const step = a.clip==='p2'?Math.sin(2*Math.PI*a.cycle)*a.weight:0;
    for (const s of [-1,1]) list.push({
      u:a.u+(s*.129*Math.cos(a.yaw-.21)+.117*Math.sin(a.yaw-.21))*a.span,
      v:a.v+(.009+s*.024*Math.sin(a.yaw-.21))*a.span,
      depth,width:a.span*.244,opacity:clamp(.569-3*a.lift-.19*s*step),
    });
  }
  for (const prop of frame.objects) list.push({
    u:prop.u,v:prop.v,depth:.04,width:prop.span*(['f0','f5','f6','f10','f9'].includes(prop.key)?.697:.93),
    opacity:clamp(.556-1.16*prop.lift),
  });
  return list;
}

export function contact() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const shade = ctx.createRadialGradient(48,48,0,48,48,48);
  for (const [d,a] of [[0,1],[.32,.87],[.52,.46],[.74,.14],[1,0]]) {
    shade.addColorStop(d, 'rgba(82,34,28,'+a+')');
  }
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,96,96);
  return canvas;
}

// 그림 사이의 짧은 구간만 겹친다. 앞모습은 기존 고해상도 원화를 그대로 쓴다.
function frames(a: Puppet): [number,number,number] {
  const {clip,cycle:t,weight}=a;
  const u=clamp(a.yaw,turns[0],turns[4]);
  const left=Math.max(0,turns.findIndex(y=>u<=y)-1);
  const f=[0,1,-1,2,3];
  const frac=clamp((u-turns[left])/(turns[left+1]-turns[left]));
  const base=frac<.5?f[left]:f[left+1];
  if (clip==='p2') {
    const side=Math.sin(t*2*Math.PI);
    return [-1,side>0?6:7,Math.abs(side)*weight];
  }
  if (clip) {
    const peak=clip==='p1' ? .45:.5;
    const phase=t<peak?t/peak:(1-t)/(1-peak);
    const blend=clamp((phase-.095)*1.69);
    if (blend>.01) return [base,clip==='p0'?4:clip==='p1'?5:8,blend];
  }
  return [f[left],f[left+1],frac];
}

function animal(ctx: CanvasRenderingContext2D, art: Pictures, a: Puppet) {
  const side=ctx.canvas.width;
  const [from,to,blend]=frames(a);
  const x=a.u*side, y=centerOf(a)*ctx.canvas.height, span=a.span*side;
  function paint(dst: CanvasRenderingContext2D, pose: number, x: number, y: number, width: number) {
    for (const url of layers(a.id,a.look,pose>=0)) drawLayer(dst,art.get(url),pose,x,y,width);
  }
  if (from===to || blend<=.005 || blend>=.995) {
    paint(ctx,blend<.5?from:to,x,y,span);
    return;
  }

  // 원본 카메라에서 잰 두 눈을 기준으로 맞춘다. 두 자세를 그대로 겹치면
  // 얼굴이 겹쳐 보이고 옷 아래로 배경이 비친다. 몸과 옷을 먼저 합성한다.
  const [source,mix]=art.blendSurfaces();
  const {width:w,height:h}=source.canvas;
  const k=w/1.12;
  const scale=k/1024*measurements[a.id].size[0]/portraitSize(a.id,a.look);
  const line=centers[a.id];
  const anchor=(pose:number,i:number)=>(line[(pose+1)*4+i]-512)*scale;
  const between=(i:number)=>anchor(from,i)*(1-blend)+anchor(to,i)*blend;
  const split=(l:number,r:number)=>[0, Math.min(w*.243,w/2+l-k*.064),
    w/2+l,w/2+r,Math.max(w*.757,w/2+r+k*.064),w];
  const rows=(eyes:number,base:number)=>[0,h/2+eyes-k*.035,h/2+eyes+k*.045,h/2+base,h];
  const target=split(between(0),between(1)).map(Math.round);
  const levels=rows(between(2),between(3)).map(Math.round);
  const fade=clamp((blend-.43)/.14);
  const alpha=fade*fade*(3-2*fade);
  function layer(pose:number,weight:number) {
    if (!weight) return;
    source.clearRect(0,0,w,h);
    paint(source,pose,w/2,h/2,k);
    const xs=split(anchor(pose,0),anchor(pose,1));
    mix.globalAlpha=weight;
    const ys=rows(anchor(pose,2),anchor(pose,3));
    for (let i=0;i<xs.length-1;i++) {
      for (let j=0;j<ys.length-1;j++) {
        mix.drawImage(source.canvas,xs[i],ys[j],xs[i+1]-xs[i],ys[j+1]-ys[j],
          target[i],levels[j],target[i+1]-target[i],levels[j+1]-levels[j]);
      }
    }
  }
  mix.clearRect(0,0,w,h);
  mix.globalCompositeOperation='lighter';
  layer(from,1-alpha);
  layer(to,alpha);
  const z=span/k;
  ctx.drawImage(mix.canvas,x-w*z/2,y-h*z/2,w*z,h*z);
}

function piece(ctx: CanvasRenderingContext2D, art: Pictures, p: Placed) {
  const image=art.get(plate(p.key));
  const side=image.width/2;
  const w=ctx.canvas.width*p.span;
  const turn=(Math.round(p.turn)+4)%4;
  const carry=p.id==='m09'&&p.tilt>.44;
  const angle=carry ? (p.u<.42?'r4':p.u>.58?'r3':'r2'):'';
  ctx.save();
  ctx.translate(p.u*ctx.canvas.width,p.v*ctx.canvas.height-w*(p.lift+.68/2.32/Math.hypot(1,.42)));
  if (p.id==='m07') ctx.rotate(p.tilt);
  if (carry) ctx.drawImage(art.get(plate(angle)),-w*.317,-w*.199,w*.634,w*.634);
  else ctx.drawImage(image,side*(turn%2),side*Math.floor(turn/2),side,side,-w/2,-w/2,w,w);
  ctx.restore();
}

export function drawFlat(ctx: CanvasRenderingContext2D, frame: Frame, art: Pictures, shade: HTMLCanvasElement) {
  const {width:w,height:h}=ctx.canvas;
  ctx.drawImage(art.backdrop(frame),0,0,w,h);
  ctx.save();
  const shadowList=shadows(frame);
  for (const node of [...frame.actors,...frame.objects,...shadowList].sort((a,b)=>a.depth-b.depth)) {
    if ('opacity' in node) {
      ctx.globalAlpha=node.opacity;
      const span=w*node.width;
      ctx.drawImage(shade,w*node.u-span/2,h*node.v-span*.134,span,span*.268);
      ctx.globalAlpha=1;
      continue;
    }
    if (frame.night) ctx.filter='brightness(.87) saturate(.94)';
    if ('index' in node) animal(ctx,art,node);
    else piece(ctx,art,node);
    if (frame.night) ctx.filter='none';
  }
  ctx.restore();
}
