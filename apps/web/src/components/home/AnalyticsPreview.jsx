import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useLocale } from '../../lib/LocaleContext.jsx';
import { demoDay, demoWeek, sum } from '../../lib/demoEnergy.js';

const COLORS = { solar: '#b5e853', battery: '#7b93b4', grid: '#101827', muted: '#94a3b8' };
const day = demoDay();
const week = demoWeek();
const whole = (value) => Math.round(value).toLocaleString('en-US');
const weekSavings = sum(week, 'costGridOnly') - sum(week, 'cost');
const peakWithoutBattery = Math.max(...day.map((hour) => hour.demand - hour.solar));
const peakWithBattery = Math.max(...day.map((hour) => hour.grid));

const OPPORTUNITIES = [
  { title: 'Use the battery during peak hours', text: 'Stored solar replaces grid power from 17:00, when it costs the most.', value: `$${whole(sum(day, 'batteryValue'))}`, unit: 'per day' },
  { title: 'Lower the evening grid peak', text: `Peak of ${whole(peakWithBattery)} kW instead of ${whole(peakWithoutBattery)} kW with the same battery schedule.`, value: `${whole(peakWithoutBattery - peakWithBattery)} kW`, unit: 'lower' },
  { title: 'Refuel Generator 1', text: 'Backup is available, but the tank is running low.', value: '18%', unit: 'fuel left' },
];

const axis = { tickLine: false, axisLine: false, tick: { fill: '#64748b', fontSize: 12 } };
const animation = { animationDuration: 700 };

function Key({ items }) {
  return <ul className="chart-key">{items.map(([color, label]) => <li key={label}><i style={{ background: color }} />{label}</li>)}</ul>;
}

export function AnalyticsPreview() {
  const { t } = useLocale();
  const tooltip = (unit) => <Tooltip formatter={(value, name) => [unit === '$' ? `$${whole(value)}` : `${whole(value)} ${unit}`, t(name)]} contentStyle={{ border: '1px solid #dbe1e8', borderRadius: 6, fontSize: 13 }} cursor={{ stroke: '#94a3b8', fill: '#f1f4f7' }} />;
  return (
    <div className="analytics">
      <section className="analytics-wide">
        <header><h3>Energy consumption over time</h3><Key items={[[COLORS.solar, 'Solar'], [COLORS.battery, 'Battery'], [COLORS.grid, 'Grid']]} /></header>
        <div className="analytics-chart analytics-tall" dir="ltr">
          <ResponsiveContainer>
            <AreaChart data={day} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#e8ecf1" />
              <XAxis dataKey="time" interval={5} {...axis} /><YAxis width={58} unit=" kW" ticks={[0, 100, 200, 300, 400]} {...axis} />
              {tooltip('kW')}
              <Area type="monotone" dataKey="grid" name="Grid" stackId="a" stroke="none" fill={COLORS.grid} fillOpacity={0.9} {...animation} />
              <Area type="monotone" dataKey="battery" name="Battery" stackId="a" stroke="none" fill={COLORS.battery} fillOpacity={1} {...animation} />
              <Area type="monotone" dataKey="solar" name="Solar" stackId="a" stroke="none" fill={COLORS.solar} fillOpacity={1} {...animation} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section>
        <header><h3>Solar and grid contribution</h3><Key items={[[COLORS.solar, 'Solar and battery'], [COLORS.grid, 'Grid']]} /></header>
        <div className="analytics-chart" dir="ltr">
          <ResponsiveContainer>
            <BarChart data={week} margin={{ top: 8, right: 0, left: 0, bottom: 0 }} barCategoryGap="32%">
              <CartesianGrid vertical={false} stroke="#e8ecf1" />
              <XAxis dataKey="day" tickFormatter={t} {...axis} /><YAxis width={58} tickFormatter={(value) => `${value / 1000} MWh`} {...axis} />
              {tooltip('kWh')}
              <Bar dataKey="grid" name="Grid" stackId="a" fill={COLORS.grid} {...animation} />
              <Bar dataKey="onSite" name="Solar and battery" stackId="a" fill={COLORS.solar} {...animation} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section>
        <header><h3>Energy cost per day</h3><Key items={[[COLORS.muted, 'Grid only'], [COLORS.grid, 'With solar and battery']]} /></header>
        <div className="analytics-chart" dir="ltr">
          <ResponsiveContainer>
            <LineChart data={week} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#e8ecf1" />
              <XAxis dataKey="day" tickFormatter={t} padding={{ left: 12, right: 12 }} {...axis} /><YAxis width={58} tickFormatter={(value) => `$${whole(value)}`} {...axis} />
              {tooltip('$')}
              <Line type="monotone" dataKey="costGridOnly" name="Grid only" stroke={COLORS.muted} strokeWidth={2} strokeDasharray="5 5" dot={false} {...animation} />
              <Line type="monotone" dataKey="cost" name="With solar and battery" stroke={COLORS.grid} strokeWidth={2.5} dot={{ r: 3, fill: COLORS.grid }} {...animation} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="analytics-wide analytics-advice">
        <header><h3>Optimization opportunities</h3><p><strong>${whole(weekSavings)}</strong> <span>saved this week compared with grid only</span></p></header>
        <ul>{OPPORTUNITIES.map(({ title, text, value, unit }) => <li key={title}><div><h4>{title}</h4><p>{text}</p></div><p className="analytics-value"><strong>{value}</strong> <span>{unit}</span></p></li>)}</ul>
      </section>
    </div>
  );
}
