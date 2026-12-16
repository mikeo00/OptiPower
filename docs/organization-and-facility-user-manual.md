# OptiPower Organization and Facility Manual

## Who this guide is for

This guide is for someone setting up an OptiPower workspace without an electrical engineering background. It explains what to enter, what each number means, and what you can safely conclude from the screens.

OptiPower is an energy information and planning tool. It does not connect wires, verify a hand-entered meter reading, or automatically operate a facility's electrical equipment. A map connection is a visual relationship only. For electrical installation, wiring, protection devices, battery sizing, generator settings, or changes to live equipment, use a qualified electrical professional and the equipment manufacturer's instructions.

## The short version

The normal setup order is:

1. Create or select an organization.
2. Add a facility and enter information you know from records.
3. Add real equipment records in **Assets → Inventory**.
4. Arrange those records on the energy map and draw visual connections.
5. Enter trustworthy meter readings in **Monitoring**, or connect an approved meter integration when one is configured.
6. Read the **Overview** after data arrives.
7. Create a **Forecast** after enough history exists.
8. Run **Optimization** only after the readings, tariff, and equipment settings have been checked.

If a value is unknown, leave an optional field blank. Do not guess a technical value just to fill a box.

## 1. A few words in plain language

| Term | Plain meaning | Example |
| --- | --- | --- |
| **kW (kilowatt)** | How quickly electricity is being used or produced at a moment. Think of it like a speedometer. | A machine drawing 12 kW now. |
| **kWh (kilowatt-hour)** | The amount of electricity used over a period. This is the kind of unit commonly billed. | A 2 kW load running for 3 hours uses about 6 kWh. |
| **Voltage (V)** | An electrical measurement taken from the meter. Do not calculate or guess it. | Copy the meter value only if the meter provides it. |
| **Current (A)** | Another meter measurement, in amperes. Do not calculate or guess it. | Copy the meter value only if the meter provides it. |
| **Renewable power (kW)** | Power currently reported from on-site renewable equipment, such as solar. | Copy it from a suitable meter or monitoring system. |
| **Battery charge / SoC (%)** | How full the battery is, as a percentage. | 60% means the system reports that about 60% of its usable charge remains. |
| **Tariff** | The price charged for each unit of energy, or a set of prices that change by time. | $0.14/kWh means fourteen cents per kWh. |
| **Telemetry** | Measurements collected from a meter or monitoring system. | A timestamped kW or kWh reading. |
| **Baseline** | A comparison case using the current or measured pattern. | The estimated cost before a proposed change. |
| **Scenario** | A “what if” calculation. It does not send commands to equipment. | What the schedule might look like with a configured battery. |

**Important:** kW and kWh are different. Do not enter a monthly kWh bill into a field asking for kW, or a kW demand reading into a kWh field.

When power stays roughly steady, a quick relationship is **energy (kWh) = power (kW) × time (hours)**. For example, 2 kW for 3 hours is about 6 kWh. Use that only to understand the units; enter a value calculated from a real meter only when you know the meter interval and are authorized to do so.

## 2. Create and configure an organization

An **organization** is the top-level workspace for one company, customer, or utility. Facilities, people, readings, forecasts, and reports belong to an organization. If you manage separate companies, create separate organizations instead of mixing their facilities together.

### First organization

1. Create your account with your name, work email, and a password of at least 12 characters.
2. Enter the organization name.
3. Choose **Consumer Organization** if you manage buildings that use energy. Choose **Electricity Provider Company** only if the organization is the utility or grid provider.
4. For a consumer organization, choose the broadest category that fits, such as hospital, hotel, factory, commercial center, residential building, or industrial facility.
5. Submit the form. The account that creates the organization becomes its first **Owner**.

The organization category describes the organization. It does not create facility readings or determine how a meter is wired.

### Create or switch organizations later

Open **Settings → Organizations and members**. An Owner can change the active organization's name. The **Create another organization** form creates a separate workspace and switches you into it. Use the organization selector in the top bar to switch between organizations you can access.

### Add coworkers and choose roles

In **Settings → Organizations and members**, Owners can create worker accounts or create an invitation link. Invitation links expire after seven days. Managers can create Analyst and Technician accounts; Owners can create the broader set of roles. Assign Managers and Technicians to the facilities they are responsible for.

