// sRGB (D65), CIELAB and CIEDE2000 with unit parametric factors.
export function lab(pixel) {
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

// 원본의 눈·볼 좌표로 정한 얼굴 안에서만 검사한다. 눈썹과 입술처럼 원본에도
// 있는 강한 경계는 위치가 조금 움직여도 허용하고, 새로 생긴 가는 선을 찾는다.
export function faceEdges(reference, image, marks) {
  const stride=512;
  const cx=marks.eyes[0][0]+marks.eyes[1][0];
  const cy=marks.head[1]+(marks.cheeks[0][1]+marks.cheeks[1][1])/2+8;
  const spacing=2*Math.hypot(...marks.eyes[0].map((n,i)=>n-marks.eyes[1][i]));
  const rx=spacing*1.08, ry=spacing*.83;
  const first=Math.max(10,Math.floor(cy-ry)), last=Math.min(stride-10,Math.ceil(cy+ry));
  const left=Math.max(10,Math.floor(cx-rx)), right=Math.min(stride-10,Math.ceil(cx+rx));
  function gradients(pixels) {
    const values=new Uint8Array(stride*stride);
    for(let y=first-4;y<=last+4;y++) for(let x=left-4;x<=right+4;x++) {
      const i=y*stride+x;
      let g=0;
      for(const d of [1,stride,stride-1,stride+1]) {
        for(let c=0;c<3;c++) {
          const j=i*4+c;
          g=Math.max(g,Math.abs(pixels[j-d*4]-pixels[j+d*4]),
            Math.abs(pixels[j]-(pixels[j-8*d]+pixels[j+8*d])*.5));
        }
      }
      values[i]=pixels[i*4+3]===255 ? g : 255;
    }
    return values;
  }
  const a=gradients(reference), b=gradients(image);
  const spots=new Uint8Array(a.length);
  let count=0,peak=0,holes=0;
  for(let y=first;y<=last;y++) for(let x=left;x<=right;x++) {
    const i=y*stride+x;
    if(((x-cx)/rx)**2+((y-cy)/ry)**2>1 || b[i]<8) continue;
    let local=0;
    for(let v=-4;v<=4;v++) for(let u=-4;u<=4;u++)
      local=Math.max(local,a[i+stride*v+u]);
    const excess=b[i]-local;
    if(local<=9 && excess>=8) {
      if (image[i*4+3]<255) holes++;
      spots[i]=excess;
      count++;
      peak=Math.max(peak,excess);
    }
  }
  const worst=components(spots,stride)[0];
  const largest=worst?.n??0;
  return {ok:largest<20 && count<32 && !holes,count,peak,largest,holes,worst};
}

// 가장자리 한 줄은 비워 두고 대각선으로 닿은 화소도 같은 덩어리로 센다.
function components(spots,stride) {
  const groups=[], stack=[];
  const offsets=[-1,1,-stride,stride,-stride-1,-stride+1,stride-1,stride+1];
  for(let i=0;i<spots.length;i++) {
    if(!spots[i]) continue;
    spots[i]=0;
    stack.push(i);
    let n=0;
    while(stack.length) {
      const at=stack.pop();
      n++;
      for(const d of offsets) {
        if(!spots[at+d]) continue;
        spots[at+d]=0;
        stack.push(at+d);
      }
    }
    groups.push({n,x:i%stride,y:Math.floor(i/stride)});
  }
  return groups.sort((a,b)=>b.n-a.n);
}

// 발바닥의 높이가 맞아도 몸통에서 떨어질 수 있어 움직이는 윤곽을 따로 살핀다.
export function detachedPixels(image,side=512) {
  const stride=side+2, solid=new Uint8Array(stride*stride);
  for(let y=0;y<side;y++) for(let x=0;x<side;x++)
    solid[(y+1)*stride+x+1]=Number(image[4*(y*side+x)+3]>=64);
  const parts=components(solid,stride);
  return parts.length ? parts[1]?.n??0 : side*side;
}

// 무늬 경계가 아닌 손발 안쪽에서 여덟 이웃보다 모두 어두운 화소를 찾는다.
export function pawSpots(image,paint,side=512) {
  const directions=[5,5*side,3*(side-1),3*(side+1)].flatMap(n=>[-n,n]);
  const light=i=>(2*image[i]+5*image[i+1]+image[i+2])/8;
  let samples=0,count=0,peak=0;
  for(let y=5;y<side-5;y++) {
    pixel: for(let x=5;x<side-5;x++) {
      const i=4*(y*side+x);
      if(Math.max(paint[i],paint[i+1],paint[i+2])<=24 || image[i+3]<255) continue;
      let nearest=255;
      for(const d of directions) {
        const j=i+4*d;
        for(let c=0;c<3;c++) if(Math.abs(paint[i+c]-paint[j+c])>5) continue pixel;
        nearest=Math.min(nearest,light(j));
      }
      samples++;
      const loss=nearest-light(i);
      peak=Math.max(peak,loss);
      if(loss>=14) count++;
    }
  }
  return {samples,count,peak};
}
