import { Icon } from '../Icon.jsx';
import { LogoMark } from '../LogoMark.jsx';
import { demoDay, sum } from '../../lib/demoEnergy.js';

const NOW = 16;
const hours = demoDay();
const now = hours[NOW];
const soFar = hours.slice(0, NOW + 1);
const whole = (value) => Math.round(value).toLocaleString('en-US');

const NAV = [['overview', 'Overview'], ['facilities', 'Facilities'], ['monitoring', 'Monitoring'], ['assets', 'Assets'], ['forecasting', 'Forecasting'], ['optimization', 'Optimization'], ['reports', 'Reports'], ['notifications', 'Alerts']];
const TILES = [
  { label: 'Consumption today', value: whole(sum(soFar, 'demand')), unit: 'kWh', note: `Demand now ${whole(now.demand)} kW` },
  { label: 'Current generation', value: whole(now.generation), unit: 'kW', note: 'Solar, on site' },
  { label: 'Cost savings today', value: `$${whole(sum(soFar, 'costGridOnly') - sum(soFar, 'cost'))}`, unit: '', note: 'Compared with grid only' },
  { label: 'Solar today', value: whole(sum(soFar, 'generation')), unit: 'kWh', note: `${whole(sum(soFar, 'solar') / sum(soFar, 'demand') * 100)}% of demand covered` },
  { label: 'Grid import', value: whole(now.grid), unit: 'kW', note: `${whole(sum(soFar, 'grid'))} kWh today` },
  { label: 'Battery charge', value: whole(now.batteryPct), unit: '%', note: 'Held for 17:00 peak', meter: now.batteryPct },
];
const ASSETS = [
  { icon: 'grid', name: 'Utility grid', value: `${whole(now.grid)} kW`, status: 'Online' },
  { icon: 'solar', name: 'Rooftop solar', value: `${whole(now.generation)} kW`, status: 'Online' },
  { icon: 'battery', name: 'Battery bank', value: `${whole(now.batteryPct)}%`, status: 'Online' },
  { icon: 'generator', name: 'Generator 1', value: '0 kW', status: 'Standby' },
];

const CHART = { left: 30, right: 384, top: 8, bottom: 172, maxKw: 400 };
const x = (hour) => CHART.left + hour / 23 * (CHART.right - CHART.left);
const y = (kw) => CHART.bottom - kw / CHART.maxKw * (CHART.bottom - CHART.top);
const line = (key, from, to) => hours.slice(from, to + 1).map((row, index) => `${index ? 'L' : 'M'}${x(from + index).toFixed(1)} ${y(row[key]).toFixed(1)}`).join('');

export function DashboardPreview() {
  return (
    <figure className="preview" dir="ltr">
      <div className="preview-window" role="img" aria-label="OptiPower overview with sample data: consumption, generation, battery charge, grid import, savings and asset status for one plant.">
        <div className="preview-side">
          <span className="preview-brand"><LogoMark size={18} /> OptiPower</span>
          {NAV.map(([icon, label]) => <span key={icon} className={icon === 'overview' ? 'preview-nav preview-nav-on' : 'preview-nav'}><Icon name={icon} size={13} />{label}</span>)}
        </div>
        <div className="preview-main">
          <div className="preview-head">
            <div><strong>Energy Overview</strong><span>Northside Plant · Today, {now.time}</span></div>
            <span className="preview-tag">Sample data</span>
          </div>
          <div className="preview-tiles">
            {TILES.map(({ label, value, unit, note, meter }) => (
              <div key={label}>
                <span>{label}</span>
                <b>{value}{unit && <small> {unit}</small>}</b>
                {meter ? <i className="preview-meter"><i style={{ width: `${meter}%` }} /></i> : null}
                <em>{note}</em>
              </div>
            ))}
          </div>
          <div className="preview-row">
            <div className="preview-chart">
              <div className="preview-title"><strong>Consumption and solar</strong><span className="preview-key preview-key-demand">Demand</span><span className="preview-key preview-key-solar">Solar</span></div>
              <svg viewBox="0 0 392 190">
                {[0, 200, 400].map((kw) => <g key={kw}><path d={`M${CHART.left} ${y(kw)}H${CHART.right}`} stroke="#e5e9ee" /><text x="24" y={y(kw) + 3.5} textAnchor="end">{kw}</text></g>)}
                {[0, 6, 12, 18, 23].map((hour) => <text key={hour} x={x(hour)} y="187" textAnchor={hour === 0 ? 'start' : hour === 23 ? 'end' : 'middle'}>{hours[hour].time}</text>)}
                <g className="preview-draw">
                  <path d={`${line('solar', 0, NOW)}V${CHART.bottom}H${CHART.left}Z`} fill="#b5e853" fillOpacity=".55" />
                  <path d={line('solar', 0, NOW)} fill="none" stroke="#7fb22c" strokeWidth="1.8" />
                  <path d={line('demand', 0, NOW)} fill="none" stroke="#101827" strokeWidth="2" />
                  <path d={line('demand', NOW, 23)} fill="none" stroke="#101827" strokeWidth="1.6" strokeDasharray="4 4" opacity=".5" />
                </g>
                <path d={`M${x(NOW)} ${CHART.top}V${CHART.bottom}`} stroke="#94a3b8" strokeDasharray="2 3" />
                <text x={x(NOW) + 6} y="16">Forecast</text>
              </svg>
            </div>
            <div className="preview-assets">
              <div className="preview-title"><strong>Assets</strong></div>
              {ASSETS.map(({ icon, name, value, status }) => (
                <div key={name}><Icon name={icon} size={15} /><span>{name}<em className={status === 'Online' ? 'is-online' : ''}>{status}</em></span><b>{value}</b></div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}
