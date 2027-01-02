# Optimization demo guide

Fourteen short scenarios. Each one tells you what to change, what to click, and what you should see.

**Why your own facility may show nothing:** optimization only makes a suggestion when it finds something to improve. Without prices, a battery, or a problem to solve, the answer can be "No useful action was found". That is a correct result, not an error. To see suggestions you have to create a situation worth fixing, and that is what this guide does.

**Two kinds of suggestion:**
- **Use what you have:** shave the peak, move battery charging to cheap hours, run the generator, refuel, inspect.
- **Better equipment (`UPGRADE_…`):** more solar, a bigger battery, a bigger generator. Each one shows a size and, when prices are entered, what it is worth per day. The site does not know what equipment costs, so compare that value with a real quote. Sizes are kept realistic: added panels must fit on 60% of the building area, and added storage is at most two hours of the highest demand.

---

## 1. Prepare the demo (once)

1. Start the website: `docker compose up -d --build`
2. Build a fresh demo account. Choose your own password (12 characters or more):

   ```bash
   docker compose exec -e DEMO_PASSWORD=choose-your-password api npm run demo -w @optipower/api
   ```

   This deletes and rebuilds **only** the demo account. Run it again whenever you want a clean start.
3. Open <http://localhost:5173/login> and sign in as `owner@demo.optipower.local`.
4. In the top bar, choose the facility **Textile Factory**.

We use Textile Factory because it has its own grid connection (no provider) and already has 30 days of history, so you do not have to wait for readings.

| Equipment at the start | Values |
|---|---|
| Rooftop solar | 1100 panels × 0.55 kW = 605 kW, commissioned 2024-04-01, life 25 years |
| Battery storage | 120 kW, 480 kWh |
| Backup diesel generator | 300 kW, **Standby**, 640 of 800 L |
| Utility connection | 300 kW |
| Loads | Production 260 kW, Ventilation 90 kW, Lighting 40 kW |

### The two actions you will repeat

**Change an asset:** Assets → **Asset Inventory** → **Edit** on the row → change the value → **Save changes**.

**Run optimization:** Optimization → **Configure tariffs & constraints** → fill in the form → **Run optimization**.

Use these values every time unless the scenario says otherwise:

| Field | Value |
|---|---|
| Off-peak / Shoulder / Peak | `0.12` / `0.18` / `0.28` |
| Peak start / end hour | `16` / `21` |
| Min / Max battery SoC | `15` / `95` |
| Objective | Balanced |

> **About the numbers.** The results below come from running every scenario on a fresh demo account. Yours will be close but not identical, because the history depends on the day you build the demo. The **type** of suggestion should be the same.
>
> **Before every scenario, set Battery charge (%) to `60`** unless it gives another value. A fresh demo often starts with an almost empty battery, which adds a `BATTERY_CHARGE_CHECK` suggestion.
>
> **Undo your change after each scenario.** Otherwise the next one shows both suggestions. Also run optimization right after editing: every 10 minutes the site updates the battery charge and fuel by itself.

---

## 2. The scenarios

### Scenario 1: Healthy site
- **Change:** set **Battery charge (%)** to `60`. Leave everything else.
- **Run:** Balanced.
- **Expect:** cost about **$521 → $476** a day, and three suggestions:
  - `PEAK_SHAVING`, about **17 kW**
  - `BATTERY_ARBITRAGE`, "Charge the battery in cheap or sunny hours…", worth about **$45** a day
  - `UPGRADE_BATTERY`, "Increase battery storage from 480 to about **960 kWh**", worth about **$45** a day
- **Why:** nothing is broken, but the battery is empty before the expensive hours end, so a bigger one would save more.
- **Keep in mind:** `BATTERY_ARBITRAGE` and `UPGRADE_BATTERY` also show up in most scenarios below that use prices. Each scenario lists what is **new**.

### Scenario 2: Peak shaving with the battery
- **Change:** battery charge `60`.
- **Run:** objective **Peak Demand Shaving**.
- **Expect:** `PEAK_SHAVING`, "Reduce modeled grid peak by about **65 kW**" (238 → 173 kW), saves about $37 a day.
- **Why:** the battery covers the top of every busy hour and lasts until the evening peak ends.
- **Look at:** the 24h schedule chart. The green grid bars stay at the same height from 16:00 to 22:00 instead of following the demand line.

### Scenario 3: A generator cheaper than the grid
- **Change:** set the **Backup diesel generator** status to **Online**.
- **Run:** objective **Minimize Energy Cost**, Generator cost `0.15`, generator dispatch allowed.
- **Expect, among others:**
  - `GENERATOR_DISPATCH`, "Review generator operation for about **16** modeled hours", saves about **$173**
  - `PEAK_SHAVING`, about **17 kW**
- **Now try** Generator cost `0.35`: `GENERATOR_DISPATCH` and `PEAK_SHAVING` disappear, because the generator now costs more than the grid at every hour.
- **Note:** the generator fields only appear when the generator is Online and has fuel. Standby does not count as available.

### Scenario 4: Weak grid, the battery covers the gap
- **Change:** set **Utility connection** capacity to `100` kW. Battery charge `60`. Generator on **Standby**.
- **Run:** Balanced.
- **Expect:** `BATTERY_SUPPORT`, "Use available battery energy to cover unmet load", unmet demand about **1062 → 697 kWh**. Also `GENERATOR_AVAILABILITY`, "Make Backup diesel generator available": you already own one that is big enough, so the site does not tell you to buy another.
- **Why:** the factory needs over 200 kW but the grid gives only 100. Savings show $0 because this is about keeping the power on, not about money.
- **Also works:** set the utility connection to **Offline** (about 2219 → 2039 kWh).