Roles determine which screens and changes a person can access. In general:

- **Owner:** organization-wide administration, people, facilities, and settings.
- **Manager:** day-to-day facility administration and operational planning.
- **Analyst:** reads and analyzes data; can use forecasting and reports. Map editing is allowed for map layout, but does not grant physical equipment control.
- **Technician:** records readings and maintains equipment records and diagrams.
- **Support:** limited workspace/support access.

Give each person only the access they need. A role or facility assignment controls access in the application; it does not certify a person's electrical qualifications.

After the account exists, open **Facilities → Assign team** on the relevant site to assign an organization Manager or Technician. Owners and Managers can assign people. You can also select facility assignments while creating an eligible worker account in Settings.

## 3. Create a facility

A **facility** is one physical site, such as a plant, hotel, hospital, or office building. In **Facilities**, choose **Create facility** and enter information from site records.

| Field | What to enter |
| --- | --- |
| Facility name | A name people at your organization recognize, such as “North Plant”. |
| Address | The real street address or site location. |
| Facility type | The closest category. It helps organize the site; it is not a measurement. |
| Building area | Floor area in square metres (m²), from building records if available. |
| Operating schedule | A plain description such as `24/7` or `Mon–Fri 08:00–18:00`. This is descriptive site information. |
| Time zone | The facility's actual IANA time zone, for example `Asia/Beirut`. Do not use a person's home time zone. |
| Energy tariff | Enter the rate from a recent utility contract or bill. For a single rate, use a clear format such as `$0.14/kWh`. Do not copy a sample rate without checking it. |
| Grid connection | A description from site documentation, such as the service name or known connection rating. If you do not know the technical rating, ask the facilities/electrical team; do not infer it. |
| Latitude / longitude | Optional map coordinates. Leave blank if unknown. |
| Provider / tariff plan | Optional. Choose a linked provider only if the provider is actually set up in OptiPower. Its connection request and rates become active only after provider approval. |

### The room and zone calculator

The form may show a **Room & Zone Electricity Load Calculator**. It adds estimated loads from room, occupancy, lighting, HVAC, or equipment counts. This is a rough planning estimate based on the values entered. Some starter values may be prefilled. Replace them with site-specific information or turn the calculator off if you cannot verify them.

The calculator result is **not** a meter reading, an electrical design, a confirmed facility capacity, or proof of the site's peak demand. Do not use it to buy, wire, or size equipment.

The area-based unusual-demand alert is also only a screening signal: the current detector compares demand against a rough baseline derived from the building area. It is not a protection relay or an electrical fault diagnosis. Check an alert against the original meter and site conditions.

After saving, the facility appears in the facility list and in the shared facility selector at the top. Selecting a facility in a module should keep the other operational modules focused on that same site.

## 4. Add physical equipment records correctly

Use **Assets → Inventory → Add asset** to record equipment that really exists at the facility. Inventory records are important because the optimizer reads real inventory records; a symbol drawn from the map library is not a substitute.

For each real item, enter:

1. **Facility:** the site where it is installed.
2. **Asset name:** a unique, recognizable name, for example `Main meter`, `Roof PV inverter 1`, or `Battery cabinet A`.
3. **Asset type:** choose the closest available category: grid connection, solar panels, battery storage, diesel generator, main distribution, energy meter, or smart sensor.
4. **Status:** use the status confirmed by the responsible site team. Do not mark something Online just because it appears in the inventory.
5. **Capacity (kW):** the equipment's rated maximum power, copied from a nameplate or verified equipment record. kW is a power limit, not stored energy.
6. **Configured power (kW):** the value currently recorded in the asset form. It is a configuration value and **is not live telemetry**. Do not treat it as the equipment's present output.
7. **Battery-only values:** for a battery, enter its current charge percentage and its usable energy capacity in **kWh** from its documentation or battery management system. Do not estimate kWh from kW. Without both a known kWh capacity and charge percentage, optimization will not model that battery.

If a nameplate says `50 kW`, that gives a power rating. It does not tell you the battery stores `50 kWh`; those are different quantities. If you cannot find the battery's energy capacity, leave the battery out of the modeled scenario until a qualified person confirms it.

### Do equipment assets change the numbers?

**The saved inventory can affect Optimization. The map drawing itself does not.** A symbol from **Asset library**, its position, and its arrows are only a diagram. They do not create equipment, change a calculation, or control anything.

