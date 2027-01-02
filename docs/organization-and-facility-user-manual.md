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

### Electrical and energy glossary for developers

These are the electrical and energy words used in OptiPower's forms, charts, map, and calculation screens. The last column explains what the software means by the term; it is not an electrical design instruction.

| Term in the website | Plain-language meaning | How to understand it in OptiPower |
| --- | --- | --- |
| **Power / load** | The rate at which a site or device is using or producing electricity right now or during a short interval. | Usually shown in kW. A load is something that consumes electricity, such as a pump or building. |
| **Demand / power demand** | The power draw observed over a meter's demand interval. It can vary over time. | Monitoring stores this in kW. The Overview's “current demand” is just the newest recorded entry; “peak demand” is the highest entry in the selected range. Neither is guaranteed to be live. |
| **Energy / consumption** | Electricity used over time. | Shown in kWh. Overview sums saved consumption entries in the selected range. The entries must represent interval energy, not repeated cumulative meter totals. |
| **Voltage (V)** | Electrical potential difference, measured in volts. A meter may report it for one or more conductors/phases. | Optional field in Monitoring. Copy the meter's value and units; do not infer or calculate it from other fields. |
| **Current (A)** | Electrical current, measured in amperes. | Optional Monitoring field. Copy the value from a suitable meter. A current value alone does not tell OptiPower the facility's energy use. |
| **Rated capacity / asset capacity (kW)** | A manufacturer's or site's stated power limit for equipment. | Inventory's Capacity field. It is not the current output and is not a measurement. For solar, the optimizer uses active inventory capacity as a ceiling on measured solar output. For a battery or generator, it can limit scenario power. |
| **Energy capacity (kWh)** | How much energy a battery can store when full, under the capacity definition provided by its manufacturer/operator. | Required separately from battery kW for the optimizer to model storage. Copy the usable energy value from the battery documentation/system. Do not convert from kW by guessing a number of hours. |
| **kVA (kilovolt-ampere)** | A measure of electrical “apparent power,” often used for transformer or service ratings. | It is not interchangeable with kW. If a grid connection record mentions kVA, keep the unit in the description; do not enter it as kW. The current optimizer's import limit is entered in kW. |
| **Power factor** | A relationship between useful real power (kW) and apparent power (kVA) in an AC system. | It appears as an electrical indicator in the product, but the current facility dashboard does not calculate a validated value. Do not treat a blank/unavailable value as 1.0 or as “perfect.” |
| **Grid / utility** | The external electricity network supplying the site and sometimes accepting exported electricity. | A Grid Connection map node is a drawing symbol. The map does not know the physical service wiring or protection configuration. |
| **Grid import** | Electricity the site takes from the utility. | Entered/measured in kW in supported data. Dashboard grid share is derived from the saved measurement source fields. It is not a utility bill check. |
| **Grid export** | Electricity sent from the site back to the utility, when the site and its agreement allow it. | A measurement field in the data model. Do not assume a solar installation is allowed to export; confirm with the utility and site professional. |
| **Renewable / solar output** | Power produced by an on-site renewable source, commonly solar panels. | Monitoring's renewable kW should be a measured output, not the panel system's rated capacity. The optimizer uses recorded hourly renewable values; missing hours are treated as zero. |
| **Battery state of charge (SoC)** | The battery system's reported charge level, expressed as a percentage. | Monitoring reading or battery inventory value. The optimizer needs a confirmed charge percentage and energy capacity. A percentage without the battery's kWh capacity is not enough to calculate stored energy. |
| **Charging / discharging** | Charging stores energy in a battery; discharging releases stored energy. | The Optimization chart uses positive kW for charging and negative kW for discharging. These are proposed scenario actions only; the app does not command a battery. |
| **Generator** | Equipment that produces electricity, often from diesel or another fuel. | The optimizer can model an installed, eligible generator's kW limit and an assumed fuel/operating price. A scenario is not permission or an instruction to run it. |
| **Main Distribution Board (MDB)** | A panel that receives electricity and distributes it to downstream circuits/equipment. | A conceptual map node. It has no calculation effect by itself and does not describe breakers, phases, grounding, or circuit layout. |
| **Energy meter / smart sensor** | A meter records electrical quantities; a sensor may report measurements or equipment conditions. | Map symbols only unless there is a real inventory record and a configured integration. In this website, a manually entered “SENSOR” reading is still unverified manual data. A line to a sensor on the map is only a visual link, not a communications or power connection. |
| **Tariff / rate** | The price charged for energy, often in currency per kWh. | Overview estimates cost from recorded kWh and a parseable facility tariff. Forecasting uses a default of $0.56/kWh when it cannot read a tariff, and says so. Optimization has its own assumed off-peak, shoulder, and peak rates unless an approved provider tariff plan supplies rates. |
| **Time-of-use (TOU) tariff** | A tariff where the price changes according to time of day or another schedule. | Optimization's three rate fields represent assumed price bands. Copy the applicable contract terms; its example defaults are not verified utility prices. |
| **Off-peak / shoulder / peak** | Lower, middle, and higher price periods in a tariff. The precise definitions depend on the utility's tariff. | Optimization labels for scenario pricing. They are not universal times. Use the schedule in the actual tariff, converted to UTC for the current optimizer. |
| **Peak demand** | The largest power demand observed or expected over a specified period. | Overview peak is the maximum saved demand reading in the selected date range. Optimization's peak reduction is a modeled comparison under its limits, not a utility-confirmed billing peak reduction. |
| **Maximum grid import** | A chosen upper bound for grid power in a scenario; it may represent a contractual/site limit if verified. | Optimization constraint in kW. The default is only a placeholder. Do not treat it as the site's safe electrical rating unless it is confirmed from proper records. |
| **Dispatch** | A plan for which source or storage might provide power at different times. | Optimization produces a hypothetical schedule for grid, battery, solar, and generator. “Dispatch” here does not mean the software operates those devices. |
| **Peak shaving** | Trying to reduce the highest grid draw by shifting load or using another source/storage. | An Optimization objective. The displayed reduction is calculated from the scenario assumptions; verify feasibility with operations and electrical staff. |
| **Energy arbitrage** | In a tariff scenario, storing energy when the assumed price is lower and using it when the assumed price is higher. | A modeled battery strategy. Savings depend on correct rates, battery capacity/charge, efficiency, degradation, and operating constraints; the current simplified model does not include every real-world cost. |
| **Load shifting** | Moving flexible electricity use from one time to another. | A possible operational idea, not a setting the app applies. Only site staff can determine which loads may be moved without affecting safety or production. |
| **Telemetry / measurement** | A timestamped reading captured from a meter or monitoring source. | The app currently supports manual readings, which are explicitly unverified. The text “SENSOR” is only a source label and is not proof of a device connection. |
| **Interval / bucket** | The time span represented by a reading or grouped chart point. | Hourly and daily charts aggregate entries into time buckets. Keep the reading interval clear; do not compare an hourly kWh value directly with a daily total. |
| **Baseline** | A reference case used for comparison. | In Optimization it is the modeled cost/demand before the proposed scenario actions. In Forecasting, “baseline” names a simpler forecasting algorithm. It is not automatically the utility's official baseline. |
| **Forecast / confidence band** | A model's estimate of future use and a range around that estimate. | A forecast is calculated from historical readings and built-in smoothing/seasonality assumptions. The band expresses model uncertainty, not a guarantee that actual use will stay inside it. |
| **Carbon / emissions estimate** | An approximate greenhouse-gas quantity associated with electricity use. | Overview applies a fixed 0.41 kg CO₂ per grid kWh factor. It is not a utility- or location-specific verified emissions report. |
| **Online / Offline / Fault / Warning / Standby** | Operational labels describing an item's reported/configured state. | On a real inventory record these are entered status values, not automatically verified device states unless a trusted integration supplies them. On a library symbol they are just diagram settings. |
| **Simulated data** | Artificial data generated for demonstration/development. | Simulated measurements and simulated forecast runs are excluded from operational dashboards and eligible calculations. Do not use them to make facility decisions. |

