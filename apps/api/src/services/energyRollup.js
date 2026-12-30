import { prisma } from '../lib/prisma.js';

const utc = (date) => date.toISOString().slice(0, -1);

// One row per facility and time bucket, summed in the database so that long
// ranges are complete and cheap. Facility totals use facility-level readings
// (no asset, or a main meter); in an hour with a real reading, modelled samples
// are ignored so the same energy is not counted twice.
export async function energyBuckets({ facilityIds, since, until = new Date(), bucketMinutes = 60, assetId = null }) {
  if (!facilityIds.length) return [];
  const rows = await prisma.$queryRaw`
    WITH readings AS (
      SELECT m.*,
        COALESCE(m."solarUsedKw", 0) + COALESCE(m."batteryDischargeKw", 0) + m."generatorKw" + m."gridImportKw" AS "sourceKw",
        m."sourceBreakdownComplete" AND m."powerDemandKw" > 0 AS attributed,
        bool_or(m."dataSource" <> 'MODELLED') OVER (PARTITION BY m."facilityId", date_trunc('hour', m."recordedAt")) AS metered
      FROM "EnergyMeasurement" m
      LEFT JOIN "EnergyAsset" a ON a.id = m."assetId"
      WHERE m."facilityId" = ANY(${facilityIds}::text[])
        AND m."dataSource" <> 'SIMULATED'
        AND m."recordedAt" >= CAST(${utc(since)}::text AS timestamp)
        AND m."recordedAt" <= CAST(${utc(until)}::text AS timestamp)
        AND CASE WHEN ${assetId}::text IS NULL
          THEN m."assetId" IS NULL OR a."assetType" IN ('ENERGY_METER', 'MAIN_DISTRIBUTION')
          ELSE m."assetId" = ${assetId}::text END
    )
    SELECT "facilityId",
      date_bin(make_interval(mins => ${bucketMinutes}::int), "recordedAt", TIMESTAMP '2000-01-01') AS "start",
      COUNT(*)::int AS count,
      (COUNT(*) FILTER (WHERE "sourceBreakdownComplete"))::int AS "completeCount",
      (COUNT(*) FILTER (WHERE "dataSource" <> 'MODELLED'))::int AS "meteredCount",
      SUM("consumptionKwh") AS kwh,
      COALESCE(SUM("consumptionKwh" * COALESCE("solarUsedKw", 0) / GREATEST("powerDemandKw", "sourceKw")) FILTER (WHERE attributed), 0) AS "solarKwh",
      COALESCE(SUM("consumptionKwh" * COALESCE("batteryDischargeKw", 0) / GREATEST("powerDemandKw", "sourceKw")) FILTER (WHERE attributed), 0) AS "batteryKwh",
      COALESCE(SUM("consumptionKwh" * "generatorKw" / GREATEST("powerDemandKw", "sourceKw")) FILTER (WHERE attributed), 0) AS "generatorKwh",
      COALESCE(SUM("consumptionKwh" * "gridImportKw" / GREATEST("powerDemandKw", "sourceKw")) FILTER (WHERE attributed), 0) AS "gridKwh",
      -- Only the 10-minute sampler records purchased and provider power; for other readings, purchased energy is grid energy.
      COALESCE(SUM(CASE
        WHEN "purchasedKw" IS NOT NULL THEN "purchasedKw" / 6
        WHEN attributed THEN "consumptionKwh" * "gridImportKw" / GREATEST("powerDemandKw", "sourceKw")
        ELSE 0 END), 0) AS "purchasedKwh",
      COALESCE(SUM("providerSupplyKw" / 6), 0) AS "providerKwh",
      (COUNT(*) FILTER (WHERE "providerSupplyKw" IS NULL))::int AS "providerUnknownCount",
      MAX("powerDemandKw" + "unservedKw") AS "peakKw",
      AVG("powerDemandKw") AS "powerDemandKw",
      AVG("unservedKw") AS "unservedKw",
      AVG("renewableKw") AS "renewableKw",
      AVG("solarUsedKw") AS "solarUsedKw",
      AVG("generatorKw") AS "generatorKw",
      AVG("batteryDischargeKw") AS "batteryDischargeKw",
      AVG("gridImportKw") AS "gridImportKw",
      AVG("gridExportKw") AS "gridExportKw",
      AVG("batterySocPct") AS "batterySocPct",
      bool_or("isAnomaly") AS "isAnomaly"
    FROM readings
    WHERE NOT (metered AND "dataSource" = 'MODELLED')
    GROUP BY 1, 2
    ORDER BY 2, 1`;
  return rows.map((row) => ({
    ...row,
    unattributedKwh: Math.max(0, row.kwh - row.solarKwh - row.batteryKwh - row.generatorKwh - row.gridKwh),
    sourcesComplete: row.completeCount === row.count,
  }));
}

export async function latestReadings(facilityIds, { since = new Date(0), assetId = null } = {}) {
  if (!facilityIds.length) return [];
  return prisma.$queryRaw`
    SELECT latest.* FROM unnest(${facilityIds}::text[]) AS facility(id)
    CROSS JOIN LATERAL (
      SELECT m.* FROM "EnergyMeasurement" m
      LEFT JOIN "EnergyAsset" a ON a.id = m."assetId"
      WHERE m."facilityId" = facility.id
        AND m."dataSource" <> 'SIMULATED'
        AND m."recordedAt" >= CAST(${utc(since)}::text AS timestamp)
        AND CASE WHEN ${assetId}::text IS NULL
          THEN m."assetId" IS NULL OR a."assetType" IN ('ENERGY_METER', 'MAIN_DISTRIBUTION')
          ELSE m."assetId" = ${assetId}::text END
      ORDER BY m."recordedAt" DESC LIMIT 1
    ) latest
    ORDER BY latest."recordedAt" DESC`;
}
