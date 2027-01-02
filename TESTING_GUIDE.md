# OptiPower — How Everything Works & Step-by-Step Testing Guide

This guide explains **what your website does**, **how every number is calculated**, and **exact step-by-step tests** you can run in the browser to prove the calculations are right.

---

## 1. Is the Website Working Properly?

Run `npm run lint`, `npm run build`, and `npm test` to check. The API tests need a migrated PostgreSQL database in `DATABASE_URL`. What was last verified, and what is still open, is in [docs/audit-2026-12.md](docs/audit-2026-12.md).

One important operational detail to know when testing locally:
- If you run `npm run dev`, the **API** (`localhost:4000`) and **Web** (`localhost:5173`) start, **but the background worker does not**.
- To have the system automatically record 10-minute `MODELLED` meter samples and run scheduled reports, also run the worker in a second terminal:
  ```bash
  npm run worker -w @optipower/api
  ```
  *(You do not need the worker if `RABBITMQ_URL` is empty: the API then does this work itself.)*
  *(Or use `docker compose up -d --build` to run `web`, `api`, `worker`, `db`, and `rabbitmq` together.)*

---

## 2. What Your Website Actually Does (The Big Picture)

OptiPower has two types of organizations:

1. **Consumer Organizations** (Hospitals, Hotels, Commercial Centers, Factories, Civilian Buildings):
   - Manage **Facilities** (buildings with location/weather, operating hours, zone loads, and optional grid provider).
   - Manage **Assets** (Solar panels, Battery storage, Diesel/Gas generators, Grid connections, Equipment loads) and interactive **Energy Diagrams**.
   - Track **Monitoring** (live weather-based estimate + saved 10-minute meter samples + anomaly/outage alerts).
   - Run **Forecasting** (predicts future kWh/kW from historical readings) and **Optimization** (advisory 24h dispatch schedule + technician/manager review workflow).
   - Generate **Reports** (CSV/PDF exports + recurring schedules), manage **Notifications/Alerts**, and use **Support** tickets.

2. **Electricity Provider Organizations** (Utilities / Microgrid Operators):
   - Define **Service Cities** (only facilities in those cities can see/pick the provider).
   - Define **Supply Assets** (Grid, Solar, Batteries, Diesel/Gas Generators).
   - Publish **TOU Tariff Plans** (Off-Peak, Shoulder, Peak rates + max kW/Amp contract limit).
   - **Approve/Reject** consumer connection requests (enforcing firm 24/7 capacity limits).
   - Monitor connected customer loads, run **Optimization** for shared supply, and issue **Monthly Checks / Invoices**.

---

## 3. What "Monitoring" Is & How Values Are Calculated

When you open **Energy Monitoring** (`/monitoring`), you see two distinct layers of data:

### Layer A: Live Weather Estimate (Top Card)
Calculated on the fly from your facility's configuration + live weather from Open-Meteo (or a 20 °C / 50% cloud fallback if no city is selected):

- **Facility Demand (`kW`)**:
  - If you added `EQUIPMENT_LOAD` assets: sums each load's `capacityKw * duty * utilization` (where `utilization` depends on outside temperature for HVAC, daylight/schedule for lighting, and building type activity).
  - If you have no `EQUIPMENT_LOAD` assets: uses the **Zone Calculator** (`estimatedBaseLoadKw`), splitting out `hvacKw` (scaled by outside temperature) and `lightingKw` (scaled by daylight/time of day).
  - If the building is outside its configured operating hours (e.g., `Weekdays 08:00-17:00` at night), demand drops to `0 kW` (except `HOSPITAL` and `CIVILIAN`, which stay 24/7).
- **Solar Generation (`kW`)**:
  - At night (`is_day = false`): **`0 kW`**.
  - During the day: `installedSolarKw * (shortwave_radiation_W_m2 / 1000) * 0.82`.