| Saved inventory item | How Optimization uses it | What is not used |
| --- | --- | --- |
| Solar panels | Their confirmed capacity in kW can cap the renewable output used in a scenario. The scenario still gets hourly solar output from saved measurement readings. | The diagram-only solar symbol and its starter values do not count. Capacity is not treated as current generation. |
| Battery storage | Its capacity in kW limits charging/discharging power. Its `energy capacity (kWh)` and `charge (%)` determine how much stored energy the scenario can use. All must be present, and the asset must not be Offline or Fault. | A map-only battery or an assumed battery size does not count. Configured power alone does not say how much energy the battery stores. |
| Diesel generator | Its capacity in kW limits modeled generator output, if generator dispatch is allowed and the asset is not Offline or Fault. | A diagram symbol, fuel supply, or real-world permission to run it is not inferred by the software. |
| Grid connection, main distribution, meter, smart sensor | They help describe the site and its diagram. | Their inventory ratings, map positions, and map connections are not currently inputs to the optimizer. The optimizer's grid-import limit and prices come from scenario/provider inputs. |

**Overview and Forecasting use saved measurement history, not the map.** The reading values (consumption, demand, renewable output, and so on) drive those results. Equipment inventory helps the optimization scenario know what equipment is available; it does not make missing meter data appear. The current Overview battery-charge card shows unavailable (`—`); check Monitoring for any recorded battery charge reading instead.

Changing a library symbol's capacity or power only changes that map symbol. To affect an optimization run, update the real inventory record using verified equipment information, then run a new scenario.

### The full-screen map and its two kinds of items

Open the **Energy flow map**. It fills the screen. The right panel contains two sections:

- **Asset library:** generic diagram symbols such as Grid Connection, Solar Panels, Battery Storage, Generator, Main Distribution, Meter, and Sensor. Drag one onto the map to sketch a system. Starter numbers shown on these symbols are only diagram defaults. Library symbols are **not** inventory records and are not used as installed equipment by optimization.
- **Facility inventory:** saved real equipment records for the selected facility that are not currently represented on the canvas. The map loads saved inventory records onto the canvas automatically. If you remove one from the diagram, the inventory record remains and the item becomes available here to drag back onto the map.

The **Main menu** button reopens the left navigation. **Inventory** leaves the full-screen map and opens the inventory table. Choose the facility in the map's top bar before arranging its equipment.

### How to draw the map

1. The map automatically loads that facility's saved inventory records. Drag a symbol from **Asset library** to sketch an additional component. If an inventory item is listed in **Facility inventory**, drag it to put its saved record back on the canvas.
2. Drag the symbols to arrange them. Select a library symbol to edit its display name, status, or starter configuration. This changes the diagram symbol only; it does not create or edit an inventory record.
3. To draw a visual connection, drag from the small connection point on one symbol to the connection point on another symbol. The arrow shows the direction you drew.
4. Select **Save map**. A map that has not been saved may not be there when you return.
5. Select **Hide assets** for more canvas space, or **Show assets** to reopen the right panel.

Treat this as a **high-level energy relationship sketch**, not an electrical schematic. For example, it can show that solar and grid energy supply a main distribution point and a battery is associated with that system. Its arrows do not specify cables, phases, breaker sizes, protection, grounding, transfer switches, or a safe installation. Do not use this map as work instructions for electrical installation.

### Example map to copy

For a simple site that has utility power, a main distribution board, solar panels, a battery, a main meter, and a backup generator, you can arrange the symbols like this:

```text
Utility Grid ──> Main Meter ──> Main Distribution Board
Solar Panels ─────────────────> Main Distribution Board
Backup Generator ─────────────> Main Distribution Board
Battery Storage <─────────────> Main Distribution Board
Smart Sensor: place beside the equipment it monitors
```

In the editor, drag those items from **Asset library**, place the Main Distribution Board in the middle, and draw the arrows shown. For the battery's two-way relationship, draw one arrow from the battery to the board and another from the board to the battery. Put a meter in the path only as a conceptual marker for the measurement point; the drawing does not validate the actual meter location. Put the sensor near the equipment and label it with what it monitors. If your site does not have a generator, leave it out. If it has additional meters or batteries, add only what is really there.

