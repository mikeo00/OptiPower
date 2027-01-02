/** One decimal at most; missing values stay missing. */
export const round1 = (value) => value == null ? null : Math.round(Number(value) * 10) / 10;

export function formatTime(value, timeZone, withDate = false) {
  const options = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(withDate ? { month: 'short', day: 'numeric' } : {}) };
  try { return new Date(value).toLocaleString('en-GB', { ...options, timeZone: timeZone || undefined }); }
  catch { return new Date(value).toLocaleString('en-GB', options); }
}

export const money = (value) => value == null ? 'N/A' : `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const INVOICE_TONE = { PAID: 'success', PENDING: 'warning', VOID: 'neutral' };
