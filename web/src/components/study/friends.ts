export const GRADES = ['흔함', '드묾', '특별', '전설'] as const;
export type Grade = typeof GRADES[number];
export const CHANCE = { 흔함: 60, 드묾: 28, 특별: 10, 전설: 2 };

function friend<const T extends string>(file: T, grade: Grade, nickname: string, hello: string, reply: string) {
  return { file, grade, nickname, hello, reply };
}

// Korean keys are persisted. This order also breaks ties in the seeded draw.
export const FRIEND_DATA = {
  토끼: friend('bunny', '흔함', '모찌', '다음 카드까지 나랑 깡충!', '간질간질! 귀가 쫑긋 섰어.'),
  곰: friend('bear', '흔함', '호두', '한 장씩 천천히, 내 옆에 앉을래?', '꼬옥 안아 줄게. 고생했어!'),
  고양이: friend('cat', '흔함', '보리', '네가 공부할 때 옆에서 골골거릴게.', '냐옹! 내 발바닥은 말랑해.'),
  개구리: friend('frog', '흔함', '콩이', '오늘은 어제보다 한 뼘 더 뛰었어!', '하이파이브! 짝!'),
  여우: friend('fox', '흔함', '단풍', '헷갈린 카드도 같이 풀면 재밌어!', '내 꼬리, 꼭 구름 같지?'),
  펭귄: friend('penguin', '흔함', '포포', '뒤뚱뒤뚱, 우리 꽤 멀리 왔어!', '날개를 흔들면 시원해질 거야!'),
  강아지: friend('puppy', '흔함', '두부', '네가 책을 펴는 소리에 달려왔어!', '꼬리가 먼저 인사하네!'),
  햄스터: friend('hamster', '흔함', '쪼리', '해바라기씨 하나, 볼에 쏙 넣어 둘게.', '이쪽 볼엔 네 몫도 있어!'),
  병아리: friend('chick', '흔함', '삐약', '종종종, 네 발자국을 따라왔어.', '삐익! 오늘 배운 노래야.'),
  돼지: friend('pig', '흔함', '분홍', '킁킁, 어디서 책 냄새가 나는데?', '내 코로 다음 장을 넘겨 볼까?'),
  양: friend('sheep', '흔함', '몽실', '폭신한 내 등에 기대서 읽어 봐.', '앗, 털에 책갈피가 숨어 있었네!'),
  생쥐: friend('mouse', '흔함', '치즈', '작은 글씨는 내가 가까이서 볼게!', '찍찍! 내 수염이 간지럽지?'),

  판다: friend('panda', '드묾', '대롱', '친구들이랑 대나무 그늘에 모였어.', '아삭! 한 입 나눠 먹을래?'),
  코알라: friend('koala', '드묾', '유칼리', '나뭇가지 두 개를 붙여 의자를 만들었어.', '여기, 네 자리도 있어!'),
  다람쥐: friend('squirrel', '드묾', '토리', '다시 만날 때마다 도토리를 하나씩 모아.', '볼래? 벌써 한 아름이야!'),
  너구리: friend('raccoon', '드묾', '밤톨', '책장을 넘기기 전에 손을 씻었어.', '짠! 반짝반짝 깨끗하지?'),
  고슴도치: friend('hedgehog', '드묾', '솔잎', '낯익은 얼굴을 보면 가시가 사르르 누워.', '손바닥을 펴 봐. 살짝 올라갈게!'),
  수달: friend('otter', '드묾', '찰랑', '물 위에 누워서도 책을 볼 수 있어!', '내 조약돌도 만져 볼래?'),
  부엉이: friend('owl', '드묾', '부비', '어두워져도 내가 글자를 찾아줄게.', '부엉! 고개가 이만큼 돌아가.'),
  사슴: friend('deer', '드묾', '새봄', '숲길을 걸으며 오늘 배운 걸 떠올려 봐.', '쉿, 귀를 기울이면 새소리가 들려.'),
  알파카: friend('alpaca', '드묾', '라떼', '높은 책장에 있는 책은 내가 꺼내 줄게.', '어때? 목이 길어서 좋지?'),
  거북이: friend('turtle', '드묾', '느티', '쉬었다 가도 발자국은 남아 있어.', '등딱지에 책을 얹고 출발!'),

  호랑이: friend('tiger', '특별', '범이', '네가 책을 펴면 나도 힘이 솟아!', '어흥! 깜짝 놀랐어?'),
  사자: friend('lion', '특별', '해님', '내 옆에 앉아 봐. 더 든든하지?', '내 갈기를 쓱쓱 빗어 줬구나!'),
  레서판다: friend('redpanda', '특별', '노을', '친구들 응원하러 두 손 들고 왔어!', '쭉 뻗으면 키가 두 배 같지?'),
  나무늘보: friend('sloth', '특별', '늘봄', '한 장 한 장, 기다리는 건 자신 있어.', '짜안! 이제야 손이 닿았네.'),
  물범: friend('seal', '특별', '파도', '오늘도 고생했어. 박수 쳐 줄게!', '짝짝! 지느러미 소리 들려?'),
  카피바라: friend('capybara', '특별', '유자', '다시 만난 친구랑 온천에 왔어.', '따뜻한 물에 발만 담가 볼래?'),

  유니콘: friend('unicorn', '전설', '별빛', '네가 읽은 글자들이 별처럼 빛나!', '반짝! 내 뿔에 소원을 빌어 봐.'),
  아기용: friend('dragon', '전설', '불씨', '네 곁을 따뜻하게 데워 줄게!', '후우! 콧김에 불꽃이 섞였네.'),
};

export type Friend = keyof typeof FRIEND_DATA;
export type Counts = Record<string, number>;
export const FRIENDS = Object.keys(FRIEND_DATA) as Friend[];
export const BY_GRADE = Object.fromEntries(GRADES.map(grade =>
  [grade, FRIENDS.filter(f => FRIEND_DATA[f].grade === grade)])) as Record<Grade, Friend[]>;

export const OUTFITS = [
  { id: 'ribbon', label: '리본', at: 2 },
  { id: 'scarf', label: '목도리', at: 3 },
  { id: 'hat', label: '모자', at: 4 },
  { id: 'cape', label: '망토', at: 6 },
  { id: 'wings', label: '날개', at: 8 },
] as const;
export type Outfit = typeof OUTFITS[number]['id'];
export type Look = 'basic' | 'crown' | Outfit;