This sample is a learning sketch, **not a recommended wiring layout**. Buildings differ. A qualified electrical professional must determine the real circuit arrangement and safe meter/sensor locations. If you are unsure where to put a symbol, keep the diagram simple and ask your facilities/electrical team rather than guessing.

## 5. Record and check measurements

Open **Energy monitoring**. This version's record form is for entering readings that a person has transcribed from a meter. The form itself does not connect to, validate, or identify a meter. A source label such as “SENSOR” does not prove the value came from a sensor.

Choose **Record measurement** and enter readings from the same facility and reading time:

- **Consumption (kWh):** energy used during the meter's stated interval. If the meter shows a cumulative lifetime counter, do not enter that total as a new interval reading each time: the dashboard sums entries, so repeated cumulative totals would overstate consumption. Record the interval difference only if you are authorized and know the meter's units and interval.
- **Power demand (kW):** the demand reading from the meter for that time or interval. Do not convert kWh into kW unless you know the exact interval and are responsible for that calculation.
- **Voltage (V) and Current (A):** optional readings. Copy them only if the meter provides them and the units are clear.
- **Renewable (kW):** optional on-site renewable output reading. Leave it at zero/blank if there is no valid value; do not use the solar panels' rated capacity as the current output.
- **Battery SoC (%):** optional battery charge reading, copied from a battery monitor. Do not estimate it visually.

The page assigns a timestamp when the entry is saved. Enter readings promptly and keep each reading's interval consistent. If the source is a hand entry, assume it is unverified until checked against the original meter record. If meter integration is later configured, confirm its timestamp, units, facility mapping, and data source before treating it as live.

Use the monitoring facility, asset, and time-range filters to narrow the view. Check the readings table and source labels, not just the charts. A chart can be mathematically correct while its manually entered input is wrong.

### When a reading looks wrong

1. Compare the row to the original meter display, bill, or exported meter record.
2. Check that you chose the right facility, timestamp, unit, and interval.
3. Check whether a kWh total was accidentally entered where interval kWh was expected.
4. Ask the person responsible for the meter to confirm what its displayed values mean.
5. Correct the source data according to your organization's process. Do not change equipment or electrical settings in response to an unverified alert or one suspicious reading.

## 6. Read the Overview dashboard

At the top, select a **facility** or **All facilities**, a date range, a chart interval, and an energy source. The date range controls which readings are included; the chart interval groups them into hours, days, weeks, or months.

| Dashboard item | What it means in this version | What it does not mean |
| --- | --- | --- |
| Total consumption | Sum of saved non-simulated kWh readings in the selected range. | It is not trustworthy if entries are cumulative counters, duplicated, or mistyped. |
| Current demand | The newest saved demand reading in the selection. | It is not necessarily live; its timestamp may be old. |
| Peak demand | Highest saved demand value in the selected range. | It is not a prediction of the next peak or necessarily the utility's billing peak. |
| Energy cost | Recorded kWh multiplied by the facility's configured tariff, when the tariff can be read. It is blank when the configured tariff is missing. | It is not an official bill; taxes, fixed charges, demand charges, time-of-use rules, and billing adjustments may be missing. |
| Renewable share / Solar | Derived from the renewable and demand fields on the readings. | It is not independently verified solar generation. |
| Grid dependency / Grid | Derived from the grid-import and demand fields on the readings. | It is not a utility-confirmed bill or meter total. |
| Battery charge | Shown only when telemetry supplies a charge value. A dash means unavailable. | It is not read from the map's diagram-symbol charge setting. |
| Carbon emissions | An estimate using a fixed factor of 0.41 kg CO₂ for each grid kWh. | It is not a location- or utility-specific emissions report. |
| Alerts | Unresolved alerts saved for the selected workspace/facility. | An alert is not automatically a fault diagnosis. Verify the relevant readings and site conditions. |
| Forecast | An estimate when a data-backed forecast is available. | It is not a measured value. |

The dashboard includes an explanation card when readings exist. Simulated records are excluded from these operational figures. A dash or “no telemetry” means the site has no usable value for that metric in the selected range. It is better to investigate the missing data than to interpret the dash as zero usage.

## 7. Make a forecast

Forecasting estimates future energy use using saved historical readings. It is useful for planning and spotting possible high-use periods; it is not a promise that the future will match the curve.

