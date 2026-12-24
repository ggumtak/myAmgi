import { IconCheck } from '../ui';

export function Check({ done }: { done: boolean }) {
  return (
    <span className={`jlpt-check${done ? ' is-done' : ''}`} aria-hidden="true">
      {done && <IconCheck size={16} />}
    </span>
  );
}