- **Power Dispatch Order**:
  1. **Solar** (private + approved provider) serves demand first.
  2. **Excess Solar** (when Solar > Demand) **charges the Battery** at 90% efficiency (`energyKwh += chargeKw * hours * 0.9`).
  3. **Private Battery** discharges if demand remains (also at 90% efficiency).
  4. **Approved Provider Battery** discharges if demand remains.
  5. **Private Generator** (if online and fuel > 0).
     All provider supply together, solar and battery included, stays within the plan limit. Facilities that share a provider each get a share of its equipment in proportion to the capacity they reserve.
  6. **Approved Provider Generator & Provider Grid** (up to the tariff plan's `maxGridCapacityKw` and facility connection limit).
  7. **Private `GRID_CONNECTION`** (only if you explicitly added a `GRID_CONNECTION` asset).
  8. **Unserved (`kW`)**: Anything left uncovered. If `unservedKw > 0.5 kW`, the system shows `MODELED PARTIAL SUPPLY` / `POWER UNAVAILABLE` and creates a `CRITICAL` **Facility power outage** alert.

### Layer B: Saved Readings & Meter Counter (Bottom Cards & Charts)
- Every 10 minutes, the worker saves one `MODELLED` reading (`consumptionKwh = servedDemandKw / 6`, since 10 minutes = 1/6 hour).
- **Simulated Meter Counter (`kWh`)**: Cumulative sum of `consumptionKwh` across all `MODELLED` readings for the selected facility.
- **Note on Simulation Lab (`/simulation-lab`)**: Samples created in Simulation Lab are tagged `SIMULATED`. They are **excluded** from Overview, Monitoring totals, Forecasting, and Reports so your experiments never corrupt real numbers.

---

## 4. Step-by-Step Tests to Verify Your Website

### Test 1: Private-Only Facility + Zone Load Math
1. Register a **Consumer Organization** (e.g., `Hospital` or `Hotel`).
2. Go to **Facilities → Add facility**:
   - Search and select a city (e.g., `Beirut`) so weather & timezone are set.
   - Leave **Provider** empty.
   - Enable the **Room & Zone Electricity Load Calculator** and enter known numbers (e.g., for Commercial: `10` units × `4.5` kW + `10` kW lighting + `20` kW HVAC = `75 kW` base load).
3. Go to **Assets → Add asset** and add:
   - **Rooftop Solar Panels**: `100` panels × `0.55 kW` = **`55 kW`**.
   - **Battery Storage**: `50 kW` power, `100 kWh` energy capacity, `50%` initial charge.
   - Do **not** add a Grid Connection or Generator yet.
4. Open **Energy Monitoring**:
   - Check the **Live Weather Estimate** card:
     - Outside temperature and solar radiation come from Open-Meteo for your city.
     - During daytime with strong sun, Solar Output > 0; at night, Solar Output = `0.0 kW`.
     - Because there is no Grid Connection or Generator, if Demand > Solar + Battery, you will see **Estimated shortfall (`unservedKw`)** and a critical outage warning.

### Test 2: Verify Solar Charges Battery (Simulation Lab)
1. In **Monitoring**, click **Open Simulation Lab** (available in `dev` mode).
2. Select your facility with **Solar (55+ kW)** and **Battery (e.g. 50% charge)**.
3. Set **Start time** to `10:00` (morning/midday), **Duration** to `4` hours, **Sun strength** to `100%`, **Lighting load** to `0 kW`, **HVAC load** to `0 kW`, and **Generator available** unchecked.
4. Click **Run fast-forward**.
5. **What to verify on the chart**:
   - `Solar output` rises toward midday.
   - While `Solar output > Facility demand`, **`Battery charge (%)` (blue line) increases** toward `100%`.
   - Later, if you run a nighttime start time (e.g., `22:00`), `Solar output` is **`0 kW`**, `Battery charge (%)` **decreases** as it covers demand, and once empty, **`Unserved demand` (red line)** rises and creates a `POWER_OUTAGE` alert in **Notifications**.

#### Try other equipment without touching the real one
The **Test assets** table in Simulation Lab is a copy of the facility's assets.
1. Click **Edit**, **Remove** or **+ Add asset**. The line under the table counts what you changed.
2. Click **Run fast-forward**, then **Test optimizer with these simulated intervals**. Both use the test assets. Open **Assets**: the originals have not changed.
3. Go back to Simulation Lab. Your test assets are still there until you reload the page.
4. **Undo all changes** brings the originals back. **Copy to original assets** asks for confirmation, then changes the real inventory.

A shortage caused by test assets does not create an outage alert. Technicians can copy edits and additions, but only an owner or manager can remove original assets.

### Test 3: Provider Organization + Capacity Reservation + TOU Billing
1. Register a second account as an **Electricity Provider Company** (e.g., `Beirut Microgrid Co`).
2. Go to **Provider grid**:
   - **Cities you serve**: Search `Beirut`, add it, and click **Save coverage**.
   - **Provider supply assets**: Add a `GRID_CONNECTION` (e.g., `1000 A`, 3-phase, `400 V` ≈ `623.5 kW` firm capacity) and/or a `DIESEL_GENERATOR`, then click **Save supply assets**.
   - Note the **Declared firm 24/7 capacity** summary card matches your firm generator + grid kW (solar/battery are excluded from 24/7 firm capacity).
3. Switch to your **Consumer** account → **Facilities → Edit** your Beirut facility:
   - Select `Beirut Microgrid Co` and its tariff plan (`500 kW` limit), then save. Notice status is **PENDING**.
   - Open **Monitoring**: while `PENDING`, the provider's assets do **not** supply your facility.
4. Switch back to the **Provider** account → **Provider grid**:
   - Under **Pending Connection Requests**, click **Accept**.
   - Notice **Committed plan capacity** increases by `500 kW` and **Available for new requests** decreases accordingly.
   - Try issuing a **Monthly Check / Invoice** (e.g., `1000 kWh` × `$0.15` shoulder rate = **`$150`**).
5. Switch back to the **Consumer** account:
   - Open **Notifications** or **Facilities**: click **Pay** on the monthly check (`$150.00`; no money is moved). Verify it shows `PAID` in Facilities and on the provider's page, the alert closes, and the provider gets a confirmation.
   - As the provider's owner or manager, try **Edit**, **Resend** and **Void** on an unpaid check. The next check is sent automatically after the month ends.
   - Open **Optimization**: verify it tells you the **provider** controls shared supply and must run optimization for the connected facility.

### Test 4: Forecasting & Optimization
1. Ensure your facility has **at least 12 non-simulated (`MODELLED` or `SENSOR`) readings** (run `npm run worker -w @optipower/api` or submit readings via API/monitoring).
2. Go to **Forecasting**:
   - Select `Every 10 minutes (next hour)` or `Hourly (24h)` and click **Run forecast job**.
   - Verify the chart shows historical actuals + predicted kWh + upper/lower confidence bounds, and **Predicted Cost** covers purchased energy only, priced per hour when an approved provider plan applies.
3. Go to **Optimization** (for a private-only facility, or from the Provider account for an approved facility):
   - Configure TOU rates (e.g., Off-peak `0.10`, Shoulder `0.18`, Peak `0.35`) and click **Run optimization**.
   - Verify the 24h schedule charges battery during off-peak / excess solar hours and discharges during peak hours, and test the **Technician → Submit work → Manager → Approve** workflow on a recommendation.
   - For ready-made setups that trigger each kind of recommendation, follow [docs/optimization-demo-guide.md](docs/optimization-demo-guide.md).

### Test 5: Alerts, Reports & Support
1. **Notifications** (`/notifications`): Create an alert, mark read, acknowledge, and resolve. Verify unread badge updates in real time.
2. **Reports** (`/reports`): Generate an `ENERGY_CONSUMPTION` report and click **Export CSV** and **Export PDF**. Verify totals match the **Overview** dashboard for the same date range.
3. **Support** (`/support`): Open a ticket (internal or to your approved provider), send a normal reply and an **Internal Note**, and verify real-time updates.
