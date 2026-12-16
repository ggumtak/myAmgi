import fit from '../assets/fit.json';
import { FRIEND_DATA, type Friend, type Look } from '../../../components/study/friends';
import { artUrl } from '../../../components/study/FriendArt';

export type ModelId = typeof FRIEND_DATA[Friend]['file'] | 'reader';
type Garment = Exclude<Look, 'basic'>;
type Fit = { size: number[]; fits: Record<Garment, [string, ...number[]]> };
export const measurements = fit as unknown as Record<ModelId, Fit>;
export const turns = [-.56, -.28, 0, .41, .82];
const sheets = import.meta.glob<string>('../assets/*-*.webp', { eager: true, query: '?url&no-inline', import: 'default' });

export function layers(id: ModelId, look: Look, poses = false) {
  const base = look === 'crown' ? 'crown' : 'basic';
  const styles = base === look ? [base] : [base, look];
  return styles.map(style => poses
    ? sheets['../assets/' + id + '-' + style + '.webp']
    : artUrl(id + (style === 'basic' ? '' : style === 'crown' ? '-star' : '-wear-' + style)));
}

export function portraitSize(id: ModelId, look: Look) {
  const [normal, crown] = measurements[id].size;
  return look === 'crown' ? crown : normal;
}

export function drawLayer(ctx: CanvasRenderingContext2D, image: HTMLImageElement | ImageBitmap,
  frame: number, centerX: number, centerY: number, width: number) {
  if (frame < 0) {
    ctx.drawImage(image, centerX - width/2, centerY - width/2, width, width);
    return;
  }
  const slot = [0,1,2,3,6,4,7,8,5][frame];
  const side = image.width / (slot < 6 ? 2 : 3);
  const sx = (slot < 6 ? slot % 2 : slot-6)*side;
  const sy = slot < 6 ? Math.floor(slot/2)*side : image.width*1.5;
  const span = width * 1.12;
  ctx.drawImage(image, sx, sy, side, side, centerX - span/2, centerY - span/2, span, span);
}
