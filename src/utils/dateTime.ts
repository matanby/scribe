import { useEffect, useState } from 'react';

export interface DateTimePreferences {
  locale?: string;
  hour12?: boolean;
}

let currentPrefs: DateTimePreferences = {};
const listeners = new Set<(prefs: DateTimePreferences) => void>();
let focusListenerAttached = false;

async function refreshDateTimePreferences(): Promise<void> {
  try {
    const next = await window.scribeAPI?.getDateTimePreferences?.();
    if (!next) return;
    if (next.locale !== currentPrefs.locale || next.hour12 !== currentPrefs.hour12) {
      currentPrefs = next;
      listeners.forEach(listener => listener(currentPrefs));
    }
  } catch {}
}

function ensureFocusSync() {
  if (focusListenerAttached || typeof window === 'undefined') return;
  focusListenerAttached = true;
  window.addEventListener('focus', () => {
    void refreshDateTimePreferences();
  });
}

export function useSystemDateTimePreferences(): DateTimePreferences {
  const [prefs, setPrefs] = useState<DateTimePreferences>(() => currentPrefs);

  useEffect(() => {
    ensureFocusSync();
    const onChange = (next: DateTimePreferences) => setPrefs(next);
    listeners.add(onChange);
    void refreshDateTimePreferences();
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  return prefs;
}

export function is24HourClock(prefs: DateTimePreferences = currentPrefs): boolean {
  if (prefs.hour12 === false) return true;
  if (prefs.hour12 === true) return false;
  try {
    const resolved = new Intl.DateTimeFormat(prefs.locale, { hour: 'numeric' }).resolvedOptions();
    return resolved.hour12 === false;
  } catch {
    return false;
  }
}

export function formatTime(timestamp: number, prefs: DateTimePreferences = currentPrefs): string {
  const date = new Date(timestamp);
  const use24 = is24HourClock(prefs);
  return date.toLocaleTimeString(prefs.locale, {
    hour: use24 ? '2-digit' : 'numeric',
    minute: '2-digit',
    ...(prefs.hour12 !== undefined ? { hour12: prefs.hour12 } : {})
  });
}

export function formatNoteHeaderDate(timestamp: number, prefs: DateTimePreferences = currentPrefs): string {
  const date = new Date(timestamp);
  const datePart = date.toLocaleDateString(prefs.locale, { month: 'long', day: 'numeric', year: 'numeric' });
  const timePart = formatTime(timestamp, prefs);
  return `${datePart} at ${timePart}`;
}

export function formatListDate(timestamp: number, prefs: DateTimePreferences = currentPrefs): string {
  const date = new Date(timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return formatTime(timestamp, prefs);
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return 'Yesterday';
  }

  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString(prefs.locale, { month: 'short', day: 'numeric' });
  }

  return date.toLocaleDateString(prefs.locale, { year: '2-digit', month: 'short', day: 'numeric' });
}

export function formatHistoryDate(timestamp: number, prefs: DateTimePreferences = currentPrefs): string {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const day = date.toDateString() === today.toDateString()
    ? 'Today'
    : date.toDateString() === yesterday.toDateString()
    ? 'Yesterday'
    : date.toLocaleDateString(prefs.locale, {
        month: 'short',
        day: 'numeric',
        ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {})
      });
  return `${day}, ${formatTime(timestamp, prefs)}`;
}

export function formatFullDateTime(timestamp: number, prefs: DateTimePreferences = currentPrefs): string {
  const date = new Date(timestamp);
  const use24 = is24HourClock(prefs);
  return date.toLocaleString(prefs.locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: use24 ? '2-digit' : 'numeric',
    minute: '2-digit',
    ...(prefs.hour12 !== undefined ? { hour12: prefs.hour12 } : {})
  });
}
