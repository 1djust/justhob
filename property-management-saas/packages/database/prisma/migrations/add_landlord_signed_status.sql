-- Additive migration: Landlord signs -> returns to Manager (LANDLORD_SIGNED) -> Manager sends to Tenant
ALTER TYPE "LeaseStatus" ADD VALUE IF NOT EXISTS 'LANDLORD_SIGNED';
