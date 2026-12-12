import type { Friend } from './hatching';

export function Egg({ cracked = false }: { cracked?: boolean }) {
  return (
    <svg viewBox="0 0 100 100" fill="none" aria-hidden="true">
      <ellipse cx="50" cy="89" rx="32" ry="5" fill="#456690" opacity=".15" />
      <path d="M50 8C32 8 15 43 15 59c0 21 16 31 35 31s35-10 35-31C85 43 68 8 50 8Z" fill="#fff6d4" stroke="#825226" strokeWidth="4"/>
      <path d="M76 43Q79 80 32 81Q91 98 76 43" fill="#ffdd87"/>
      <path d="M44 20Q32 28 29 40" stroke="white" strokeWidth="7" strokeLinecap="round"/>
      <path d="m55 26 5 11 12 2-9 8 2 13-11-6-11 6 2-13-9-8 13-2Z" stroke="#be7316" fill="#ffc13f" strokeWidth="3" strokeLinejoin="round"/>
      <g fill="#fc9d51"><circle cx="30" cy="57" r="6"/><circle cx="47" cy="73" r="6"/><circle cx="69" cy="68" r="4"/></g>
      {cracked && <path d="m17 49 23 10 1-12 15 7 9-13 18 9" strokeWidth="5" stroke="#784625" strokeLinejoin="round"/>}
    </svg>
  );
}

const colors: Record<Friend, [string, string]> = {
  토끼: ['#fff5f4', '#8b5667'], 곰: ['#eeb67a', '#724b35'], 고양이: ['#c1b6ff','#514a76'],
  개구리: ['#8adc87','#285949'], 여우: ['#ff9858','#79452e'], 펭귄: ['#495f87','#243653'],
};

export function FriendArt({ friend }: { friend: Friend }) {
  const [fur, ink] = colors[friend];
  return (
    <svg viewBox="0 0 100 100" fill={fur} stroke={ink} strokeWidth="3.4"
      strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <ellipse cx="50" cy="90" rx="33" ry="5" stroke="none" fill="#456690" opacity=".16"/>
      {[false, true].map(mirror => (
        <g key={String(mirror)} transform={mirror ? 'translate(100 0) scale(-1 1)' : undefined}>
          {friend === '토끼' && <g transform="rotate(-16 34 28)">
            <ellipse cx="34" cy="26" rx="11" ry="23"/>
            <ellipse cx="34" cy="25" rx="5" ry="15" fill="#ffb5bd" stroke="none"/>
          </g>}
          {friend === '곰' && <><circle cx="24" cy="34" r="15"/><circle cx="24" cy="34" r="7" fill="#ba7954" stroke="none"/></>}
          {(friend === '고양이' || friend === '여우') && <>
            <path d="M14 53 12 16q10-1 29 17Z"/><path d="m20 40-2-16 14 10Z" fill="#ffd0ca" stroke="none"/>
          </>}
        </g>
      ))}
      <path d="M10 60C10 38 27 25 50 25S90 38 90 60c0 23-20 29-40 29S10 83 10 60Z"/>
      {friend === '개구리' && <path d="M14 46C9 19 38 12 45 29h10c7-17 36-10 31 17" />}
      {friend === '고양이' && <path d="m37 31 3 8m10-10v11m13-9-3 8M17 64 5 62m13 9L7 74m76-10 12-2m-13 9 11 3" fill="none"/>}
      {friend === '여우' && <path d="M13 59Q31 57 50 72 69 57 87 59Q87 87 50 87T13 59" fill="#fff5e6" stroke="none"/>}
      {friend === '펭귄' && <path d="M19 61Q21 27 50 45 79 27 81 61T50 86 19 61" fill="#fffef8" stroke="none"/>}
      {friend === '곰' && <ellipse cx="50" cy="67" rx="15" ry="13" fill="#fff0d1" stroke="none"/>}
      {[false, true].map(mirror => (
        <g key={String(mirror)} transform={mirror ? 'translate(100 0) scale(-1 1)' : undefined} stroke="none">
          <ellipse cx="24" cy="65" rx="7" ry="4" fill="#ff8f95"/>
          <g transform={friend === '개구리' ? 'translate(-3 -15)' : undefined}>
            <ellipse cx="32" cy="54" rx="4.5" ry="6.3" fill="#172b36"/>
            <circle cx="31" cy="52" r="1.8" fill="#fff"/>
          </g>
        </g>
      ))}
      {friend === '펭귄' ? <path d="M41 63q9-7 18 0l-9 8Z" fill="#ffbd49" stroke="#ae651e"/> :
        friend === '개구리' ? <path d="M34 59q16 22 32 0" fill="none"/> : <>
          <path d="M46 60h8l-4 4Z" fill={ink}/>
          <path d="M40 67q5 7 10-2 5 9 10 2" fill="none" strokeWidth="2.6"/>
        </>}
    </svg>
  );
}