1. Start by recording accurate, regularly spaced readings. More complete history gives the model a better basis.
2. Open **Forecasting**, select one facility, choose **Hourly (24h)** or **Daily (14d)**, and choose an algorithm.
3. **Seasonal Moving Average (Baseline)** is the simpler comparison method. **Double Exponential Smoothing (Model)** responds to recent levels and trends. Both need completed measured history; the baseline requires at least 3 buckets and smoothing at least 4. The service may require more usable history to form a result.
4. Select **Run forecast job** and wait for the run to finish. If it fails for insufficient history, keep recording readings and try again after the message's requirement is met.
5. Read the historical section as measured history and the future section as predicted kWh. The shaded range is an uncertainty band: farther or more variable predictions are less certain.
6. Use reconciliation after forecasted times have passed and actual readings exist. Reconciliation compares predictions to readings; it does not change the meter data.

The model uses measured history and built-in smoothing/seasonal assumptions. Treat it as a planning signal. It cannot know about an unentered shutdown, weather event, new production shift, equipment failure, tariff change, or special event.

If forecast cost is shown, verify the facility's tariff first. The forecast service has a built-in $0.14/kWh fallback when it cannot parse a tariff; that fallback is a software assumption, not your utility's confirmed rate.

## 8. Run and understand Optimization

Optimization creates an **advisory scenario**. It compares a modeled schedule to a baseline using demand history or an eligible hourly forecast, tariff assumptions, and configured installed equipment. It does not send control commands to batteries, solar inverters, generators, or the grid.

### Before running

Confirm all of these first:

- You selected the correct facility.
- Recent, non-simulated readings are accurate and consistently timed. The current engine needs at least 12 usable readings in the last 7 days, unless there is an eligible data-backed hourly forecast with at least 12 points.
- The facility's real tariff and peak/off-peak times are known. The dialog starts with example values; they are not looked up from your utility unless a linked, approved provider plan is applied.
- Inventory contains only equipment actually installed at this site, with confirmed status and ratings.
- For a battery, energy capacity in kWh and charge percentage are present. Battery power capacity is entered in kW. Missing battery details mean the optimizer leaves the battery out.
- Solar generation values come from measurements. A solar asset's nameplate capacity is only an upper rating; it is not its actual output.

If any of these are unknown, do not use the result to make an operating decision. Gather the information from the bill, meter data, equipment documentation, or the responsible site professional first.

### Set scenario assumptions

Choose **Configure tariffs & constraints**. The fields mean:

| Setting | What it controls | How to choose it |
| --- | --- | --- |
| Scenario name | A label for this calculation. | Name it so a coworker can tell what tariff or case it uses. |
| Objective | Cost, peak demand, renewables, or a balance among them. | Choose the business question you want to explore; this is not an instruction to change equipment. |
| Off-peak / shoulder / peak rates | Assumed prices in dollars per kWh for three time bands. | Copy the actual tariff schedule. If your bill has one flat rate, use that same rate for all bands. |
| Peak start / end hour | Hours the scenario treats as the expensive or constrained period. | Use the hours in the tariff or operating plan. The current engine evaluates hour buckets in UTC; convert the facility's local tariff times to UTC before entering them. |
| Maximum grid import (kW) | A scenario limit on modeled grid demand. | Use only a documented site/provider limit. Do not guess a safe electrical limit from a bill. |
| Minimum / maximum battery charge (%) | Reserve and upper charge bounds for modeled battery operation. | Follow the battery operator's approved limits and manufacturer/site policy. Do not lower the reserve just to increase modeled savings. |
| Generator allowed / generator cost | Whether the scenario can include a configured installed generator and the assumed cost of its energy. | Use only current fuel/operating cost and site policy. A generator is not automatically a cheaper or safer option. |

After running, check the run status and any failure message. A failed run is not a zero-saving result; it means the scenario could not be calculated from the inputs.

### Read the results

