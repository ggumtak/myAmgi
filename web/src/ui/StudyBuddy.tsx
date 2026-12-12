/** The same little sprout reader on the goal, first-run and completion screens. */
export function StudyBuddy({ celebrate = false }: { celebrate?: boolean }) {
  return (
    <svg className="amgi-buddy" viewBox="0 0 200 165" fill="none" aria-hidden="true">
      <ellipse cx="102" cy="149" rx="76" ry="9" fill="#136951" opacity=".14" />
      <g fill="#ffc443" stroke="#efa323" strokeWidth="1.7" strokeLinejoin="round">
        <path d="m25 48 3 9 8 3-8 3-3 9-3-9-8-3 8-3zM170 24l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
        <path d="m54 19 2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />
      </g>
      <g stroke="#12574e" strokeWidth="3.4" strokeLinejoin="round" strokeLinecap="round">
        {/* Back, tail and little scalloped spines */}
        <path fill="#1bb088" d="M139 58q28-4 16 18 22 2 10 18 19 6 4 19l-37-5z" />
        <path fill="#4ddb9f" d="M119 132q31 28 62-9 13-19-3-26-5 16-23 13l-23-17z" />
        <path fill="#24bf90" d="M126 129q27 19 53-7-16 28-47 16z" stroke="none" />
        <path fill="#55dfa6" d="M67 91q-28 51 21 55h38q41-4 18-57z" />
        <path fill="#fff4c9" stroke="none" d="M78 140q-4-39 22-38 29 2 28 39z" />
        <path fill="#55dfa6" d="M99 31C58 28 36 52 39 83c1 22 17 32 54 31 44 2 67-8 61-42-4-25-26-41-55-41Z" />
        <path fill="#29c18f" stroke="none" d="M130 42q34 28 17 56-10 12-35 13 50-19 18-69Z" />
        <path fill="#c6ffcd" stroke="none" d="M54 58q2-10 14-12 5 1 2 5l-10 9q-7 3-6-2Z" />
        {/* Sprout */}
        <path fill="#abeb57" d="M101 31Q79 35 76 13q19-2 25 18Z" />
        <path fill="#77d946" d="M101 31Q103 6 130 6q-3 24-29 25Z" />
        <path d="m101 31 1 6" />
        <ellipse cx="56" cy="87" rx="9" ry="5" fill="#ff9985" stroke="none" />
        <ellipse cx="128" cy="87" rx="9" ry="5" fill="#ff9985" stroke="none" />
        {celebrate ? (
          <path d="M58 78q6-15 15 0m35 0q8-15 15 0" stroke="#153d43" strokeWidth="5" />
        ) : (
          <g fill="#163e43" stroke="none">
            <rect x="61" y="66" width="11" height="17" rx="5.5" />
            <rect x="110" y="66" width="11" height="17" rx="5.5" />
            <g fill="white"><circle cx="65" cy="70" r="2.3" /><circle cx="114" cy="70" r="2.3" /></g>
          </g>
        )}
        <path d="M82 84q9 3 18 0-1 13-10 11-7-1-8-11Z" fill="#ff8577" stroke="#153d43" />
        <path fill="#5de5ac" d="M63 125c-16-22-33-5-19 15s39 5 19-15ZM130 125c17-22 36-5 20 15s-39 5-20-15Z" />
        <g fill="#fff4c9" stroke="none">
          <ellipse cx="55" cy="134" rx="7" ry="10" transform="rotate(-29 55 134)" />
          <ellipse cx="139" cy="134" rx="7" ry="10" transform="rotate(29 139 134)" />
        </g>
        {celebrate ? (
          <path d="m96 93 11 17 21 4-14 16 2 21-20-9-19 9 2-21-15-16 21-4z" fill="#ffd14a" stroke="#8a5e21" />
        ) : (
          <g stroke="#244b77">
            <path d="M54 103q21-9 39 6 18-15 39-6l-8 32H63z" fill="#fffdf5" />
            <path d="m48 106 45 9 45-9-12 37-33 9-34-9Z" fill="#548bf9" />
            <path d="m93 115 45-9-12 37-33 9Z" fill="#3971dc" />
            <path d="m112 120 3 6 6 1-5 5 1 6-6-3-6 3 1-7-4-4 7-1z" stroke="none" fill="#ffdc5b" />
          </g>
        )}
        <path fill="#55dfa6" d={celebrate
          ? 'M72 128c-21 5-29-20-12-18 14 1 26 13 12 18ZM120 128c21 5 29-20 12-18-14 1-26 13-12 18Z'
          : 'M47 112c21-5 23 16 7 16q-16 1-7-16ZM141 112c-21-5-23 16-7 16q16 1 7-16Z'} />
      </g>
    </svg>
  );
}