#### A developer's mental model

Think of the application as three separate layers:

1. **Measurements:** time-stamped facts entered from a source. They drive Monitoring, most Overview values, and Forecasting.
2. **Inventory:** records describing equipment that is installed. A subset of its capacities and status can constrain Optimization.
3. **Diagram:** a saved visual layout of inventory records and/or generic symbols. Positions and arrows do not feed the calculations.

The optimizer combines eligible measurement history (or an eligible forecast), tariff assumptions, and supported real inventory constraints to calculate a scenario. If one layer is incomplete, the result is incomplete; adding a map symbol does not fill in missing measurements or equipment records.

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
- **Manager:** runs the facilities: adds sites, pays electricity checks, approves work, and adds analysts and technicians.
- **Analyst:** runs forecasts, optimization scenarios, and reports. Cannot change equipment, edit the energy diagram, or close alerts.
- **Technician:** records readings, maintains equipment records and the energy diagram, resolves alerts, and submits finished work.
- **Support:** assigns and prioritizes support tickets, writes internal notes, acknowledges alerts, and sees the activity log.

Give each person only the access they need. A role or facility assignment controls access in the application; it does not certify a person's electrical qualifications.

After the account exists, open **Facilities → Assign team** on the relevant site to assign an organization Manager or Technician. Owners and Managers can assign people. You can also select facility assignments while creating an eligible worker account in Settings.

