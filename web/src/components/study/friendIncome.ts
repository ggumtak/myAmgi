import type { Friend } from './friends';

export const PAIRS = [
  ['토끼', '거북이'], ['곰', '판다'], ['고양이', '생쥐'], ['개구리', '수달'],
  ['여우', '너구리'], ['펭귄', '물범'], ['강아지', '고양이'], ['햄스터', '다람쥐'],
  ['병아리', '부엉이'], ['돼지', '카피바라'], ['양', '알파카'], ['생쥐', '고슴도치'],
] as const satisfies readonly [Friend, Friend][];
