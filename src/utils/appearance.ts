export interface AppearanceSettings {
  accentColor: string;
  fontFamily: 'sans' | 'serif' | 'mono';
  fontSize: 'compact' | 'normal' | 'large' | number;
  themeMode: 'system' | 'light' | 'dark';
  smartTypography?: boolean;
  autoSortTasks?: boolean;
}

export const DEFAULT_NOTE_FONT_SIZE = 14;
export const MIN_NOTE_FONT_SIZE = 12;
export const MAX_NOTE_FONT_SIZE = 26;

export function resolveNoteFontSize(fontSize?: AppearanceSettings['fontSize']): number {
  if (typeof fontSize === 'number' && Number.isFinite(fontSize)) {
    return Math.min(MAX_NOTE_FONT_SIZE, Math.max(MIN_NOTE_FONT_SIZE, Math.round(fontSize)));
  }
  if (fontSize === 'compact') return 13;
  if (fontSize === 'large') return 16;
  return DEFAULT_NOTE_FONT_SIZE;
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  accentColor: '#EAB308',
  fontFamily: 'sans',
  fontSize: 'normal',
  themeMode: 'system',
  smartTypography: true,
  autoSortTasks: false
};

export const ACCENT_PALETTES = [
  { id: 'amber', name: 'Apple Amber', color: '#EAB308', hover: '#CA8A04', onSolid: '#1C1C1E' },
  { id: 'blue', name: 'Ocean Blue', color: '#3B82F6', hover: '#2563EB', onSolid: '#FFFFFF' },
  { id: 'green', name: 'Forest Green', color: '#10B981', hover: '#059669', onSolid: '#FFFFFF' },
  { id: 'orange', name: 'Warm Orange', color: '#F97316', hover: '#EA580C', onSolid: '#FFFFFF' },
  { id: 'purple', name: 'Royal Purple', color: '#8B5CF6', hover: '#7C3AED', onSolid: '#FFFFFF' },
  { id: 'rose', name: 'Rose Crimson', color: '#F43F5E', hover: '#E11D48', onSolid: '#FFFFFF' },
  { id: 'slate', name: 'Graphite Slate', color: '#64748B', hover: '#475569', onSolid: '#FFFFFF' },
];

export function getContrastInk(hex: string): '#1C1C1E' | '#FFFFFF' {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? '#1C1C1E' : '#FFFFFF';
    }
  }
  return '#FFFFFF';
}

export function loadAppearanceSettings(): AppearanceSettings {
  try {
    const saved = localStorage.getItem('scribe_appearance');
    if (saved) return { ...DEFAULT_APPEARANCE, ...JSON.parse(saved) };
  } catch {}
  return { ...DEFAULT_APPEARANCE };
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return hex;
}

export function applyAppearanceToDocument(settings: AppearanceSettings, isDark: boolean): void {
  const root = document.documentElement;
  const accent = settings.accentColor || DEFAULT_APPEARANCE.accentColor;
  const found = ACCENT_PALETTES.find(p => p.color.toLowerCase() === accent.toLowerCase());
  const hoverColor = found ? found.hover : accent;
  const onSolid = found ? found.onSolid : getContrastInk(accent);

  root.style.setProperty('--accent-color', accent);
  root.style.setProperty('--accent-hover', hoverColor);
  root.style.setProperty('--accent-on-solid', onSolid);
  root.style.setProperty('--note-font-size', `${resolveNoteFontSize(settings.fontSize)}px`);
  root.style.setProperty('--accent-light', hexToRgba(accent, isDark ? 0.22 : 0.14));
  root.style.setProperty('--accent-border', hexToRgba(accent, isDark ? 0.45 : 0.32));
  root.style.setProperty('--card-active', hexToRgba(accent, isDark ? 0.25 : 0.22));
  root.style.setProperty('--selection-bg', hexToRgba(accent, isDark ? 0.35 : 0.25));
  root.classList.toggle('dark', isDark);
}

