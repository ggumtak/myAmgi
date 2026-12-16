// sRGB (D65), CIELAB and CIEDE2000 with unit parametric factors.
function lab(pixel) {
  const [r,g,b] = pixel.map(c => {
    const v = c/255;
    return v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4;
  });
  const f = t => t > (6/29)**3 ? Math.cbrt(t) : t*(29/6)**2/3+4/29;
  const x = f((.4124564*r+.3575761*g+.1804375*b)/.95047);
  const y = f(.2126729*r+.7151522*g+.072175*b);
  const z = f((.0193339*r+.119192*g+.9503041*b)/1.08883);
  return [116*y-16,500*(x-y),200*(y-z)];
}

export function difference([l1,a1,b1],[l2,a2,b2]) {
  const d = Math.PI/180;
  const ratio = c => Math.sqrt(c**7/(c**7+25**7));
  const g = (1-ratio((Math.hypot(a1,b1)+Math.hypot(a2,b2))/2))/2;
  const c1 = Math.hypot(a1*(1+g),b1), c2 = Math.hypot(a2*(1+g),b2);
  const h1 = (Math.atan2(b1,a1*(1+g))/d+360)%360;
  const h2 = (Math.atan2(b2,a2*(1+g))/d+360)%360;
  const l = (l1+l2)/2, c = (c1+c2)/2;
  const delta = c1*c2 === 0 ? 0 : (h2-h1+540)%360-180;
  const h = c1*c2 === 0 ? h1+h2 : (h1+delta/2+360)%360;
  const t = 1-.17*Math.cos((h-30)*d)+.24*Math.cos(2*h*d)
    +.32*Math.cos((3*h+6)*d)-.20*Math.cos((4*h-63)*d);
  const dl = (l2-l1)/(1+.015*(l-50)**2/Math.sqrt(20+(l-50)**2));
  const dc = (c2-c1)/(1+.045*c);
  const dh = 2*Math.sqrt(c1*c2)*Math.sin(d*delta/2)/(1+.015*c*t);
  const rt = -2*ratio(c)*Math.sin(60*d*Math.exp(-(((h-275)/25)**2)));
  return Math.sqrt(dl*dl+dc*dc+dh*dh+rt*dc*dh);
}

const round = n => Math.round(n*1000)/1000;
const rgb = (data,x,y) => [...data.subarray((y*256+x)*4,(y*256+x)*4+3)];

// Preregistered interiors and search boxes, in the original 256 px portrait.
const swatches = {
  body: [121,120,18,9], left: [79,155,5,2], right: [158,152,6,2],
  belly: [115,195,17,4], snout: [116,153,8,4], foot: [151,225,5,4],
  arm: [73,192,4,5], ear: [194,105,4,4], stripe: [79,81,4,5],
  tip: [77,62,4,5], web: [51,163,5,8], wing: [211,159,2,5], crest:[115,93,4,4],
};
const eyes = [[80,134,98,157], [133,133,151,155]];
const dark = ([r,g,b]) => Math.max(r,g,b) < 105;
const pink = ([r,g,b]) => r > 143 && g < 176 && b < 185 && r-g>60;
const nose = ([r,g,b]) => r<103 && g<142 && b<170;
const features = {
  e0: [eyes[0],dark], e1: [eyes[1],dark],
  c0: [[69,149,87,163],pink], c1: [[147,146,170,160],pink],
  n0: [[100,154,108,163],nose], n1: [[118,154,127,163],nose],
  mouth: [[99,163,129,172],dark],
};

function center(image, [x0,y0,x1,y1], test) {
  let n=0, sx=0, sy=0;
  for (let y=y0; y<y1; y++) for (let x=x0; x<x1; x++) {
    if (test(rgb(image,x,y))) { sx+=x; sy+=y; n++; }
  }
  return [sx/n,sy/n,n];
}

export function score(original, image, look) {
  let intersection=0, union=0;
  for (let i=3; i<image.length; i+=4) {
    const a = original[i]>=128, b = image[i]>=128;
    if (a || b) union++;
    if (a && b) intersection++;
  }
  const offset = {}, patches = {};
  for (const [name, [box,test]] of Object.entries(features)) {
    const [x,y] = center(original,box,test), [u,v] = center(image,box,test);
    offset[name] = round(Math.hypot(u-x,v-y));
  }
  const regions=look==='top' ? { ...swatches, gold:[105,76,4,3], gem:[120,75,3,3] } : swatches;
  for (const [name, [u,v,w,h]] of Object.entries(regions)) {
    const values = [];
    for (let y=v-h; y<=v+h; y++) for (let x=u-w; x<=u+w; x++) {
      values.push(difference(lab(rgb(original,x,y)),lab(rgb(image,x,y))));
    }
    patches[name] = round(values.sort((a,b)=>a-b)[Math.floor(values.length/2)]);
  }
  const lights = eyes.map(box=>center(image,box,p=>Math.min(...p)>195)[2]);
  const overlap = round(100*intersection/union);
  const ok = overlap >= 98 && Math.max(...Object.values(offset)) <= 2
    && Math.max(patches.body,patches.left,patches.right) <= 4
    && Math.max(...Object.values(patches)) <= 10 && Math.min(...lights)>0;
  return { ok, overlap, offset, lights, patches };
}
