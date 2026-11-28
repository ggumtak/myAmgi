import type { ComponentType, ReactNode } from 'react';
import {
  IconBook,
  IconChevronRight,
  IconKeyboard,
  IconSync,
  type IconProps,
} from '../../ui';
import { IconArchive, IconInfo, IconPalette, IconWrench } from './settingsIcons';
import { SETTINGS_PAGES, type SettingsPageId } from './settingsPages';

export interface SettingsCategorySummary {
  /** One short live status line (≤ ~20 Korean characters). */
  text: string;
  /** Needs attention (sync error, update available): a dot + emphasised text. */
  alert?: boolean;
}

export interface SettingsHomeProps {
  summaries: Record<SettingsPageId, SettingsCategorySummary>;
  onOpen: (id: SettingsPageId) => void;
}

const CATEGORY_LOOK: Record<
  SettingsPageId,
  { icon: ComponentType<IconProps>; tone: string }
> = {
  sync: { icon: IconSync, tone: 'amgi-tone-blue' },
  study: { icon: IconBook, tone: 'amgi-tone-green' },
  keys: { icon: IconKeyboard, tone: 'amgi-tone-purple' },
  display: { icon: IconPalette, tone: 'amgi-tone-orange' },
  backup: { icon: IconArchive, tone: 'amgi-tone-pink' },
  tools: { icon: IconWrench, tone: 'amgi-settings-tone-neutral' },
  about: { icon: IconInfo, tone: 'amgi-settings-tone-neutral' },
};

/** `#/settings`: one card, one row per category (icon tile · title · status · chevron). */
export function SettingsHome({ summaries, onOpen }: SettingsHomeProps) {
  return (
    <nav className="amgi-card amgi-card-list amgi-settings-cats" aria-label="설정 분류">
      {SETTINGS_PAGES.map(({ id, title }) => {
        const look = CATEGORY_LOOK[id];
        const Icon = look.icon;
        const summary = summaries[id];
        let status: ReactNode = summary.text;
        if (summary.alert) {
          status = (
            <>
              <span className="amgi-settings-alert-dot" aria-hidden="true" />
              {summary.text}
            </>
          );
        }
        return (
          <button
            key={id}
            type="button"
            className="amgi-row amgi-settings-cat"
            onClick={() => onOpen(id)}
          >
            <span className={`amgi-tile amgi-settings-cat-tile ${look.tone}`} aria-hidden="true">
              <Icon size={22} strokeWidth={2.4} />
            </span>
            <span className="amgi-row-text">
              <span className="amgi-row-title">{title}</span>
              <span
                className={`amgi-row-desc amgi-settings-cat-status ${summary.alert ? 'is-alert' : ''}`.trim()}
              >
                {status}
              </span>
            </span>
            <span className="amgi-row-control">
              <IconChevronRight size={20} />
            </span>
          </button>
        );
      })}
    </nav>
  );
}
