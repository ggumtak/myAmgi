import { bookAt, lampAt, nearest, portraitCenter, portraitScale, rise, screen, slope,
  width, type Point } from '../placement';
import { carrySide, poseIndex, type Frame } from '../paths';
import type { Look, World } from '../state';

const files = import.meta.glob<string>('../assets/*.webp', { eager: true, query: '?url', import: 'default' });
const front = ['dragon', 'dragon-star', 'dragon-wear-scarf', 'dragon-wear-wings'];
const looks: Record<Look, number> = { base: 0, top: 1, wrap: 2, pair: 3 };
const layers = (look: Look) => looks[look] < 2 ? [looks[look]] : [0, looks[look]];
const plate = (night: boolean, side: number) => night ? (side === 1 ? 'd1' : 'd2') : 'd0';

function paths({ look,lamp,motion }: World, night: boolean, still: boolean, placing: boolean) {
  const names = [plate(night,lamp),'r0','r1'];
  if (night && placing) names.push(plate(night,-lamp));
  if (!still && motion === 'p2') names.push('r2','r3','r4');
  for (const i of layers(look)) {
    names.push('f'+i, 'v'+i);
    if (!still && motion) names.push((motion === 'p2' ? 'c' : 'm')+i);
  }
  return names;
}

export type Picture = ImageBitmap | HTMLImageElement;

function smallLayer(name: string) {
  // Downsample complete atlas cells at decode time, preserving the grid.
  switch (name[0]) {
    case 'd': return { resizeWidth:576, resizeHeight:576 };
    case 'v': return { resizeWidth:512, resizeHeight:256 };
    case 'c':
    case 'm': return { resizeWidth:672, resizeHeight:448 };
    case 'f': return { resizeWidth:256, resizeHeight:256 };
    default: return {};
  }
}

function close(image: Picture) {
  if ('close' in image) image.close();
  else image.removeAttribute('src');
}

async function decode(name: string, signal: AbortSignal, constrained: boolean): Promise<Picture> {
  const src = name[0] === 'f' ? './friends/'+front[Number(name[1])]+'.webp' : files['../assets/'+name+'.webp'];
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

  constructor(private readonly constrained = false) {}

  ensure(world: World, night: boolean, still: boolean, signal: AbortSignal, placing = false) {
    const required = paths(world, night, still, placing);
    const missing = required.filter(name => !this.loaded.has(name));
    if (!missing.length) {
      // Keep a complete fallback for the active look. Release superseded sheets.
      for (const [name,image] of this.loaded) {
        if (!required.includes(name)) {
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
    return this.loaded.get(plate(frame.night, Math.sign(frame.stand.x)))!;
  }

  get(name: string) {
    return this.loaded.get(name)!;
  }

  get bytes() {
    let bytes = 0;
    this.loaded.forEach(image => { bytes += image.width * image.height * 4; });
    return bytes;
  }

  dispose() {
    this.loaded.forEach(close);
    this.loaded.clear();
    this.pending.clear();
  }
}

export type Shadow = Point & { w: number; d: number; opacity: number };

export function shadows(frame: Frame): Shadow[] {
  const { actor, stand, book, yaw } = frame;
  const phase = frame.clip === 'p2' ? Math.sin(2*Math.PI*frame.cycle)*frame.weight : 0;
  const angle = yaw-.26;
  return [
    { ...actor, z: .118, w: 2.52, d: 1.89, opacity: .36 },
    ...[-1,1].map(side => ({
      // The lowest point of the rounded sole sits slightly inboard of the ankle.
      x: actor.x + side*.436*Math.cos(angle) + .424*Math.sin(angle)
        + phase*(.048*Math.cos(yaw) + .157*side*Math.sin(yaw)),
      y: actor.y + (side*.464*Math.sin(angle)-.402)*.4+.11,
      z: .119, w: .72, d: .668, opacity: .55-.25*Math.max(0,side*phase),
    })),
    { ...lampAt(frame.world.lamp), x: stand.x, w: 1.49, d: 1.37, opacity: stand.z > .1 ? .25 : .58 },
    { ...bookAt(frame.world.book), x: book.x, y: book.y, z: .128,
      w: 1.71, d: 1.41, opacity: .61-.55*frame.hold },
  ];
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

export function drawFlat(ctx: CanvasRenderingContext2D, frame: Frame, art: Pictures, shade: HTMLCanvasElement) {
  const side = ctx.canvas.width;
  const k = side/width;
  const { stand, book, actor, night } = frame;
  ctx.drawImage(art.backdrop(frame), 0, 0, side, side);
  for (const shadow of shadows(frame)) {
    const { u,v } = screen(shadow);
    const w = k*shadow.w, h = k*shadow.d*rise*slope;
    ctx.globalAlpha = shadow.opacity;
    ctx.drawImage(shade, u*side-w/2, v*side-h/2, w, h);
  }
  ctx.globalAlpha = 1;
  const place = (node: Point, image: Picture, size: number, offset: number, cols=1, rows=1, index=0) => {
    const { u,v } = screen(node);
    const w = image.width / cols, h = image.height / rows;
    ctx.drawImage(image, (index%cols)*w, Math.floor(index/cols)*h, w, h,
      u*side-k*size/2, v*side-k*(size/2+offset), k*size, k*size);
  };
  place(stand, art.get('r0'), 2.54, 1.025*rise);
  const pose = poseIndex(frame);
  const turn = nearest(frame.yaw);
  const carrying = frame.clip === 'p2';
  const facing = carrySide(frame.yaw);
  if (night) ctx.filter = 'brightness(.91) saturate(.94)';
  ctx.save();
  const mirror = carrying ? facing > 0 : frame.clip === 'p3' ? frame.world.book === 1 : turn > 0;
  if (pose !== null && mirror) {
    ctx.translate(2*side*screen(actor).u,0);
    ctx.scale(-1,1);
  }
  for (const i of layers(frame.world.look)) {
    if (pose !== null) place(actor, art.get((carrying ? 'c' : 'm')+i), portraitScale*1.08, portraitCenter, 3,2,pose);
    else if (turn === 0) place(actor, art.get('f'+i), portraitScale, portraitCenter);
    else place(actor, art.get('v'+i), portraitScale*1.18, portraitCenter, 2,1,turn < 0 ? 0 : 1);
  }
  ctx.restore();
  // Snap the hand offset and the jacket to the same photographed direction.
  const a = frame.yaw-.26, b = facing*.55;
  const grip = {
    ...book,
    x: book.x+.96*(Math.sin(b)-Math.sin(a))*frame.hold,
    y: book.y-.96*(Math.cos(b)-Math.cos(a))*frame.hold,
  };
  const cover = facing < 0 ? 'r3' : facing > 0 ? 'r4' : 'r2';
  place(grip, art.get(frame.hold > .35 ? cover : 'r1'), 1.44, .121*rise);
  ctx.filter = 'none';
}
