import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireOrganization } from '../middleware/auth.js';
import { buildFacilityLiveEstimate } from '../services/facilityEstimateService.js';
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

weatherRouter.get('/facilities/:facilityId/estimate', asyncHandler(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.tenant.organizationId }, select: { kind: true } });
  const facility = await prisma.facility.findFirst({
    where: {
      id: req.params.facilityId,
      ...(org?.kind === 'PROVIDER'
        ? { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' }
        : { organizationId: req.tenant.organizationId }),
    },
    include: { providerTariffPlan: true, provider: { select: { name: true, supplyAssets: true } } },
  });
  if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');
  const assets = await prisma.energyAsset.findMany({
    where: { facilityId: facility.id },
    orderBy: { createdAt: 'asc' },
  });
  try {
    const estimate = await buildFacilityLiveEstimate(facility, assets);
    res.json({ success: true, data: { estimate } });
  } catch {
    throw httpError(502, 'WEATHER_UNAVAILABLE', 'Current weather data could not be loaded. Recent measured readings are unaffected.');
  }
}));
