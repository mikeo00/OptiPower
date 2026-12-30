// Prefers "0.15/kWh", then "$0.15", then a lone or decimal number, so the 2 in
// "Plan 2 ($0.15/kWh)" is not read as a price. Unknown prices return null.
export function tariffRate(text) {
  const value = String(text ?? '');
  const match = value.match(/(\d+(?:\.\d+)?)\s*\/\s*kWh/i) ??
    value.match(/\$\s*(\d+(?:\.\d+)?)/) ??
    value.match(/^\s*(\d+)\s*$/) ??
    value.match(/(\d*\.\d+)/);
  return match ? Number(match[1]) : null;
}

export function isHourInPeak(hour, startHour, endHour) {
  if (startHour <= endHour) return hour >= startHour && hour <= endHour;
  return hour >= startHour || hour <= endHour;
}

export function timeOfUseRate(hour, plan) {
  if (isHourInPeak(hour, plan.peakStartHour, plan.peakEndHour)) return plan.peakRate;
  return hour >= 7 && hour <= 22 ? plan.shoulderRate : plan.offPeakRate;
}

const formatters = new Map();
export function localParts(date, timeZone = 'UTC') {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    } catch {
      formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    }
    formatters.set(timeZone, formatter);
  }
  const [day, hour] = formatter.format(date).split(' ');
  return { day, hour: Number(hour) };
}

// A provider plan sets the price only after the provider approves the connection.
export function hourlyRate(facility, date) {
  const plan = facility?.providerConnectionStatus === 'APPROVED' ? facility.providerTariffPlan : null;
  if (plan && [plan.offPeakRate, plan.shoulderRate, plan.peakRate].every((rate) => Number(rate) > 0)) {
    return Number(timeOfUseRate(localParts(date, facility.timeZone).hour, plan));
  }
  return tariffRate(facility?.energyTariff);
}