## 3. Create a facility

A **facility** is one physical site, such as a plant, hotel, hospital, or office building. In **Facilities**, choose **Create facility** and enter information from site records.

| Field | What to enter |
| --- | --- |
| Facility name | A name people at your organization recognize, such as “North Plant”. |
| Address | The real street address or site location. |
| City / town | Search for and select the nearest city. The selection stores coordinates and its time zone for live weather estimates. |
| Facility type | The closest category. It helps organize the site; it is not a measurement. |
| Building area | Floor area in square metres (m²), from building records if available. |
| Operating hours | Choose 24/7, weekdays 08:00–17:00, or one of the daily schedules. A custom schedule can cross midnight, e.g. `Daily 07:00-02:00`. The selected window changes the weather-based load estimate. |
| Time zone | Filled from the selected city. It controls when the schedule is open and which weather forecast hours are used. |
| Energy tariff | Enter the rate from a recent utility contract or bill. For a single rate, use a clear format such as `$0.14/kWh`. Do not copy a sample rate without checking it. |
| Grid connection | A description from site documentation, such as the service name or known connection rating. If you do not know the technical rating, ask the facilities/electrical team; do not infer it. |
| Coordinates | Filled automatically by the selected city; they are used to request weather data. |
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
3. **Asset type:** choose the closest available category: equipment/load, grid connection, solar panels, battery storage, diesel generator, main distribution, energy meter, or smart sensor.
4. **Status:** use the status confirmed by the responsible site team. Do not mark something Online just because it appears in the inventory.
5. **Capacity (kW):** the equipment's rated maximum power, copied from a nameplate or verified equipment record. kW is a power limit, not stored energy.
6. **Configured power (kW):** the value currently recorded in the asset form. It is a configuration value and **is not live telemetry**. Do not treat it as the equipment's present output.
7. **Battery-only values:** for a battery, enter its current charge percentage and its usable energy capacity in **kWh** from its documentation or battery management system. Do not estimate kWh from kW. Without both a known kWh capacity and charge percentage, optimization will not model that battery.

If a nameplate says `50 kW`, that gives a power rating. It does not tell you the battery stores `50 kWh`; those are different quantities. If you cannot find the battery's energy capacity, leave the battery out of the modeled scenario until a qualified person confirms it.

### Do equipment assets change the numbers?

#### Model the facility's consumers

Use **Equipment / Load** for things that use electricity: for example an air conditioner, pump, refrigerator, lighting group, or production machine. Pick **General**, **HVAC**, or **Lighting**, then enter its typical electrical input in kW and operating hours per day. The weather estimator uses HVAC category and outside temperature to vary heating/cooling demand and uses daylight to reduce its lighting estimate. This estimates demand while operating; it is not measured kWh. Add separate records for equipment with different schedules. Avoid entering an entire building and each appliance inside it at the same time, because that counts the same demand twice.

In development, Monitoring links to a separate **Simulation Lab**. Choose the facility and a start date/time, then the interval and how many hours to fast-forward. A run creates timestamped `SIMULATED` readings quickly; it does not wait for wall-clock time. The time is interpreted against the facility time zone and operating schedule. Sun strength scales solar output, and the optional daylight override lets you test longer or shorter sun windows. Lighting and HVAC controls add simulated demand; the generator control makes installed diesel capacity available or unavailable. Installed battery kW, kWh capacity, and starting charge are used to simulate charging from surplus solar and discharging against demand.

With no Equipment / Load records, demand falls back to a rough building-area estimate, with the lab's lights and HVAC added on top. This is a **planning demonstration**, not a calibrated Lebanon load model, bill, or real-time dispatch result. It does not simulate battery degradation, generator fuel limits, EDL outages, or EDZ settlement. Simulated readings are saved for inspection and the lab's sandbox optimizer, but normal Overview, Monitoring, Forecasting, and optimization input continue to exclude them. A run with unserved demand creates an outage notification for the facility. The lab does not control physical equipment.

