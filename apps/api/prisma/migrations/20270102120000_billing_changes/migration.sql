ALTER TYPE "InvoiceStatus" ADD VALUE 'VOID';
ALTER TYPE "AlertCategory" ADD VALUE 'BILLING';
ALTER TABLE "ProviderInvoice" ADD COLUMN "voidedAt" TIMESTAMP(3);
-- One check per facility and month, even if the automatic and a manual one are created together. A voided check can be replaced.
CREATE UNIQUE INDEX "ProviderInvoice_one_per_month" ON "ProviderInvoice"("providerId", "facilityId", "billingMonth") WHERE "voidedAt" IS NULL;
