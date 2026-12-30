-- These tables were first created with "prisma db push", so no migration recorded
-- them and a new database could not be deployed. A database that already has
-- them is left unchanged.
DO $baseline$
BEGIN
  IF to_regclass('"EnergyAsset"') IS NOT NULL THEN
    RETURN;
  END IF;

  CREATE TYPE "AlertCategory" AS ENUM (
      'HIGH_CONSUMPTION',
      'UNUSUAL_DEMAND',
      'EQUIPMENT_FAILURE',
      'BATTERY_LOW_CHARGE',
      'GENERATOR_PROBLEM',
      'SENSOR_DISCONNECTION',
      'FORECASTED_PEAK_DEMAND',
      'OPTIMIZATION_RECOMMENDATION'
  );

  CREATE TYPE "AlertSeverity" AS ENUM (
      'INFO',
      'WARNING',
      'CRITICAL'
  );

  CREATE TYPE "AlertStatus" AS ENUM (
      'OPEN',
      'ACKNOWLEDGED',
      'RESOLVED'
  );

  CREATE TYPE "AssetStatus" AS ENUM (
      'ONLINE',
      'OFFLINE',
      'WARNING',
      'FAULT',
      'STANDBY'
  );

  CREATE TYPE "AssetType" AS ENUM (
      'GRID_CONNECTION',
      'SOLAR_PANELS',
      'BATTERY_STORAGE',
      'DIESEL_GENERATOR',
      'ENERGY_METER',
      'SMART_SENSOR',
      'MAIN_DISTRIBUTION'
  );

  CREATE TYPE "DataSourceType" AS ENUM (
      'SENSOR',
      'SIMULATED',
      'EXTERNAL_API'
  );

  CREATE TYPE "EmailDeliveryStatus" AS ENUM (
      'PENDING',
      'SENT',
      'SKIPPED',
      'FAILED'
  );

  CREATE TYPE "FacilityType" AS ENUM (
      'FACTORY',
      'HOTEL',
      'HOSPITAL',
      'COMMERCIAL',
      'INDUSTRIAL',
      'CIVILIAN'
  );

  CREATE TYPE "ForecastGranularity" AS ENUM (
      'HOURLY',
      'DAILY'
  );

  CREATE TYPE "ForecastOrigin" AS ENUM (
      'SIMULATED',
      'BASELINE',
      'MODEL'
  );

  CREATE TYPE "InvoiceStatus" AS ENUM (
      'PENDING',
      'PAID'
  );

  CREATE TYPE "JobStatus" AS ENUM (
      'QUEUED',
      'RUNNING',
      'COMPLETED',
      'FAILED'
  );

  CREATE TYPE "OptimizationObjective" AS ENUM (
      'BALANCED',
      'MINIMIZE_COST',
      'MAXIMIZE_RENEWABLES',
      'PEAK_SHAVING'
  );

  CREATE TYPE "OrganizationCategory" AS ENUM (
      'GENERAL',
      'CIVILIAN_BUILDING',
      'COMMERCIAL_CENTER',
      'HOSPITAL',
      'HOTEL',
      'FACTORY',
      'INDUSTRIAL',
      'UTILITY_PROVIDER'
  );

  CREATE TYPE "OrganizationKind" AS ENUM (
      'CONSUMER',
      'PROVIDER'
  );

  CREATE TYPE "ProviderConnectionStatus" AS ENUM (
      'NONE',
      'PENDING',
      'APPROVED',
      'REJECTED'
  );

  CREATE TYPE "RecommendationStatus" AS ENUM (
      'PENDING',
      'APPROVED',
      'REJECTED'
  );

  CREATE TYPE "ReportFrequency" AS ENUM (
      'DAILY',
      'WEEKLY',
      'MONTHLY'
  );

  CREATE TYPE "ReportType" AS ENUM (
      'ENERGY_CONSUMPTION',
      'ENERGY_COST',
      'FACILITY_COMPARISON',
      'RENEWABLE_ENERGY',
      'CARBON_EMISSIONS',
      'FORECASTING',
      'OPTIMIZATION'
  );

  CREATE TYPE "TicketPriority" AS ENUM (
      'LOW',
      'MEDIUM',
      'HIGH',
      'URGENT'
  );

  CREATE TYPE "TicketStatus" AS ENUM (
      'OPEN',
      'IN_PROGRESS',
      'WAITING_ON_CUSTOMER',
      'RESOLVED',
      'CLOSED'
  );

  ALTER TABLE "Organization"
      ADD COLUMN category "OrganizationCategory" DEFAULT 'GENERAL'::"OrganizationCategory" NOT NULL,
      ADD COLUMN kind "OrganizationKind" DEFAULT 'CONSUMER'::"OrganizationKind" NOT NULL;

  ALTER TABLE "Facility"
      ADD COLUMN address text DEFAULT ''::text NOT NULL,
      ADD COLUMN "buildingAreaSqm" double precision DEFAULT 2500 NOT NULL,
      ADD COLUMN "energyTariff" text DEFAULT 'Standard Commercial ($0.14/kWh)'::text NOT NULL,
      ADD COLUMN "facilityType" "FacilityType" DEFAULT 'COMMERCIAL'::"FacilityType" NOT NULL,
      ADD COLUMN "gridConnection" text DEFAULT '3-Phase 400V / 500 kVA'::text NOT NULL,
      ADD COLUMN latitude double precision,
      ADD COLUMN longitude double precision,
      ADD COLUMN "operatingSchedule" text DEFAULT '24/7'::text NOT NULL,
      ADD COLUMN "timeZone" text DEFAULT 'UTC'::text NOT NULL,
      ADD COLUMN "estimatedBaseLoadKw" double precision,
      ADD COLUMN "providerId" text,
      ADD COLUMN "providerTariffPlanId" text,
      ADD COLUMN zones jsonb,
      ADD COLUMN "providerConnectionStatus" "ProviderConnectionStatus" DEFAULT 'NONE'::"ProviderConnectionStatus" NOT NULL,
      ADD COLUMN "providerReviewedAt" timestamp(3) without time zone;

  CREATE TABLE "Alert" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text,
      "assetId" text,
      category "AlertCategory" NOT NULL,
      severity "AlertSeverity" DEFAULT 'WARNING'::"AlertSeverity" NOT NULL,
      status "AlertStatus" DEFAULT 'OPEN'::"AlertStatus" NOT NULL,
      title text NOT NULL,
      message text NOT NULL,
      "isRead" boolean DEFAULT false NOT NULL,
      "readAt" timestamp(3) without time zone,
      metadata jsonb,
      "emailRecipient" text,
      "emailStatus" "EmailDeliveryStatus" DEFAULT 'PENDING'::"EmailDeliveryStatus" NOT NULL,
      "emailError" text,
      "emailSentAt" timestamp(3) without time zone,
      "createdById" text,
      "acknowledgedById" text,
      "acknowledgedAt" timestamp(3) without time zone,
      "resolvedById" text,
      "resolvedAt" timestamp(3) without time zone,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "AuditLog" (
      id text NOT NULL,
      "organizationId" text,
      "userId" text,
      action text NOT NULL,
      "resourceType" text NOT NULL,
      "resourceId" text,
      "ipAddress" text,
      "userAgent" text,
      metadata jsonb,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
  );

  CREATE TABLE "DashboardLayout" (
      id text NOT NULL,
      "userId" text NOT NULL,
      "organizationId" text NOT NULL,
      widgets jsonb NOT NULL,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "EnergyAsset" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text NOT NULL,
      name text NOT NULL,
      "assetType" "AssetType" NOT NULL,
      status "AssetStatus" DEFAULT 'ONLINE'::"AssetStatus" NOT NULL,
      "capacityKw" double precision DEFAULT 100 NOT NULL,
      "currentPowerKw" double precision DEFAULT 0 NOT NULL,
      "batteryChargePct" double precision,
      metadata jsonb,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "EnergyDiagram" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text NOT NULL,
      nodes jsonb NOT NULL,
      edges jsonb NOT NULL,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "EnergyMeasurement" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text NOT NULL,
      "assetId" text,
      "dataSource" "DataSourceType" DEFAULT 'SENSOR'::"DataSourceType" NOT NULL,
      "consumptionKwh" double precision NOT NULL,
      "powerDemandKw" double precision NOT NULL,
      "voltageV" double precision,
      "currentA" double precision,
      "renewableKw" double precision DEFAULT 0 NOT NULL,
      "batterySocPct" double precision,
      "gridImportKw" double precision DEFAULT 0 NOT NULL,
      "gridExportKw" double precision DEFAULT 0 NOT NULL,
      "isAnomaly" boolean DEFAULT false NOT NULL,
      "anomalyReason" text,
      "recordedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
  );

  CREATE TABLE "FacilityAssignment" (
      id text NOT NULL,
      "facilityId" text NOT NULL,
      "userId" text NOT NULL,
      role "MemberRole" NOT NULL,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
  );

  CREATE TABLE "ForecastPoint" (
      id text NOT NULL,
      "forecastRunId" text NOT NULL,
      "targetAt" timestamp(3) without time zone NOT NULL,
      "predictedKwh" double precision NOT NULL,
      "predictedDemandKw" double precision NOT NULL,
      "lowerBoundKwh" double precision NOT NULL,
      "upperBoundKwh" double precision NOT NULL,
      "predictedCostUsd" double precision NOT NULL,
      "actualKwh" double precision,
      "actualDemandKw" double precision
  );

  CREATE TABLE "ForecastRun" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text NOT NULL,
      "requestedById" text,
      granularity "ForecastGranularity" DEFAULT 'HOURLY'::"ForecastGranularity" NOT NULL,
      "horizonCount" integer DEFAULT 24 NOT NULL,
      algorithm text DEFAULT 'SEASONAL_MOVING_AVG'::text NOT NULL,
      origin "ForecastOrigin" DEFAULT 'BASELINE'::"ForecastOrigin" NOT NULL,
      status "JobStatus" DEFAULT 'QUEUED'::"JobStatus" NOT NULL,
      "errorMessage" text,
      "forecastedPeakKw" double precision,
      "forecastedTotalKwh" double precision,
      "forecastedCostUsd" double precision,
      "maeKwh" double precision,
      "mapePct" double precision,
      "rmseKwh" double precision,
      assumptions jsonb,
      "historicalSeries" jsonb,
      "startedAt" timestamp(3) without time zone,
      "completedAt" timestamp(3) without time zone,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "OptimizationRecommendation" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "optimizationRunId" text NOT NULL,
      category text NOT NULL,
      title text NOT NULL,
      rationale text NOT NULL,
      "estimatedSavingsUsd" double precision DEFAULT 0 NOT NULL,
      "peakImpactKw" double precision DEFAULT 0 NOT NULL,
      status "RecommendationStatus" DEFAULT 'PENDING'::"RecommendationStatus" NOT NULL,
      "reviewedById" text,
      "reviewedAt" timestamp(3) without time zone,
      "reviewNote" text,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "OptimizationRun" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text NOT NULL,
      "requestedById" text,
      name text DEFAULT 'Facility Optimization'::text NOT NULL,
      objective "OptimizationObjective" DEFAULT 'BALANCED'::"OptimizationObjective" NOT NULL,
      status "JobStatus" DEFAULT 'QUEUED'::"JobStatus" NOT NULL,
      "errorMessage" text,
      inputs jsonb NOT NULL,
      assumptions jsonb,
      "baselineCostUsd" double precision,
      "optimizedCostUsd" double precision,
      "estimatedSavingsUsd" double precision,
      "estimatedSavingsPct" double precision,
      "baselinePeakKw" double precision,
      "optimizedPeakKw" double precision,
      "peakReductionKw" double precision,
      "renewableUtilizationPct" double precision,
      schedule jsonb,
      "startedAt" timestamp(3) without time zone,
      "completedAt" timestamp(3) without time zone,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "ProviderInvoice" (
      id text NOT NULL,
      "providerId" text NOT NULL,
      "consumerOrganizationId" text NOT NULL,
      "facilityId" text NOT NULL,
      "billingMonth" text NOT NULL,
      "kwhUsed" double precision NOT NULL,
      "amountUsd" double precision NOT NULL,
      status "InvoiceStatus" DEFAULT 'PENDING'::"InvoiceStatus" NOT NULL,
      note text,
      "issuedById" text,
      "paidById" text,
      "paidAt" timestamp(3) without time zone,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "ProviderTariffPlan" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      name text NOT NULL,
      "offPeakRate" double precision DEFAULT 0.09 NOT NULL,
      "shoulderRate" double precision DEFAULT 0.15 NOT NULL,
      "peakRate" double precision DEFAULT 0.26 NOT NULL,
      "peakStartHour" integer DEFAULT 16 NOT NULL,
      "peakEndHour" integer DEFAULT 21 NOT NULL,
      "maxGridCapacityKw" double precision DEFAULT 500 NOT NULL,
      "isDefault" boolean DEFAULT false NOT NULL,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "Report" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text,
      "requestedById" text,
      title text NOT NULL,
      "reportType" "ReportType" NOT NULL,
      status "JobStatus" DEFAULT 'QUEUED'::"JobStatus" NOT NULL,
      "errorMessage" text,
      "startDate" timestamp(3) without time zone NOT NULL,
      "endDate" timestamp(3) without time zone NOT NULL,
      summary jsonb,
      "chartData" jsonb,
      rows jsonb,
      "csvContent" text,
      "startedAt" timestamp(3) without time zone,
      "completedAt" timestamp(3) without time zone,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "ReportSchedule" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text,
      "createdById" text,
      name text NOT NULL,
      "reportType" "ReportType" NOT NULL,
      frequency "ReportFrequency" DEFAULT 'WEEKLY'::"ReportFrequency" NOT NULL,
      "recipientEmail" text,
      "isActive" boolean DEFAULT true NOT NULL,
      "lastRunAt" timestamp(3) without time zone,
      "nextRunAt" timestamp(3) without time zone NOT NULL,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
  );

  CREATE TABLE "SupportMessage" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "ticketId" text NOT NULL,
      "senderId" text NOT NULL,
      body text NOT NULL,
      "isInternalNote" boolean DEFAULT false NOT NULL,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
  );

  CREATE TABLE "SupportTicket" (
      id text NOT NULL,
      "organizationId" text NOT NULL,
      "facilityId" text,
      "createdById" text NOT NULL,
      "assignedToId" text,
      subject text NOT NULL,
      category text DEFAULT 'OPERATIONAL'::text NOT NULL,
      priority "TicketPriority" DEFAULT 'MEDIUM'::"TicketPriority" NOT NULL,
      status "TicketStatus" DEFAULT 'OPEN'::"TicketStatus" NOT NULL,
      "lastMessageAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL,
      "alertId" text,
      "targetOrganizationId" text
  );

  ALTER TABLE "Alert" ADD CONSTRAINT "Alert_pkey" PRIMARY KEY (id);

  ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_pkey" PRIMARY KEY (id);

  ALTER TABLE "DashboardLayout" ADD CONSTRAINT "DashboardLayout_pkey" PRIMARY KEY (id);

  ALTER TABLE "EnergyAsset" ADD CONSTRAINT "EnergyAsset_pkey" PRIMARY KEY (id);

  ALTER TABLE "EnergyDiagram" ADD CONSTRAINT "EnergyDiagram_pkey" PRIMARY KEY (id);

  ALTER TABLE "EnergyMeasurement" ADD CONSTRAINT "EnergyMeasurement_pkey" PRIMARY KEY (id);

  ALTER TABLE "FacilityAssignment" ADD CONSTRAINT "FacilityAssignment_pkey" PRIMARY KEY (id);

  ALTER TABLE "ForecastPoint" ADD CONSTRAINT "ForecastPoint_pkey" PRIMARY KEY (id);

  ALTER TABLE "ForecastRun" ADD CONSTRAINT "ForecastRun_pkey" PRIMARY KEY (id);

  ALTER TABLE "OptimizationRecommendation" ADD CONSTRAINT "OptimizationRecommendation_pkey" PRIMARY KEY (id);

  ALTER TABLE "OptimizationRun" ADD CONSTRAINT "OptimizationRun_pkey" PRIMARY KEY (id);

  ALTER TABLE "ProviderInvoice" ADD CONSTRAINT "ProviderInvoice_pkey" PRIMARY KEY (id);

  ALTER TABLE "ProviderTariffPlan" ADD CONSTRAINT "ProviderTariffPlan_pkey" PRIMARY KEY (id);

  ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY (id);

  ALTER TABLE "Report" ADD CONSTRAINT "Report_pkey" PRIMARY KEY (id);

  ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_pkey" PRIMARY KEY (id);

  ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_pkey" PRIMARY KEY (id);

  CREATE INDEX "Alert_facilityId_createdAt_idx" ON "Alert" ("facilityId", "createdAt");

  CREATE INDEX "Alert_organizationId_status_isRead_createdAt_idx" ON "Alert" ("organizationId", status, "isRead", "createdAt");

  CREATE INDEX "AuditLog_organizationId_createdAt_idx" ON "AuditLog" ("organizationId", "createdAt");

  CREATE INDEX "AuditLog_userId_createdAt_idx" ON "AuditLog" ("userId", "createdAt");

  CREATE INDEX "DashboardLayout_organizationId_idx" ON "DashboardLayout" ("organizationId");

  CREATE UNIQUE INDEX "DashboardLayout_userId_organizationId_key" ON "DashboardLayout" ("userId", "organizationId");

  CREATE INDEX "EnergyAsset_organizationId_facilityId_idx" ON "EnergyAsset" ("organizationId", "facilityId");

  CREATE UNIQUE INDEX "EnergyDiagram_facilityId_key" ON "EnergyDiagram" ("facilityId");

  CREATE INDEX "EnergyDiagram_organizationId_idx" ON "EnergyDiagram" ("organizationId");

  CREATE INDEX "EnergyMeasurement_assetId_recordedAt_idx" ON "EnergyMeasurement" ("assetId", "recordedAt");

  CREATE INDEX "EnergyMeasurement_organizationId_facilityId_recordedAt_idx" ON "EnergyMeasurement" ("organizationId", "facilityId", "recordedAt");

  CREATE UNIQUE INDEX "FacilityAssignment_facilityId_userId_key" ON "FacilityAssignment" ("facilityId", "userId");

  CREATE INDEX "FacilityAssignment_userId_idx" ON "FacilityAssignment" ("userId");

  CREATE INDEX "ForecastPoint_forecastRunId_targetAt_idx" ON "ForecastPoint" ("forecastRunId", "targetAt");

  CREATE INDEX "ForecastRun_organizationId_facilityId_createdAt_idx" ON "ForecastRun" ("organizationId", "facilityId", "createdAt");

  CREATE INDEX "OptimizationRecommendation_organizationId_optimizationRunId_idx" ON "OptimizationRecommendation" ("organizationId", "optimizationRunId");

  CREATE INDEX "OptimizationRun_organizationId_facilityId_createdAt_idx" ON "OptimizationRun" ("organizationId", "facilityId", "createdAt");

  CREATE INDEX "ProviderInvoice_consumerOrganizationId_status_createdAt_idx" ON "ProviderInvoice" ("consumerOrganizationId", status, "createdAt");

  CREATE INDEX "ProviderInvoice_providerId_createdAt_idx" ON "ProviderInvoice" ("providerId", "createdAt");

  CREATE INDEX "ProviderTariffPlan_organizationId_idx" ON "ProviderTariffPlan" ("organizationId");

  CREATE INDEX "ReportSchedule_organizationId_isActive_idx" ON "ReportSchedule" ("organizationId", "isActive");

  CREATE INDEX "Report_organizationId_createdAt_idx" ON "Report" ("organizationId", "createdAt");

  CREATE INDEX "SupportMessage_organizationId_idx" ON "SupportMessage" ("organizationId");

  CREATE INDEX "SupportMessage_ticketId_createdAt_idx" ON "SupportMessage" ("ticketId", "createdAt");

  CREATE INDEX "SupportTicket_organizationId_status_lastMessageAt_idx" ON "SupportTicket" ("organizationId", status, "lastMessageAt");

  CREATE INDEX "SupportTicket_targetOrganizationId_status_lastMessageAt_idx" ON "SupportTicket" ("targetOrganizationId", status, "lastMessageAt");

  ALTER TABLE "Alert" ADD CONSTRAINT "Alert_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "Alert" ADD CONSTRAINT "Alert_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "EnergyAsset"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "Alert" ADD CONSTRAINT "Alert_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "Alert" ADD CONSTRAINT "Alert_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "Alert" ADD CONSTRAINT "Alert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "Alert" ADD CONSTRAINT "Alert_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "DashboardLayout" ADD CONSTRAINT "DashboardLayout_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "DashboardLayout" ADD CONSTRAINT "DashboardLayout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "EnergyAsset" ADD CONSTRAINT "EnergyAsset_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "EnergyAsset" ADD CONSTRAINT "EnergyAsset_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "EnergyDiagram" ADD CONSTRAINT "EnergyDiagram_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "EnergyDiagram" ADD CONSTRAINT "EnergyDiagram_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "EnergyMeasurement" ADD CONSTRAINT "EnergyMeasurement_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "EnergyAsset"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "EnergyMeasurement" ADD CONSTRAINT "EnergyMeasurement_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "EnergyMeasurement" ADD CONSTRAINT "EnergyMeasurement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "FacilityAssignment" ADD CONSTRAINT "FacilityAssignment_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "FacilityAssignment" ADD CONSTRAINT "FacilityAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "Facility" ADD CONSTRAINT "Facility_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "Facility" ADD CONSTRAINT "Facility_providerTariffPlanId_fkey" FOREIGN KEY ("providerTariffPlanId") REFERENCES "ProviderTariffPlan"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "ForecastPoint" ADD CONSTRAINT "ForecastPoint_forecastRunId_fkey" FOREIGN KEY ("forecastRunId") REFERENCES "ForecastRun"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "ForecastRun" ADD CONSTRAINT "ForecastRun_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "ForecastRun" ADD CONSTRAINT "ForecastRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "ForecastRun" ADD CONSTRAINT "ForecastRun_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "OptimizationRecommendation" ADD CONSTRAINT "OptimizationRecommendation_optimizationRunId_fkey" FOREIGN KEY ("optimizationRunId") REFERENCES "OptimizationRun"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "OptimizationRecommendation" ADD CONSTRAINT "OptimizationRecommendation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "OptimizationRecommendation" ADD CONSTRAINT "OptimizationRecommendation_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "OptimizationRun" ADD CONSTRAINT "OptimizationRun_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "OptimizationRun" ADD CONSTRAINT "OptimizationRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "OptimizationRun" ADD CONSTRAINT "OptimizationRun_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "ProviderInvoice" ADD CONSTRAINT "ProviderInvoice_consumerOrganizationId_fkey" FOREIGN KEY ("consumerOrganizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "ProviderInvoice" ADD CONSTRAINT "ProviderInvoice_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "ProviderInvoice" ADD CONSTRAINT "ProviderInvoice_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "ProviderTariffPlan" ADD CONSTRAINT "ProviderTariffPlan_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "Report" ADD CONSTRAINT "Report_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "Report" ADD CONSTRAINT "Report_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "Report" ADD CONSTRAINT "Report_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"(id) ON UPDATE CASCADE ON DELETE SET NULL;

  ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;

  ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_targetOrganizationId_fkey" FOREIGN KEY ("targetOrganizationId") REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;
END
$baseline$;