Owners and managers can send a run with at least 12 generated intervals to **Test optimizer with these simulated intervals**. That queues the existing optimization engine against simulated history and opens the result in Optimization with a `SIMULATION SANDBOX` label. This validates calculation flow and source assumptions; its cost/savings values are illustrative and must never be treated as a facility recommendation. Forecasting still requires real, non-simulated history.

#### Lebanon supply sources and ownership

Think of a facility as having demand and one or more ways of meeting that demand. EDL, a private neighborhood generator, an EDZ subscription, rooftop solar, and a battery can coexist at one facility. Facility inventory is for equipment installed at that site. A provider connection is a separate service/billing relationship. Provider organizations can now list their service cities and shared supply assets (grid connection, solar, diesel or gas generator, and battery) on the Provider page.

The current data model supports one linked provider organization per facility. Providers are found by city coverage; a facility only sees a provider if the provider lists that city, except an existing assignment remains visible if coverage later changes. Facility load inputs are entered in approximate amps and converted to internal kW using the selected phase, voltage, and a 0.9 power-factor assumption. The facility's estimated demand is compared with the provider's contracted amp limit and declared source inventory. Provider solar contribution follows local weather; declared generator capacity is assumed dispatchable. These remain estimates without live provider telemetry or outage status. For a measured multi-source energy balance, use meter/inverter readings that identify demand, grid import, grid export, solar output, and generator output separately. The current measurement feed does not yet provide a complete per-provider settlement ledger.

Net-metering/export credits need actual bidirectional meter data and the applicable provider settlement rules. A diagram connection is only a visual description; it does not switch sources or establish safe wiring. Use qualified electrical professionals and provider documentation for real installation and switching decisions.

**The saved inventory can affect Optimization. The map drawing itself does not.** A symbol from **Asset library**, its position, and its arrows are only a diagram. They do not create equipment, change a calculation, or control anything.

| Saved inventory item | How Optimization uses it | What is not used |
| --- | --- | --- |
| Solar panels | Their confirmed capacity in kW can cap the renewable output used in a scenario. The scenario still gets hourly solar output from saved measurement readings. | The diagram-only solar symbol and its starter values do not count. Capacity is not treated as current generation. |
| Battery storage | Its capacity in kW limits charging/discharging power. Its `energy capacity (kWh)` and `charge (%)` determine how much stored energy the scenario can use. All must be present, and the asset must not be Offline or Fault. | A map-only battery or an assumed battery size does not count. Configured power alone does not say how much energy the battery stores. |
| Diesel generator | Its capacity in kW limits modeled generator output, if generator dispatch is allowed and the asset is not Offline or Fault. | A diagram symbol, fuel supply, or real-world permission to run it is not inferred by the software. |
| Grid connection, main distribution, meter, smart sensor | They help describe the site and its diagram. | Their inventory ratings, map positions, and map connections are not inputs to the optimizer, except that an online grid connection's capacity limits grid import. Prices come from scenario/provider inputs. |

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

### Live weather estimate (separate from meter readings)

The Monitoring page also shows a **Live Weather Estimate** for the selected facility. It requests current weather and a 24-hour forecast for the city selected in Facility settings, then combines shortwave solar radiation, installed solar capacity, equipment/load records, the facility's opening hours, temperature-sensitive HVAC loads, battery inventory, diesel generators, and configured grid/provider access. It refreshes every ten minutes or when you click **Refresh weather estimate**.

Solar generation is forced to zero whenever the weather feed says it is night, even if a small nonzero radiation value is returned. At night, a facility's modeled demand is supplied by its charged battery first, then eligible on-site generators, then available provider/grid capacity; any remaining unmet load is shown rather than attributed to solar. A facility schedule and temperature still affect demand independently of daylight.

This is an estimate, not a real meter value. The weather API supplies model-based outdoor conditions; it does not know your panels' shade, angle, inverter condition, building occupancy, actual thermostat, generator fuel, or whether EDL/private service has just cut off. An asset marked Online is assumed available. Set an asset Offline if you know it is unavailable; the app has no utility outage feed. The estimated battery charge starts from its saved inventory charge and is projected through the next 24 hours; it is not a live BMS reading. Keep this card separate from the measured-value charts and bills.

For useful demand estimates, add installed **Equipment / Load** records in Inventory. Mark loads as General, HVAC, or Lighting, enter their electrical input rating and typical hours, and set the facility opening schedule. In cold weather an HVAC-classified load estimates more demand; a lighting-classified load estimates less during daylight. If there are no equipment loads, the estimator uses the saved zone estimate when one exists. If neither exists, demand is unavailable rather than guessed. The facility can therefore show a supply shortfall when configured generation and grid capacity cannot cover modeled demand.