- **Current vs optimized cost:** modeled cost for the baseline and the proposed schedule under the tariff assumptions you entered.
- **Expected daily savings:** difference between those two scenario calculations. It is a modeled estimate, not guaranteed savings or a bill credit.
- **Peak demand reduction:** modeled change in the highest grid draw. A result of zero means the scenario did not reduce it in the calculation; it does not prove the actual site's peak is safe.
- **Renewable utilization:** share of modeled demand matched by recorded renewable output in this scenario.
- **24h schedule:** modeled facility demand, solar output, grid import, generator output, and battery charge/discharge by hour. Battery charge is positive in the chart and discharge negative.
- **Assumptions line:** tells you whether demand came from a forecast or measured hourly pattern and whether a battery was actually modeled. If it says no battery, the optimizer did not include one.
- **Recommendations:** guidance associated with the calculation. Review the evidence and assumptions; the recommendation is not an automatic command.

Use scenarios to ask questions such as “Would shifting some load away from the tariff's peak window be worth investigating?” Then discuss the result with the operations, finance, and electrical teams. Do not use the chart as a switching schedule or ask an unqualified person to operate equipment from it.

The current time bands, efficiency model, and dispatch logic are simplified. For a measurement-based scenario, unobserved hours are filled using the average of measured demand; unobserved solar hours are treated as zero. Review the assumptions on the run. This is not a certified power-system optimizer and does not account for every site constraint, such as phase balance, protection coordination, battery degradation, equipment start limits, taxes, all demand charges, or contractual penalties.

## 9. A practical daily workflow

1. Sign in and choose the correct organization and facility at the top.
2. Check **Monitoring** for recent timestamps and source labels. Confirm important or surprising data against its original source.
3. Check **Overview** for the selected date range. A blank indicates missing data; it is not zero.
4. Open **Notifications** or the alert list. Confirm alert details before escalating; do not treat a software alert as an electrical diagnosis.
5. Use **Forecasting** for a planning estimate when enough history exists.
6. Use **Optimization** for an advisory “what if” scenario only after checking tariff and asset assumptions.
7. Record who verified important values and when, using your organization's normal operating records.

## 10. Common problems

| What you see | What it usually means | What to do |
| --- | --- | --- |
| No facilities | No site has been created in this organization, or you lack access. | Ask the Owner/Manager to create or assign a facility. |
| Dashboard is blank or shows dashes | No usable measured entries for the selected site/date range, or a particular field was not reported. | Check facility/date filters and Monitoring timestamps. Do not read blanks as zero. |
| Cost is blank | The facility tariff is missing or cannot be parsed as a numeric price per kWh. | Enter the verified rate clearly, e.g. `$0.14/kWh`, or confirm the approved provider tariff plan. |
| Forecast fails | Too few completed measured time buckets, or data is invalid/sparse. | Check the error, record more regular readings, then run it again. |
| Optimization fails for insufficient history | Fewer than 12 eligible recent readings and no eligible forecast. | Continue recording verified readings; do not add fake/simulated values to bypass the requirement. |
| Optimization says no battery | Inventory battery record is incomplete, not eligible, or has no energy capacity/charge value. | Verify the installed battery, kW rating, kWh capacity, status, and current charge from trusted records. |
| Map has a component that is absent from Inventory | It was dragged from the generic Asset library. | Treat it as a sketch only. Add a real record in Inventory if the equipment is installed and should be considered by optimization. |
| Map arrows look like wiring instructions | The map is a conceptual diagram only. | Do not use it to wire or operate equipment. Have a qualified electrical professional create/approve actual drawings and work instructions. |
| A reading says “SENSOR” but you typed it manually | The source value is a label; it does not validate where the reading came from. | Treat it as unverified and check the original meter or integration audit trail. |

## 11. A safe setup checklist

Before anyone relies on the workspace, confirm:

- [ ] Organization name, kind, category, and team access are correct.
- [ ] Each facility uses its actual address, area, time zone, tariff, and provider status.
- [ ] Zone-calculator starter values have been verified or the calculator has been turned off.
- [ ] Inventory includes real installed equipment only; values come from documentation or responsible staff.
- [ ] Battery kW, kWh, and charge are not confused with one another.
- [ ] Map-only symbols are not mistaken for inventory or live telemetry.
- [ ] Meter readings use the correct units and intervals and are labeled as manual/unverified when applicable.
- [ ] Dashboard filters and timestamps match the question being asked.
- [ ] Forecasts and optimizer outputs are treated as estimates with their assumptions reviewed.
- [ ] No one uses the map or optimizer to perform electrical work or operate equipment without the proper site-approved process.

When you are unsure about an electrical value, the correct next step is to ask the meter/equipment owner or a qualified electrical professional—not to guess.
