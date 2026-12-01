-- ==============================================================================
-- PropertyStack Production Go-Live Database Rollout (100% Idempotent)
-- ==============================================================================
-- Run this ENTIRE script once in the Supabase SQL Editor BEFORE pushing main.
-- Safe to re-run: every enum value, column, table, index, constraint, and RLS
-- policy uses IF NOT EXISTS / DROP POLICY IF EXISTS guards.
--
-- What this script does:
--   PART A: Applies all 7 additive schema migrations (LeaseStatus enum values,
--           Lease execution fields, LegalLeaseRequest tracking & witness fields,
--           User address/occupation/signatureUrl, and BankAccountChangeRequest).
--   PART B: Enables Row Level Security (RLS), revokes anon/public write access,
--           grants service_role access, and installs scoped read policies on
--           all 21 public tables.
--   PART C: Runs a read-only verification query showing RLS status for all 21
--           tables (every row should show rowsecurity = true).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- PART A: Additive Schema Migrations
-- (ALTER TYPE ... ADD VALUE runs outside an explicit BEGIN/COMMIT block)
-- ------------------------------------------------------------------------------

-- A1. LeaseStatus enum values
ALTER TYPE public."LeaseStatus" ADD VALUE IF NOT EXISTS 'PENDING_LANDLORD_SIGNATURE';
ALTER TYPE public."LeaseStatus" ADD VALUE IF NOT EXISTS 'LANDLORD_SIGNED';

-- A2. Lease sequential execution & executed PDF URL fields
ALTER TABLE public."Lease"
  ADD COLUMN IF NOT EXISTS "landlordSignatureUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "landlordSignedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "tenantSignedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "executedDocUrl" TEXT;

-- A3. User legal profile & reusable witness signature fields
ALTER TABLE public."User"
  ADD COLUMN IF NOT EXISTS "address" TEXT,
  ADD COLUMN IF NOT EXISTS "occupation" TEXT,
  ADD COLUMN IF NOT EXISTS "signatureUrl" TEXT;

-- A4. LegalLeaseRequest tracking, witness, and occupation fields
ALTER TABLE public."LegalLeaseRequest"
  ADD COLUMN IF NOT EXISTS "requestedById" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentReference" TEXT,
  ADD COLUMN IF NOT EXISTS "peculiarClauses" TEXT,
  ADD COLUMN IF NOT EXISTS "managerAddress" TEXT,
  ADD COLUMN IF NOT EXISTS "managerSignatureUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "landlordOccupation" TEXT,
  ADD COLUMN IF NOT EXISTS "managerOccupation" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'LegalLeaseRequest_requestedById_fkey'
  ) THEN
    ALTER TABLE public."LegalLeaseRequest"
      ADD CONSTRAINT "LegalLeaseRequest_requestedById_fkey"
      FOREIGN KEY ("requestedById") REFERENCES public."User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "LegalLeaseRequest_requestedById_idx"
  ON public."LegalLeaseRequest"("requestedById");

-- A5. BankAccountChangeRequest table (dual-control payout bank change workflow)
CREATE TABLE IF NOT EXISTS public."BankAccountChangeRequest" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "landlordId" TEXT NOT NULL,
  "requestedById" TEXT NOT NULL,
  "currentBankCode" TEXT,
  "currentAccountNumber" TEXT,
  "currentAccountName" TEXT,
  "proposedBankCode" TEXT NOT NULL,
  "proposedAccountNumber" TEXT NOT NULL,
  "proposedAccountName" TEXT NOT NULL,
  "reason" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "rejectionReason" TEXT,
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BankAccountChangeRequest_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankAccountChangeRequest_workspaceId_fkey'
  ) THEN
    ALTER TABLE public."BankAccountChangeRequest"
      ADD CONSTRAINT "BankAccountChangeRequest_workspaceId_fkey"
      FOREIGN KEY ("workspaceId") REFERENCES public."Workspace"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankAccountChangeRequest_landlordId_fkey'
  ) THEN
    ALTER TABLE public."BankAccountChangeRequest"
      ADD CONSTRAINT "BankAccountChangeRequest_landlordId_fkey"
      FOREIGN KEY ("landlordId") REFERENCES public."User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankAccountChangeRequest_requestedById_fkey'
  ) THEN
    ALTER TABLE public."BankAccountChangeRequest"
      ADD CONSTRAINT "BankAccountChangeRequest_requestedById_fkey"
      FOREIGN KEY ("requestedById") REFERENCES public."User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "BankAccountChangeRequest_workspaceId_idx"
  ON public."BankAccountChangeRequest"("workspaceId");
CREATE INDEX IF NOT EXISTS "BankAccountChangeRequest_landlordId_idx"
  ON public."BankAccountChangeRequest"("landlordId");
CREATE INDEX IF NOT EXISTS "BankAccountChangeRequest_status_idx"
  ON public."BankAccountChangeRequest"("status");

