# PropertyStack Manager Access & Onboarding Lifecycle Guide

This document defines the complete end-to-end security, authentication, and onboarding lifecycle for **Property Managers** on the PropertyStack platform (Web, API, and Mobile).

---

## 🏗️ Architecture & Access Flowchart

```
┌─────────────────────────────────────────────────────────────┐
│  Step 1: Account Registration                               │
│  • Full Name, Company Email, Password                       │
│  • Accepts Terms of Service & Privacy Policy                │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Step 2: Email / OTP Verification (Security Gatekeeper 1)   │
│  • 6-digit verification code delivered to inbox             │
│  • 🔒 API blocks unconfirmed users (AUTH_EMAIL_NOT_CONFIRMED)│
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Step 3: Initial Login & Backend Profile Sync               │
│  • JWT session issued via Supabase Auth                     │
│  • /api/auth/sync provisions Prisma User with role          │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Step 4: Unified Workspace & Legal Profile Setup            │
│  • Workspace / Company Name, House Address & Occupation     │
│  • Optional Phone & Settlement Bank Details                 │
│  • 🔒 Web & Mobile gate access until POST /onboard-manager  │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  🎉 Step 5: Full Application Access Granted                 │
│  • Web: /dashboard                                          │
│  • Mobile: /landlord                                        │
│  • Ready to Add Properties, Landlords, Tenants & Leases     │
└─────────────────────────────────────────────────────────────┘
```

---

## 📋 Detailed Step-by-Step Breakdown

### Step 1: Account Registration (Single Web Platform)
- **Locations**:
  - Web: `apps/web/src/app/(auth)/register/page.tsx` (`RegisterForm.tsx`)
  - Mobile Entry Point: Tapping **Create Account** on `LoginScreen` (`propertystack_mobile/lib/features/auth/presentation/login_screen.dart`) opens `https://propertystack.vercel.app/register?source=mobile` in an in-app browser tab (`LaunchMode.inAppBrowserView`) and returns the user automatically via `propertystack://link/link?action=login&email=...&onboarded=1` once portfolio setup finishes.
- **Required Fields**:
  - Full Name (checked for duplicate/similarity protection)
  - Company Email
  - Password (min 8 characters: 1 uppercase, 1 lowercase, 1 number, 1 special character)
  - Mandatory consent checkbox for Terms of Service and Privacy Policy
- **System Action**: Creates a Supabase Auth user record with metadata `{ role: "PROPERTY_MANAGER" }`.

---

### Step 2: Email / OTP Verification (Gatekeeper 1)
- **Mechanism**: A 6-digit OTP code is dispatched via email from `PropertyStack <propertystackapp@gmail.com>`.
- **Verification**:
  - The manager enters the code on the verification screen or uses the smart email link:
    ```
    https://propertystack.vercel.app/link?action=register&step=otp&email=user@example.com
    ```
- **Security Enforcement**:
  - Unverified accounts cannot make operational API calls.
  - The Fastify backend (`apps/api/src/routes/auth.ts`) returns `AUTH_EMAIL_NOT_CONFIRMED` (HTTP 401) until `email_confirmed_at` is set.
- **Automated Follow-ups**:
  - If unverified after 24 hours: **Stage 1 Reminder Email** is dispatched automatically.
  - If unverified after 72 hours: **Stage 2 (Final) Reminder Email** is dispatched.

---

### Step 3: Initial Sign-In & Profile Sync
- **Locations**:
  - Web: `/login` (`apps/web/src/app/(auth)/login/page.tsx`)
  - Mobile: `/login` (`propertystack_mobile/lib/features/auth/presentation/login_screen.dart`)
- **System Action**:
  - Authenticates against Supabase Auth to retrieve a secure JWT session.
  - Automatically calls `POST /api/auth/sync` to create or update the manager's profile in the PostgreSQL/Prisma database.

---

### Step 4: Unified Workspace, Legal Identity & Banking Onboarding (Gatekeeper 2)
- **Locations**:
  - Web: `/dashboard` (`apps/web/src/components/onboarding/ManagerOnboardingWizard.tsx`)
  - Mobile: `/onboarding` (`propertystack_mobile/lib/features/auth/presentation/manager_onboarding_screen.dart`)
  - Backend Endpoint: `POST /api/auth/onboard-manager` (accepts Bearer token or HttpOnly web session cookie)
- **Required Fields**:
  - **Workspace Name**: The portfolio, company, or brand name (min 2 characters).
  - **Current House Address**: Residential address used to auto-populate tenancy and management lease execution blocks (min 3 characters).
  - **Occupation**: Manager's occupation for legal lease execution blocks (min 2 characters).
- **Optional Fields (Editable Later in Settings)**:
  - **Contact Phone Number**: Stored in user metadata when provided.
  - **Bank Code, 10-Digit NUBAN Account Number & Account Name**: Nigerian settlement account for automated rent collection and payouts.
- **Cross-Platform Parity & Landlord Fallback**:
  - Completing onboarding on either Web or Mobile sets `isOnboarded: true` and provisions the `Workspace` + `WorkspaceMember` (`PROPERTY_MANAGER`), unlocking immediate dashboard access on both platforms without duplicate prompts.
  - Invited `LANDLORD` users who already belong to a workspace bypass workspace creation and only see the lightweight `/api/auth/complete-profile` prompt if their `address` or `occupation` is still blank.
- **Enforcement Rules**:
  - In `app_router.dart` (Mobile) and Next.js middleware (Web):
    ```dart
    final isManager = authStateValue.role == 'PROPERTY_MANAGER';
    final isOnboarded = authStateValue.isOnboarded && authStateValue.workspaces.isNotEmpty;

    if (isManager && !isOnboarded) {
      return '/onboarding'; // Forces onboarding
    }
    ```
- **Automated Follow-ups**:
  - Verified managers who have 0 properties in their workspace receive the **Onboarding Setup Guide** email prompting them to add their first building.

---

### Step 5: Full Application Access
Once the manager completes Onboarding:
- **Web App**: Unlocks the full navigation menu (`/dashboard`, `/properties`, `/tenants`, `/payments`, `/maintenance`, `/owners`, `/reports`).
- **Mobile App**: Unlocks the Landlord/Manager screen (`/landlord`) with full property and tenant administration capabilities.

---

## 🛠️ Automated Reminder & Follow-Up System

PropertyStack includes an automated cron pipeline for onboarding recovery:

| Trigger Condition | Notification Sent | Smart Deep Link Destination |
| :--- | :--- | :--- |
| **Unconfirmed Email ($\ge$ 24h)** | Stage 1: Complete Registration | `/link?action=register&step=otp` (Resumes at OTP input) |
| **Unconfirmed Email ($\ge$ 72h)** | Stage 2: Final Reminder | `/link?action=register&step=otp` (Resumes at OTP input) |
| **0 Properties in Workspace** | Onboarding Setup Guide | `/link?action=dashboard` (Opens Add Property wizard) |

---

## 🔍 Verification & Audit Commands

To inspect the status of any manager or check incomplete onboarding accounts:

```bash
# Full audit of unconfirmed users and empty workspaces
cd property-management-saas/apps/api
npx tsx src/scripts/audit-incomplete-users.ts

# Inspect a specific user account by email
npx tsx src/scripts/inspect-user.ts

# Dispatch onboarding reminders to pending managers
npx tsx src/scripts/dispatch-onboarding-reminders.ts
```
