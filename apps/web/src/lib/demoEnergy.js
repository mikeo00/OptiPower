// Illustrative data for the home page. One model feeds every number and chart, so they agree with each other.
const DEMAND_KW = [208, 200, 192, 192, 200, 220, 256, 296, 336, 360, 368, 376, 376, 368, 360, 352, 344, 336, 328, 312, 288, 264, 240, 220];
const SOLAR_PEAK_KW = 480;
const BATTERY = { capacityKwh: 600, powerKw: 120, efficiency: 0.9, reserve: 0.2 };
const isPeak = (hour) => hour >= 17 && hour < 22;
const rate = (hour) => (isPeak(hour) ? 0.27 : hour >= 7 && hour < 17 ? 0.16 : 0.11);
export const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

// Solar serves demand first, its surplus is stored, and the battery is kept for the expensive evening hours.
export function demoDay(sunshine = 1) {
  const reserveKwh = BATTERY.capacityKwh * BATTERY.reserve;
  let storedKwh = reserveKwh;
  return DEMAND_KW.map((demand, hour) => {
    const generation = SOLAR_PEAK_KW * sunshine * Math.max(0, Math.sin((hour - 6) / 12 * Math.PI));
    const solar = Math.min(generation, demand);
    const charge = Math.min(generation - solar, BATTERY.powerKw, (BATTERY.capacityKwh - storedKwh) / BATTERY.efficiency);
    const battery = isPeak(hour) ? Math.min(demand - solar, BATTERY.powerKw, (storedKwh - reserveKwh) * BATTERY.efficiency) : 0;
    storedKwh += charge * BATTERY.efficiency - battery / BATTERY.efficiency;
    const grid = demand - solar - battery;
    return {
      time: `${String(hour).padStart(2, '0')}:00`, demand, generation, solar, battery, grid,
      batteryPct: storedKwh / BATTERY.capacityKwh * 100,
      cost: grid * rate(hour), costGridOnly: demand * rate(hour), batteryValue: battery * rate(hour),
    };
  });
}

export function demoWeek() {
  const sunshine = { Mon: 0.9, Tue: 1, Wed: 0.55, Thu: 0.35, Fri: 0.8, Sat: 1, Sun: 0.95 };
  return Object.entries(sunshine).map(([day, factor]) => {
    const hours = demoDay(factor);
    return {
      day,
      onSite: sum(hours, 'solar') + sum(hours, 'battery'),
      grid: sum(hours, 'grid'),
      cost: sum(hours, 'cost'),
      costGridOnly: sum(hours, 'costGridOnly'),
    };
  });
}
