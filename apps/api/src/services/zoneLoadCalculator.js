function round2(value) {
  return Math.round(value * 100) / 100;
}

export function computeZoneLoad(facilityType, zones = null) {
  if (!zones || typeof zones !== 'object') {
    return { estimatedBaseLoadKw: null, estimatedDailyKwh: null, breakdown: [] };
  }

  const breakdown = [];
  if (facilityType === 'HOSPITAL') {
    const totalRooms = Math.max(0, Number(zones.totalRooms || 0));
    const kwPerRoom = Math.max(0, Number(zones.kwPerRoom ?? 1.8));
    const operatingRooms = Math.max(0, Number(zones.operatingRooms || 0));
    const kwPerOperatingRoom = Math.max(0, Number(zones.kwPerOperatingRoom ?? 18));
    const icuEquipmentKw = Math.max(0, Number(zones.icuEquipmentKw || 0));
    const hvacKw = Math.max(0, Number(zones.hvacKw || 0));

    breakdown.push(
      { label: `Patient Rooms (${totalRooms})`, kw: round2(totalRooms * kwPerRoom) },
      { label: `Operating Rooms (${operatingRooms})`, kw: round2(operatingRooms * kwPerOperatingRoom) },
      { label: 'ICU & Medical Imaging', kw: round2(icuEquipmentKw) },
      { label: 'HVAC & Sterilization', kw: round2(hvacKw) }
    );
  } else if (facilityType === 'HOTEL') {
    const guestRooms = Math.max(0, Number(zones.guestRooms || 0));
    const occupancyPct = Math.min(100, Math.max(0, Number(zones.occupancyPct ?? 75)));
    const kwPerRoom = Math.max(0, Number(zones.kwPerRoom ?? 2.2));
    const kitchenKw = Math.max(0, Number(zones.kitchenKw || 0));
    const loungeKw = Math.max(0, Number(zones.loungeKw || 0));
    const laundryChillerKw = Math.max(0, Number(zones.laundryChillerKw || 0));
    const hvacKw = Math.max(0, Number(zones.hvacKw || 0));

    breakdown.push(
      { label: `Guest Rooms (${guestRooms} @ ${occupancyPct}% occ.)`, kw: round2(guestRooms * (occupancyPct / 100) * kwPerRoom) },
      { label: 'Kitchen & Dining', kw: round2(kitchenKw) },
      { label: 'Lounge & Lobby', kw: round2(loungeKw) },
      { label: 'Laundry & Chillers', kw: round2(laundryChillerKw) },
      { label: 'HVAC / Heating / Cooling', kw: round2(hvacKw) }
    );
  } else {
    const unitsOrFloors = Math.max(0, Number(zones.unitsOrFloors || 0));
    const kwPerUnit = Math.max(0, Number(zones.kwPerUnit ?? 4.5));
    const lightingKw = Math.max(0, Number(zones.lightingKw || 0));
    const elevatorsKw = Math.max(0, Number(zones.elevatorsKw || 0));
    const hvacKw = Math.max(0, Number(zones.hvacKw || 0));

    breakdown.push(
      { label: `Units / Zones (${unitsOrFloors})`, kw: round2(unitsOrFloors * kwPerUnit) },
      { label: 'Lighting & Common Areas', kw: round2(lightingKw) },
      { label: 'Elevators / Equipment', kw: round2(elevatorsKw) },
      { label: 'HVAC / Cooling', kw: round2(hvacKw) }
    );
  }

  const estimatedBaseLoadKw = round2(breakdown.reduce((sum, item) => sum + item.kw, 0));
  if (estimatedBaseLoadKw <= 0) {
    return { estimatedBaseLoadKw: null, estimatedDailyKwh: null, breakdown: [] };
  }
  return {
    estimatedBaseLoadKw,
    estimatedDailyKwh: round2(estimatedBaseLoadKw * 18.5),
    breakdown,
  };
}
