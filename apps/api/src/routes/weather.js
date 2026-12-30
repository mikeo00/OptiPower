import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { facilityScope, requireAuth, requireOrganization } from '../middleware/auth.js';
import { buildFacilityLiveEstimate } from '../services/facilityEstimateService.js';
import { loadProviderShares } from '../services/providerAllocation.js';
import { searchWeatherLocations } from '../services/weatherService.js';

export const weatherRouter = Router();
weatherRouter.use(requireAuth, requireOrganization);

weatherRouter.get('/locations', asyncHandler(async (req, res) => {
  const parsed = z.string().trim().min(2).max(100).safeParse(String(req.query.q ?? ''));
  if (!parsed.success) throw httpError(400, 'INVALID_LOCATION_QUERY', 'Enter at least two letters for a city search');
  try {
    const locations = await searchWeatherLocations(parsed.data);
    res.json({ success: true, data: { locations } });
  } catch {
    throw httpError(502, 'GEOCODING_UNAVAILABLE', 'City lookup is temporarily unavailable. Try again shortly.');
  }
}));

const estimateInclude = {
  providerTariffPlan: true,
  provider: { select: { name: true, supplyAssets: true } },
  energyAssets: { orderBy: { createdAt: 'asc' } },
};
const estimateFacility = ({ energyAssets, ...facility }, shares) =>
  buildFacilityLiveEstimate({ ...facility, providerShare: shares.get(facility.id) }, energyAssets);

weatherRouter.get('/estimate-totals', asyncHandler(async (req, res) => {
  const facilityId = typeof req.query.facilityId === 'string' && req.query.facilityId !== 'all' ? req.query.facilityId : null;
  const facilities = await prisma.facility.findMany({
    where: { ...facilityScope(req.tenant), ...(facilityId ? { AND: { id: facilityId } } : {}) },
    include: estimateInclude,
  });
  const shares = await loadProviderShares([...new Set(facilities.map((facility) => facility.providerId))]);
  const estimates = [];
  // In groups, so a large organization does not open hundreds of weather requests at once.
  for (let start = 0; start < facilities.length; start += 10) {
    const results = await Promise.allSettled(facilities.slice(start, start + 10).map((facility) => estimateFacility(facility, shares)));
    estimates.push(...results.filter((result) => result.status === 'fulfilled').map((result) => result.value));
  }
  const known = estimates.filter((estimate) => estimate.current.demandKw != null);
  const total = (values) => (known.length ? values.reduce((sum, value) => sum + Number(value || 0), 0) : null);
  res.json({ success: true, data: { totals: {
    facilityCount: facilities.length,
    estimatedCount: known.length,
    allClosed: estimates.length > 0 && estimates.every((estimate) => estimate.current.scheduleOpen === false),
    demandKw: total(known.map((estimate) => estimate.current.demandKw)),
    next24hKwh: total(known.flatMap((estimate) => estimate.hourly.map((point) => point.demandKw))),
  } } });
}));

weatherRouter.get('/facilities/:facilityId/estimate', asyncHandler(async (req, res) => {
  const facility = await prisma.facility.findFirst({
    where: {
      id: req.params.facilityId,
      ...facilityScope(req.tenant),
    },
    include: estimateInclude,
  });
  if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');
  const shares = await loadProviderShares([facility.providerId]);
  try {
    const estimate = await estimateFacility(facility, shares);
    res.json({ success: true, data: { estimate } });
  } catch {
    throw httpError(502, 'WEATHER_UNAVAILABLE', 'Current weather data could not be loaded. Recent measured readings are unaffected.');
  }
}));