-- ------------------------------------------------------------------------------
-- PART B: Row Level Security (RLS) Across All 21 Public Tables
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_workspace_member(ws_id TEXT)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public."WorkspaceMember"
    WHERE "workspaceId" = ws_id
      AND "userId" = auth.uid()::text
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_workspace_management(ws_id TEXT)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public."WorkspaceMember"
    WHERE "workspaceId" = ws_id
      AND "userId" = auth.uid()::text
      AND role::text IN ('PROPERTY_MANAGER', 'LANDLORD')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_tenant_record(t_id TEXT)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public."Tenant" t
    WHERE t.id = t_id
      AND t."deletedAt" IS NULL
      AND (
        t.id = auth.uid()::text
        OR (
          t.email IS NOT NULL
          AND lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        )
      )
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'User', 'Workspace', 'WorkspaceMember', 'Property', 'Unit', 'Tenant',
    'Lease', 'Payment', 'PaymentTransaction', 'MaintenanceRequest', 'Notification',
    'ErrorLog', 'MaintenanceMessage', 'RentReminder', 'LeaseRenewalOffer',
    'WebhookEvent', 'SecurityAuditLog', 'UpgradeRequest', 'LegalLeaseRequest',
    'AuditLog', 'BankAccountChangeRequest'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon;', t);
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM authenticated;', t);
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role;', t);
    END IF;
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Users can view and update own profile" ON public."User";
DROP POLICY IF EXISTS "Users can view own profile" ON public."User";
CREATE POLICY "Users can view own profile" ON public."User"
  FOR SELECT TO authenticated
  USING (id = auth.uid()::text);

DROP POLICY IF EXISTS "Members can view their workspace memberships" ON public."WorkspaceMember";
CREATE POLICY "Members can view their workspace memberships" ON public."WorkspaceMember"
  FOR SELECT TO authenticated
  USING ("userId" = auth.uid()::text);

DROP POLICY IF EXISTS "Members can view their workspaces" ON public."Workspace";
CREATE POLICY "Members can view their workspaces" ON public."Workspace"
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(id));

DROP POLICY IF EXISTS "Workspace members can view properties" ON public."Property";
CREATE POLICY "Workspace members can view properties" ON public."Property"
  FOR SELECT TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR EXISTS (
      SELECT 1 FROM public."Lease" l
      WHERE l."propertyId" = public."Property".id
        AND public.is_tenant_record(l."tenantId")
    )
  );

DROP POLICY IF EXISTS "Workspace members can view units" ON public."Unit";
CREATE POLICY "Workspace members can view units" ON public."Unit"
  FOR SELECT TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR EXISTS (
      SELECT 1 FROM public."Lease" l
      WHERE l."unitId" = public."Unit".id
        AND public.is_tenant_record(l."tenantId")
    )
  );

DROP POLICY IF EXISTS "Workspace members can view tenants" ON public."Tenant";
CREATE POLICY "Workspace members can view tenants" ON public."Tenant"
  FOR SELECT TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR public.is_tenant_record(id)
  );

DROP POLICY IF EXISTS "Workspace members can view leases" ON public."Lease";
CREATE POLICY "Workspace members can view leases" ON public."Lease"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public."Property" p
      WHERE p.id = public."Lease"."propertyId"
        AND public.is_workspace_management(p."workspaceId")
    )
    OR public.is_tenant_record("tenantId")
  );

DROP POLICY IF EXISTS "Workspace members can view payments" ON public."Payment";
CREATE POLICY "Workspace members can view payments" ON public."Payment"
  FOR SELECT TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR EXISTS (
      SELECT 1 FROM public."Lease" l
      WHERE l.id = public."Payment"."leaseId"
        AND public.is_tenant_record(l."tenantId")
    )
  );

DROP POLICY IF EXISTS "Workspace members can view maintenance requests" ON public."MaintenanceRequest";
CREATE POLICY "Workspace members can view maintenance requests" ON public."MaintenanceRequest"
  FOR SELECT TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR public.is_tenant_record("tenantId")
  );

DROP POLICY IF EXISTS "Management can view bank account change requests" ON public."BankAccountChangeRequest";
CREATE POLICY "Management can view bank account change requests" ON public."BankAccountChangeRequest"
  FOR SELECT TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR "landlordId" = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users view own notifications" ON public."Notification";
CREATE POLICY "Users view own notifications" ON public."Notification"
  FOR SELECT TO authenticated
  USING ("userId" = auth.uid()::text);

DROP POLICY IF EXISTS "Deny authenticated direct log writes" ON public."SecurityAuditLog";
CREATE POLICY "Deny authenticated direct log writes" ON public."SecurityAuditLog"
  FOR ALL TO authenticated
  USING (false);

DROP POLICY IF EXISTS "Deny authenticated direct error log writes" ON public."ErrorLog";
CREATE POLICY "Deny authenticated direct error log writes" ON public."ErrorLog"
  FOR ALL TO authenticated
  USING (false);

-- ------------------------------------------------------------------------------
-- PART C: Post-Rollout Verification (Read-Only)
-- Confirm all 21 tables appear with rowsecurity = true
-- ------------------------------------------------------------------------------
SELECT
  tablename,
  rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'User', 'Workspace', 'WorkspaceMember', 'Property', 'Unit', 'Tenant',
    'Lease', 'Payment', 'PaymentTransaction', 'MaintenanceRequest', 'Notification',
    'ErrorLog', 'MaintenanceMessage', 'RentReminder', 'LeaseRenewalOffer',
    'WebhookEvent', 'SecurityAuditLog', 'UpgradeRequest', 'LegalLeaseRequest',
    'AuditLog', 'BankAccountChangeRequest'
  )
ORDER BY tablename;