Every 10 minutes the app also saves one modeled reading per facility, calculated the same way and labeled `MODELLED`. Overview, Monitoring, Forecasting, and Reports use those readings, and ignore them for any hour in which a real meter has sent data. If the weather service is down, the last saved forecast is used for up to 24 hours. To test fast time changes or altered sun, use the separate Simulation Lab. The Lab's simulation clock is not a manual timestamp for normal Monitoring.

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
| Current demand | The newest saved demand of each selected facility, added together. | It is not necessarily live; its timestamp may be old. |
| Peak demand | Highest saved demand value in the selected range. | It is not a prediction of the next peak or necessarily the utility's billing peak. |
| Energy cost | Recorded kWh multiplied by the facility's configured tariff, when the tariff can be read. It is blank when the configured tariff is missing. | It is not an official bill; taxes, fixed charges, demand charges, time-of-use rules, and billing adjustments may be missing. |
| Renewable share / Solar | Derived from the renewable and demand fields on the readings. | It is not independently verified solar generation. |
| Grid dependency / Grid | Derived from the grid-import and demand fields on the readings. | It is not a utility-confirmed bill or meter total. |
| Battery charge | Taken from the latest saved reading, modeled or metered. A dash means unavailable. | It is not read from the map's diagram-symbol charge setting. |
| Carbon emissions | An estimate using a fixed factor of 0.41 kg CO₂ for each grid kWh. | It is not a location- or utility-specific emissions report. |
| Alerts | Unresolved alerts saved for the selected workspace/facility. | An alert is not automatically a fault diagnosis. Verify the relevant readings and site conditions. |
| Forecast | An estimate when a data-backed forecast is available. | It is not a measured value. |

The dashboard includes an explanation card when readings exist. Simulated records are excluded from these operational figures. A dash or “no telemetry” means the site has no usable value for that metric in the selected range. It is better to investigate the missing data than to interpret the dash as zero usage.

## 7. Make a forecast

Forecasting estimates future energy use using saved historical readings. It is useful for planning and spotting possible high-use periods; it is not a promise that the future will match the curve.

1. Start by recording accurate, regularly spaced readings. More complete history gives the model a better basis.
2. Open **Forecasting**, select one facility, choose **Hourly (24h)** or **Daily (14d)**, and choose an algorithm.
3. **Seasonal Moving Average (Baseline)** is the simpler comparison method. **Double Exponential Smoothing (Model)** responds to recent levels and trends. Both need completed saved history (meter readings where they exist, otherwise modelled estimates); the baseline requires at least 3 buckets and smoothing at least 4. The service may require more usable history to form a result.
4. Select **Run forecast job** and wait for the run to finish. If it fails for insufficient history, keep recording readings and try again after the message's requirement is met.
5. Read the historical section as saved history, which is modelled unless meter readings were submitted, and the future section as predicted kWh. The shaded range is an uncertainty band: farther or more variable predictions are less certain.
6. Use reconciliation after forecasted times have passed and actual readings exist. Reconciliation compares predictions to readings; it does not change the meter data.

The model uses that saved history and built-in smoothing/seasonal assumptions. Treat it as a planning signal. It cannot know about an unentered shutdown, weather event, new production shift, equipment failure, tariff change, or special event.

If forecast cost is shown, verify the facility's tariff first. Only purchased energy (provider or grid) is priced. Energy from your own solar, battery, or generator has no tariff cost, and generator fuel is not included. When the tariff has no readable price, the forecast uses a default of $0.56/kWh and says so next to the cost.

## 8. Run and understand Optimization

Optimization creates an **advisory scenario**. It compares a modeled schedule to a baseline using demand history or an eligible hourly forecast, tariff assumptions, and configured installed equipment. It does not send control commands to batteries, solar inverters, generators, or the grid.

### Before running

Confirm all of these first:

- You selected the correct facility.
- Recent, non-simulated readings are accurate and consistently timed. The current engine needs at least 12 usable readings in the last 7 days, unless there is an eligible data-backed hourly forecast with at least 12 points.
- The facility's real tariff and peak/off-peak times are known. Rates start blank and are not looked up from your utility unless a linked, approved provider plan is applied.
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
| Maximum grid import (kW) | An optional scenario limit on modeled grid demand. Leave it blank to use the capacity of the grid connection. | Use only a documented site/provider limit. Do not guess a safe electrical limit from a bill. |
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
