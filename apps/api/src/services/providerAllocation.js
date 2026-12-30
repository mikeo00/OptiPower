import { prisma } from '../lib/prisma.js';

// The whole contracted limit is reserved, so later approvals cannot push
// simultaneous contracted demand past the provider's capacity.
export function facilityReservationKw(facility) {
  return Number(facility.providerTariffPlan?.maxGridCapacityKw || 0) || Number(facility.estimatedBaseLoadKw || 0);
}

// Approved facilities share a provider's sources in proportion to their
// reservations. Shares of one provider add up to 1, so no kW is used twice.
export function providerShares(facilities) {
  const totals = new Map();
  for (const facility of facilities) {
    const total = totals.get(facility.providerId) ?? { kw: 0, count: 0 };
    total.kw += facilityReservationKw(facility);
    total.count += 1;
    totals.set(facility.providerId, total);
  }
  return new Map(facilities.map((facility) => {
    const { kw, count } = totals.get(facility.providerId);
    return [facility.id, kw > 0 ? facilityReservationKw(facility) / kw : 1 / count];
  }));
}

export async function loadProviderShares(providerIds) {
  return providerShares(await prisma.facility.findMany({
    where: { providerId: { in: providerIds.filter(Boolean) }, providerConnectionStatus: 'APPROVED' },
    select: { id: true, providerId: true, estimatedBaseLoadKw: true, providerTariffPlan: { select: { maxGridCapacityKw: true } } },
  }));
}

export function scaleProviderAssets(supplyAssets, share = 1) {
  return (Array.isArray(supplyAssets) ? supplyAssets : []).map((asset) => ({
    ...asset,
    status: asset.status || 'ONLINE',
    capacityKw: Number(asset.capacityKw || 0) * share,
    metadata: asset.metadata?.energyCapacityKwh == null
      ? asset.metadata ?? null
      : { ...asset.metadata, energyCapacityKwh: Number(asset.metadata.energyCapacityKwh) * share },
  }));
}
