-- Energy bought from a provider can come from any of its sources, not only its grid.
ALTER TABLE "EnergyMeasurement"
  ADD COLUMN "providerSupplyKw" DOUBLE PRECISION,
  ADD COLUMN "purchasedKw" DOUBLE PRECISION;

-- Facility IDs are unique across organizations, so this index covers both scopes.
DROP INDEX "EnergyMeasurement_organizationId_facilityId_recordedAt_idx";
CREATE INDEX "EnergyMeasurement_facilityId_recordedAt_idx" ON "EnergyMeasurement"("facilityId", "recordedAt");

-- The schema's default tariff text changed without a migration.
ALTER TABLE "Facility" ALTER COLUMN "energyTariff" SET DEFAULT '$0.56/kWh (Lebanon private generator reference, Nov 2026)';
