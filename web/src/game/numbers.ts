import { forecast, rate, UNIT, type Mill } from './work';

// Use a single conversion at the presentation boundary, including inherited fractions and quotes.
export const SCALE = 10_000n;
export const scaleText = () => compact(SCALE);
const units = ['', '만', '억', '조', '경', '해', '자', '양', '구', '간', '정', '재', '극',
  '항하사', '아승기', '나유타', '불가사의', '무량대수'];
const digits = new Intl.NumberFormat('ko-KR');
const groups = (n: bigint) => Math.floor((n.toString().length - 1) / 4);
export const whole = (amount: bigint) => amount * SCALE / UNIT;
export const exact = (amount: bigint) => digits.format(whole(amount));

function compact(n: bigint, price = false) {
  const group = groups(n);
  if (!group) return digits.format(n);
  if (group >= units.length - 1) {
    const s = n.toString();
    return (price ? '약 ' : '') + s[0] + '.' + s.slice(1, 5) + '×10^' + (s.length - 1);
  }
  const place = 10000n ** BigInt(group - 1);
  const main = n / place, tail = main % 10000n;
  const prefix = price && n % place ? '약 ' : '';
  return prefix + digits.format(main / 10000n) + units[group]
    + (tail ? ' ' + digits.format(tail) + units[group - 1] : '');
}

export const priceText = (price: bigint | number) => compact(BigInt(price) * SCALE, true);
export function amountText(n: bigint) {
  if (!n || whole(n)) return compact(whole(n));
  // Only a sub-unit amount needs fractional digits. Keep the first two significant digits.
  let fraction = n * SCALE;
  let zeros = '';
  while (fraction * 10n < UNIT) { fraction *= 10n; zeros += '0'; }
  return '0.' + zeros + (fraction * 100n / UNIT).toString().replace(/0$/, '');
}

export function benefit(s: Mill, power: bigint) {
  const now = s.weight ? rate(s) : forecast(s);
  const after = s.weight ? rate(s, power) : forecast(s, power);
  // Match the jump between the two displayed integers, retaining real sub-unit gains.
  const delta = whole(after) - whole(now);
  const label = delta ? compact(delta) : amountText(after - now);
  return (s.weight ? '초당 +' : '10장에 +') + label + '콩';
}

export function incomeText(s: Mill) {
  return (s.weight ? '초당 ' + amountText(rate(s)) : '10장 더 공부하면 ' + amountText(forecast(s))) + '콩';
}

export function balanceText(s: Mill) {
  return '가진 새김콩 ' + exact(s.bal) + '콩 · ' + incomeText(s);
}

export function walletText(s: Mill) {
  const n = whole(s.bal);
  const group = groups(n);
  const label = compact(n);
  if (!s.weight || group < 2) return label;
  if (group === 2) return label + (n % 10000n ? ' ' + digits.format(n % 10000n) : '');
  const step = whole(rate(s));
  const scientific = group >= units.length - 1;
  const unit = scientific ? 10n ** BigInt(n.toString().length - 5) : 10000n ** BigInt(group - 1);
  if (step >= unit) return label;
  // Follow the group that actually moves. The last four digits can stay fixed
  // indefinitely when the income is a whole multiple of 만 or 억.
  const moving = groups(step);
  const suffix = (i: number) => units[i] ?? '×10^' + i * 4;
  const groupAt = (i: number) => n / 10000n ** BigInt(i) % 10000n;
  // Include the carry. A gain just under 만 would otherwise look like a loss
  // on most ticks of a slow worker with a large inherited balance.
  const connected = !scientific && group - moving <= 4;
  const highest = connected ? group - 2 : moving + 1;
  let value = label + (connected ? ' ' : ' …');
  for (let i = highest; i > moving; --i) {
    value += digits.format(groupAt(i)) + suffix(i) + ' ';
  }
  return value + groupAt(moving).toString().padStart(4, '0') + suffix(moving);
}
