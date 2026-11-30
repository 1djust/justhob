-- ==============================================================================
-- PropertyStack Production Database Row Level Security (RLS) Policy Migration
-- ==============================================================================
-- Description:
-- Enforces database-level multi-tenant & role-scoped isolation across all 21
-- public schema tables.
-- 1. Enables ROW LEVEL SECURITY on every table (including BankAccountChangeRequest).
-- 2. Revokes table access from anonymous (anon) Supabase API clients (Default Deny).
-- 3. Grants full bypass/access to service_role (used by backend Fastify API & Prisma).
-- 4. Enforces least-privilege, role-scoped read policies for authenticated PostgREST
--    clients (blocking self-role-escalation on User and cross-tenant reads).
-- ==============================================================================

-- Helper Function: Check if the authenticated Supabase user is an active member of the workspace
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

-- Helper Function: Check if the authenticated user is workspace management (PROPERTY_MANAGER or LANDLORD)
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

-- Helper Function: Check if a Tenant record belongs to the authenticated Supabase user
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

-- ------------------------------------------------------------------------------
-- 1. Enable RLS on All Tables
-- ------------------------------------------------------------------------------

ALTER TABLE IF EXISTS public."User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."Workspace" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."WorkspaceMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."Property" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."Unit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."Lease" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."PaymentTransaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."MaintenanceRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."ErrorLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."MaintenanceMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."RentReminder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."LeaseRenewalOffer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."WebhookEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."SecurityAuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."UpgradeRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."LegalLeaseRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public."BankAccountChangeRequest" ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 2. Revoke All Direct Public / Anon Permissions (Zero-Trust Default Deny)
-- ------------------------------------------------------------------------------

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
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon;', t);
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM authenticated;', t);
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 3. Grant Service Role Full Access (Backend API & Prisma Superuser)
-- ------------------------------------------------------------------------------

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
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role;', t);
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 4. Define Scoped Read-Only Policies for Authenticated PostgREST Clients
--    (All mutations must go through the Fastify API using service_role)
-- ------------------------------------------------------------------------------

-- User Profile Policy: Users may ONLY read their own row (prevents self-promoting role/isActive)
DROP POLICY IF EXISTS "Users can view and update own profile" ON public."User";
DROP POLICY IF EXISTS "Users can view own profile" ON public."User";
CREATE POLICY "Users can view own profile" ON public."User"
  FOR SELECT
  TO authenticated
  USING (id = auth.uid()::text);

-- Workspace Membership Policy: Users can view memberships they belong to
DROP POLICY IF EXISTS "Members can view their workspace memberships" ON public."WorkspaceMember";
CREATE POLICY "Members can view their workspace memberships" ON public."WorkspaceMember"
  FOR SELECT
  TO authenticated
  USING ("userId" = auth.uid()::text);

-- Workspace Policy: Members can view workspaces they belong to
DROP POLICY IF EXISTS "Members can view their workspaces" ON public."Workspace";
CREATE POLICY "Members can view their workspaces" ON public."Workspace"
  FOR SELECT
  TO authenticated
  USING (public.is_workspace_member(id));

-- Property Policy: Management sees workspace properties; tenants see only properties they lease
DROP POLICY IF EXISTS "Workspace members can view properties" ON public."Property";
CREATE POLICY "Workspace members can view properties" ON public."Property"
  FOR SELECT
  TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR EXISTS (
      SELECT 1 FROM public."Lease" l
      WHERE l."propertyId" = public."Property".id
        AND public.is_tenant_record(l."tenantId")
    )
  );

-- Unit Policy: Management sees workspace units; tenants see only units they lease
DROP POLICY IF EXISTS "Workspace members can view units" ON public."Unit";
CREATE POLICY "Workspace members can view units" ON public."Unit"
  FOR SELECT
  TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR EXISTS (
      SELECT 1 FROM public."Lease" l
      WHERE l."unitId" = public."Unit".id
        AND public.is_tenant_record(l."tenantId")
    )
  );

-- Tenant Policy: Management sees workspace tenants; tenants see ONLY their own record
DROP POLICY IF EXISTS "Workspace members can view tenants" ON public."Tenant";
CREATE POLICY "Workspace members can view tenants" ON public."Tenant"
  FOR SELECT
  TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR public.is_tenant_record(id)
  );

-- Lease Policy: Joined via Property (Lease has no workspaceId column); tenants see only own leases
DROP POLICY IF EXISTS "Workspace members can view leases" ON public."Lease";
CREATE POLICY "Workspace members can view leases" ON public."Lease"
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public."Property" p
      WHERE p.id = public."Lease"."propertyId"
        AND public.is_workspace_management(p."workspaceId")
    )
    OR public.is_tenant_record("tenantId")
  );

-- Payment Policy: Management sees workspace payments; tenants see only payments on their own leases
DROP POLICY IF EXISTS "Workspace members can view payments" ON public."Payment";
CREATE POLICY "Workspace members can view payments" ON public."Payment"
  FOR SELECT
  TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR EXISTS (
      SELECT 1 FROM public."Lease" l
      WHERE l.id = public."Payment"."leaseId"
        AND public.is_tenant_record(l."tenantId")
    )
  );

-- Maintenance Request Policy: Management sees workspace tickets; tenants see only own tickets
DROP POLICY IF EXISTS "Workspace members can view maintenance requests" ON public."MaintenanceRequest";
CREATE POLICY "Workspace members can view maintenance requests" ON public."MaintenanceRequest"
  FOR SELECT
  TO authenticated
  USING (
    public.is_workspace_management("workspaceId")
    OR public.is_tenant_record("tenantId")
  );

-- Bank Account Change Request Policy: Management only (applied if table exists)
DO $$
BEGIN
  IF to_regclass('public."BankAccountChangeRequest"') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Management can view bank account change requests" ON public."BankAccountChangeRequest";
    CREATE POLICY "Management can view bank account change requests" ON public."BankAccountChangeRequest"
      FOR SELECT
      TO authenticated
      USING (
        public.is_workspace_management("workspaceId")
        OR "landlordId" = auth.uid()::text
      );
  END IF;
END $$;

-- Notifications: Users only read their own notifications (mutations go through Fastify API)
DROP POLICY IF EXISTS "Users view own notifications" ON public."Notification";
CREATE POLICY "Users view own notifications" ON public."Notification"
  FOR SELECT
  TO authenticated
  USING ("userId" = auth.uid()::text);

-- Audit & Security Logs: Only service_role can view and insert
DROP POLICY IF EXISTS "Deny authenticated direct log writes" ON public."SecurityAuditLog";
CREATE POLICY "Deny authenticated direct log writes" ON public."SecurityAuditLog"
  FOR ALL
  TO authenticated
  USING (false);

DROP POLICY IF EXISTS "Deny authenticated direct error log writes" ON public."ErrorLog";
CREATE POLICY "Deny authenticated direct error log writes" ON public."ErrorLog"
  FOR ALL
  TO authenticated
  USING (false);
