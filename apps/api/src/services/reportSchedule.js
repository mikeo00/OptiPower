export function nextReportRunAt(frequency, from = new Date()) {
  const next = new Date(from);
  if (frequency === 'DAILY') next.setUTCDate(next.getUTCDate() + 1);
  else if (frequency === 'MONTHLY') {
    next.setUTCMonth(next.getUTCMonth() + 1);
    // 31 January + 1 month overflows into March, so step back to the last day of February.
    if (next.getUTCDate() !== from.getUTCDate()) next.setUTCDate(0);
  } else next.setUTCDate(next.getUTCDate() + 7);
  return next;
}

export function reportPeriodStart(frequency, end) {
  const days = frequency === 'DAILY' ? 1 : frequency === 'MONTHLY' ? 30 : 7;
  return new Date(end.getTime() - days * 86400000);
}
