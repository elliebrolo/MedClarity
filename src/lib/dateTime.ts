/**
 * Always returns the user's LOCAL calendar date as YYYY-MM-DD (never UTC).
 */
export function getLocalTodayDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLocalTimeHHMM(now = new Date()): string {
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export function getLocalIsoTimestamp(now = new Date()): string {
  const date = getLocalTodayDate(now);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${date}T${hh}:${mm}:${ss}`;
}

export function addDaysToLocalDate(localDate: string, deltaDays: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return getLocalTodayDate(dt);
}

export function formatReadableDate(localDate: string, todayStr = getLocalTodayDate()): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return localDate;
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const formatted = dt.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  if (localDate === todayStr) return `Today, ${formatted}`;
  const yesterday = addDaysToLocalDate(todayStr, -1);
  if (localDate === yesterday) return `Yesterday, ${formatted}`;
  return formatted;
}

export function formatShortDateLabel(localDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return localDate;
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function formatTime12h(hhmmOrIso: string | null | undefined): string {
  if (!hhmmOrIso) return '';
  let hhmm = hhmmOrIso.trim();
  const isoMatch = /T(\d{2}:\d{2})/.exec(hhmm);
  if (isoMatch) {
    hhmm = isoMatch[1];
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!match) return hhmmOrIso;
  const h = Number(match[1]);
  const min = match[2];
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${min} ${suffix}`;
}

export function extractHHMMFromIso(iso: string): string {
  const m = /T(\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : iso.slice(0, 5);
}
