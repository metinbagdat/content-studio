-- Consent-based Content Distribution & Audience Database (Phase 1)
-- Server-only access via Prisma (DATABASE_URL). RLS enabled with no anon/authenticated policies.

-- CreateEnum
CREATE TYPE "AudienceRole" AS ENUM ('OGRENCI', 'VELI', 'OGRETMEN', 'KURUM', 'UNIVERSITE');

-- CreateEnum
CREATE TYPE "ContactStatus" AS ENUM ('PENDING_CONFIRMATION', 'ACTIVE', 'UNSUBSCRIBED', 'DELETED');

-- CreateEnum
CREATE TYPE "ConsentChannel" AS ENUM ('EMAIL', 'WHATSAPP', 'TELEGRAM', 'SMS', 'SOCIAL_DM');

-- CreateEnum
CREATE TYPE "ConsentStatus" AS ENUM ('PENDING', 'GRANTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "IysRegistrationStatus" AS ENUM ('NOT_APPLICABLE', 'PENDING_REGISTRATION', 'REGISTERED', 'REVOKED');

-- CreateTable
CREATE TABLE "AudienceContact" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT,
    "phone" TEXT,
    "audienceRole" "AudienceRole" NOT NULL,
    "status" "ContactStatus" NOT NULL DEFAULT 'PENDING_CONFIRMATION',
    "isMinor" BOOLEAN NOT NULL DEFAULT false,
    "guardianName" TEXT,
    "guardianEmail" TEXT,
    "organizationName" TEXT,
    "city" TEXT,
    "gradeLevel" TEXT,
    "sourcePage" TEXT NOT NULL,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "unsubscribeTokenHash" TEXT NOT NULL,
    "unsubscribedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudienceContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceSegment" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "audienceRole" "AudienceRole" NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudienceSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactSegmentMembership" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "assignedBy" TEXT NOT NULL DEFAULT 'opt_in',
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactSegmentMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentTextVersion" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "audienceRole" "AudienceRole",
    "channel" "ConsentChannel" NOT NULL DEFAULT 'EMAIL',
    "title" TEXT NOT NULL,
    "bodyMarkdown" TEXT NOT NULL,
    "sha256Hash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsentTextVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactConsent" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "channel" "ConsentChannel" NOT NULL,
    "status" "ConsentStatus" NOT NULL DEFAULT 'PENDING',
    "consentTextVersionId" TEXT NOT NULL,
    "sourcePage" TEXT NOT NULL,
    "ipHash" TEXT,
    "userAgentHash" TEXT,
    "doubleOptInTokenHash" TEXT,
    "doubleOptInExpiresAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnReason" TEXT,
    "guardianConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "iysStatus" "IysRegistrationStatus" NOT NULL DEFAULT 'PENDING_REGISTRATION',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContactConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnsubscribeEvent" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "channel" "ConsentChannel" NOT NULL,
    "reason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'one_click_link',
    "ipHash" TEXT,
    "userAgentHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnsubscribeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DistributionAuditLog" (
    "id" TEXT NOT NULL,
    "contactId" TEXT,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL DEFAULT 'public',
    "metadata" JSONB,
    "ipHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DistributionAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AudienceContact_email_key" ON "AudienceContact"("email");
CREATE UNIQUE INDEX "AudienceContact_unsubscribeTokenHash_key" ON "AudienceContact"("unsubscribeTokenHash");
CREATE INDEX "AudienceContact_audienceRole_idx" ON "AudienceContact"("audienceRole");
CREATE INDEX "AudienceContact_status_idx" ON "AudienceContact"("status");
CREATE INDEX "AudienceContact_createdAt_idx" ON "AudienceContact"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceSegment_slug_key" ON "AudienceSegment"("slug");
CREATE INDEX "AudienceSegment_audienceRole_idx" ON "AudienceSegment"("audienceRole");
CREATE INDEX "AudienceSegment_isActive_idx" ON "AudienceSegment"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ContactSegmentMembership_contactId_segmentId_key" ON "ContactSegmentMembership"("contactId", "segmentId");
CREATE INDEX "ContactSegmentMembership_segmentId_idx" ON "ContactSegmentMembership"("segmentId");

-- CreateIndex
CREATE UNIQUE INDEX "ConsentTextVersion_code_version_key" ON "ConsentTextVersion"("code", "version");
CREATE INDEX "ConsentTextVersion_code_isActive_idx" ON "ConsentTextVersion"("code", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ContactConsent_doubleOptInTokenHash_key" ON "ContactConsent"("doubleOptInTokenHash");
CREATE UNIQUE INDEX "ContactConsent_contactId_channel_key" ON "ContactConsent"("contactId", "channel");
CREATE INDEX "ContactConsent_channel_status_idx" ON "ContactConsent"("channel", "status");
CREATE INDEX "ContactConsent_iysStatus_idx" ON "ContactConsent"("iysStatus");

-- CreateIndex
CREATE INDEX "UnsubscribeEvent_contactId_idx" ON "UnsubscribeEvent"("contactId");
CREATE INDEX "UnsubscribeEvent_createdAt_idx" ON "UnsubscribeEvent"("createdAt");

-- CreateIndex
CREATE INDEX "DistributionAuditLog_contactId_idx" ON "DistributionAuditLog"("contactId");
CREATE INDEX "DistributionAuditLog_action_idx" ON "DistributionAuditLog"("action");
CREATE INDEX "DistributionAuditLog_createdAt_idx" ON "DistributionAuditLog"("createdAt");

-- AddForeignKey
ALTER TABLE "ContactSegmentMembership" ADD CONSTRAINT "ContactSegmentMembership_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "AudienceContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContactSegmentMembership" ADD CONSTRAINT "ContactSegmentMembership_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "AudienceSegment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContactConsent" ADD CONSTRAINT "ContactConsent_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "AudienceContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContactConsent" ADD CONSTRAINT "ContactConsent_consentTextVersionId_fkey" FOREIGN KEY ("consentTextVersionId") REFERENCES "ConsentTextVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UnsubscribeEvent" ADD CONSTRAINT "UnsubscribeEvent_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "AudienceContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DistributionAuditLog" ADD CONSTRAINT "DistributionAuditLog_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "AudienceContact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Row Level Security (Supabase PostgREST server-only isolation)
ALTER TABLE "AudienceContact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AudienceSegment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactSegmentMembership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ConsentTextVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactConsent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UnsubscribeEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DistributionAuditLog" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    FOREACH t IN ARRAY ARRAY[
      'AudienceContact', 'AudienceSegment', 'ContactSegmentMembership',
      'ConsentTextVersion', 'ContactConsent', 'UnsubscribeEvent', 'DistributionAuditLog'
    ]
    LOOP
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
    END LOOP;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    FOREACH t IN ARRAY ARRAY[
      'AudienceContact', 'AudienceSegment', 'ContactSegmentMembership',
      'ConsentTextVersion', 'ContactConsent', 'UnsubscribeEvent', 'DistributionAuditLog'
    ]
    LOOP
      EXECUTE format('REVOKE ALL ON TABLE %I FROM authenticated', t);
    END LOOP;
  END IF;
END $$;
