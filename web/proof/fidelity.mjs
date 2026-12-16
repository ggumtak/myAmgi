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
