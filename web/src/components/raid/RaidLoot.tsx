import { useEffect, useState } from 'react';
import { JOBS, jobTier, levelInfo } from './raidRules';
import type { RaidReviewer } from './useRaidReviewer';
import './raid.css';

const COUNT_UP_MS = 600;

/** Counts from 0 to `target` once (spec §4); shows the number at once without motion. */
function useCountUp(target: number, animate: boolean): number {
  const [shown, setShown] = useState(animate ? 0 : target);
  useEffect(() => {
    if (!animate) {
      setShown(target);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / COUNT_UP_MS);
      setShown(Math.round(target * (1 - (1 - t) ** 3)));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, animate]);
  return shown;
}

function Stat({ label, value, animate, prefix = '' }: { label: string; value: number; animate: boolean; prefix?: string }) {
  const shown = useCountUp(value, animate);
  return (
    <div className="raid-loot-stat">
      <span className="raid-loot-num tabular">
        {prefix}
        {shown.toLocaleString()}
      </span>
      <span className="raid-loot-label">{label}</span>
    </div>
  );
}

/** "오늘의 전리품" on the end-of-queue screen: what this session brought in. */
export function RaidLoot({ raid, onForge }: { raid: RaidReviewer; onForge: () => void }) {
  const { loot, motion, state, startLevel } = raid;
  const lv = levelInfo(state.xp);
  const newJob = jobTier(lv.level) > jobTier(startLevel) ? JOBS[jobTier(lv.level)] : null;
  if (loot.answers === 0) return null;
  return (
    <section className="amgi-card raid-loot" aria-label="오늘의 전리품">
      <h3 className="raid-loot-title">오늘의 전리품</h3>
      <div className="raid-loot-grid">
        <Stat label="입힌 피해" value={loot.damage} animate={motion} />
        <Stat label={loot.bosses > 0 ? `처치 (보스 ${loot.bosses})` : '처치'} value={loot.kills} animate={motion} />
        <Stat label="최고 콤보" value={loot.bestCombo} animate={motion} />
        <Stat label="골드" value={loot.gold} animate={motion} prefix="+" />
        <Stat label="코어" value={loot.cores} animate={motion} prefix="+" />
        <Stat label="경험치" value={loot.xp} animate={motion} prefix="+" />
      </div>
      <div className="raid-levelbar">
        <div className="raid-levelbar-row tabular">
          <span>Lv {lv.level}</span>
          <span>
            {lv.into.toLocaleString()} / {lv.need.toLocaleString()}
          </span>
        </div>
        <div
          className="amgi-progress amgi-progress-sm"
          role="progressbar"
          aria-label="다음 레벨까지"
          aria-valuemin={0}
          aria-valuemax={lv.need}
          aria-valuenow={lv.into}
        >
          <div className="amgi-progress-fill" style={{ width: `${(100 * lv.into) / lv.need}%` }} />
        </div>
      </div>
      {newJob ? (
        <p className="raid-news">전직! 이제 {newJob}입니다. 새 스킬을 배울 수 있어요.</p>
      ) : (
        lv.level > startLevel && <p className="raid-news tabular">레벨 업! Lv {startLevel} → Lv {lv.level}</p>
      )}
      <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-block" onClick={onForge}>
        대장간 가기
      </button>
    </section>
  );
}