### Scenario 5: Generator almost out of fuel
- **Change:** diesel generator **Fuel remaining (L)** = `120` (15% of 800 L).
- **Run:** Balanced.
- **Expect:** `GENERATOR_REFUEL`, "Check fuel and refill Backup diesel generator".
- **Rule:** appears at **20% of the tank or less**.

### Scenario 6: Low battery
- **Change:** **Battery charge (%)** = `15`.
- **Run:** Balanced.
- **Expect:** `BATTERY_CHARGE_CHECK`, "Check low battery charge and solar charging".
- **Rule:** appears at **20% or less**.

### Scenario 7: Old equipment
- **Change:** Rooftop solar **Commissioned date** = `2001-06-01`. Keep the service life at `25` years.
- **Run:** Balanced.
- **Expect:** `ASSET_SERVICE`, "Inspect Rooftop solar service-life date", with the number of days since it passed.
- **Rule:** appears when the end of life has passed or is **30 days away or less**. It works for any asset with both fields filled in.

### Scenario 8: No battery
- **Change:** set the battery status to **Offline**.
- **Run:** Balanced.
- **Expect:** "No useful action was found" and **$0** saved. Compare it with Scenario 1 to show what the battery is worth. The site does not suggest buying a battery when you own one that is only switched off.

### Scenario 9: Everything at once
- **Change:** utility connection `100` kW, generator **Online** with `120` L, battery charge `20`, solar commissioned `2001-06-01`.
- **Run:** Balanced, Generator cost `0.15`.
- **Expect:** six suggestions: `GENERATOR_DISPATCH`, `BATTERY_ARBITRAGE`, `UPGRADE_BATTERY`, `ASSET_SERVICE`, `GENERATOR_REFUEL`, `BATTERY_CHARGE_CHECK`.
- **Why no `BATTERY_SUPPORT`?** The generator is now on and already covers the gap.

### Scenario 10: No prices entered
- **Change:** nothing. Battery charge `60`.
- **Run:** Balanced with the three price fields **empty**.
- **Expect:** only `PEAK_SHAVING`. Costs show as unavailable and no suggestion has a money value. The site does not invent a price.

### Scenario 11: One generator that is too small
- **Change:** utility connection `100` kW, generator **Online** with capacity `60` kW.
- **Run:** Balanced.
- **Expect:** `UPGRADE_GENERATOR`, "Replace Backup diesel generator with a generator of about **170 kW**".
- **Why:** one bigger generator is simpler to fuel and service than adding a second small one.

### Scenario 12: Two small generators
- **Change:** same as Scenario 11, then **+ Add asset** → On-site Diesel Generator, name `Second diesel`, capacity `50` kW, Online.
- **Run:** Balanced.
- **Expect:** `UPGRADE_GENERATOR`, "Replace 2 generators with one of about **170 kW**".
- **After:** delete `Second diesel`.

### Scenario 13: No useful generator
- **Change:** utility connection `100` kW, generator **Offline** with capacity `60` kW (too small to cover the gap).
- **Run:** Balanced.
- **Expect:** `UPGRADE_GENERATOR`, "Add a generator of about **170 kW**".

### Scenario 14: Too few solar panels
- **Change:** Rooftop solar **Number of panels** = `200`.
- **Run:** Balanced.
- **Expect:** `UPGRADE_SOLAR`, "Add about **350** solar panels (193 kW)", worth about **$151** a day.
- **Why not in Scenario 1?** With 1100 panels the factory already makes more solar at noon than it needs, so more panels would mostly be wasted.
- **Note:** solar output comes from the last 7 days of readings. After you add panels, the optimizer sees the extra output as new readings arrive.

---

## 3. Finish the job: technician and manager

Use any suggestion from above.

1. Sign in as `technician@demo.optipower.local` → Optimization → **Submit work for review**, and write what was done.
2. Sign in as `manager@demo.optipower.local` → Optimization → **Approve work** (or **Send back**).

After approval, the exact same suggestion is not shown again. If the values change (for example a different fuel level), it is treated as new.

`analyst@demo.optipower.local` can run scenarios but cannot approve or submit work.

---

## 4. Which alerts to expect

| What you do | Alert | When |
|---|---|---|
| A run finds at least one suggestion | New optimization recommendations | When the run finishes. Only one stays open per facility |
| Set an asset to **Fault** | "… marked as faulty" (critical) | Immediately |
| Battery below 20% | Battery low charge warning | At the next 10-minute reading. Closes by itself at 30% |
| Running generator at 20% fuel or less | "… is low on fuel" | At the next 10-minute reading |
| Demand is higher than all the supply | Facility power outage (critical) | At the next 10-minute reading. Closes by itself when supply is enough |

They appear in **Notifications** and on that facility's own dashboard.

---

## 5. Using your own facility

Check these if you get no suggestion, or the button is disabled:

1. **No approved provider.** If a provider supplies the facility, the provider has to run the optimization from their account.
2. **Enough history.** It needs 12 readings from the last 7 days. The site saves one every 10 minutes, so a new facility needs about **2 hours** with the website running.
3. **A usable power asset:** status Online or Warning, with a capacity above 0. A battery also needs **Energy capacity (kWh)** and **Battery charge (%)**.
4. **For peak shaving:** a grid connection, a charged battery, and demand that goes up and down. Flat demand has no peak to cut.
5. **For generator savings:** all three prices, and a generator cost lower than at least one of them.
6. **For upgrade ideas:** the facility must have no approved provider. A provider's run covers only its share of one customer, so it cannot size equipment.

Optimization only gives advice. It never switches real equipment.
