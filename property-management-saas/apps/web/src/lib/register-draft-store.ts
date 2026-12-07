/**
 * Ephemeral client-side store for preserving registration form progress
 * when a user navigates from `/register` to `/terms` or `/privacy` and returns.
 *
 * Security design:
 * - Passwords are kept strictly in JavaScript heap memory (never written to
 *   localStorage or sessionStorage) and expire automatically after 30 minutes
 *   or immediately upon successful account creation.
 * - Non-sensitive fields (`name`, `email`, `consent`, read badges) are mirrored
 *   to `sessionStorage` so accidental page reloads during legal review do not
 *   wipe the user's progress.
 */

export interface RegisterDraftState {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  consent: boolean;
  hasViewedTerms: boolean;
  hasViewedPrivacy: boolean;
  updatedAt: number;
}

interface PersistedSafeDraft {
  name: string;
  email: string;
  consent: boolean;
  hasViewedTerms: boolean;
  hasViewedPrivacy: boolean;
  updatedAt: number;
}

const SESSION_STORAGE_KEY = "propertystack_register_draft_v1";
const MOBILE_HANDOFF_KEY = "propertystack_mobile_onboarding_v1";
const DRAFT_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MOBILE_HANDOFF_TTL_MS = 60 * 60 * 1000; // 60 minutes

export function setMobileOnboardingSource(active: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (active) {
      window.sessionStorage.setItem(
        MOBILE_HANDOFF_KEY,
        JSON.stringify({ active: true, updatedAt: Date.now() }),
      );
    } else {
      window.sessionStorage.removeItem(MOBILE_HANDOFF_KEY);
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

export function isMobileOnboardingSource(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("source") === "mobile") {
      setMobileOnboardingSource(true);
      return true;
    }
    const raw = window.sessionStorage.getItem(MOBILE_HANDOFF_KEY);
    if (!raw) {
      return false;
    }
    const parsed = JSON.parse(raw) as { active?: boolean; updatedAt?: number };
    if (
      !parsed.active ||
      typeof parsed.updatedAt !== "number" ||
      Date.now() - parsed.updatedAt > MOBILE_HANDOFF_TTL_MS
    ) {
      window.sessionStorage.removeItem(MOBILE_HANDOFF_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function buildMobileAppReturnUrl(options?: {
  email?: string;
  onboarded?: boolean;
}): string {
  const query = new URLSearchParams();
  query.set("action", "login");
  if (options?.email?.trim()) {
    query.set("email", options.email.trim());
  }
  if (options?.onboarded) {
    query.set("onboarded", "1");
  }
  return `propertystack://link/link?${query.toString()}`;
}

let memoryDraft: RegisterDraftState | null = null;

function createEmptyDraft(): RegisterDraftState {
  return {
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    consent: false,
    hasViewedTerms: false,
    hasViewedPrivacy: false,
    updatedAt: Date.now(),
  };
}

function readSessionSafeDraft(): PersistedSafeDraft | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedSafeDraft>;
    if (
      typeof parsed.updatedAt !== "number" ||
      Date.now() - parsed.updatedAt > DRAFT_TTL_MS
    ) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return {
      name: typeof parsed.name === "string" ? parsed.name : "",
      email: typeof parsed.email === "string" ? parsed.email : "",
      consent: Boolean(parsed.consent),
      hasViewedTerms: Boolean(parsed.hasViewedTerms),
      hasViewedPrivacy: Boolean(parsed.hasViewedPrivacy),
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

function writeSessionSafeDraft(draft: RegisterDraftState): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const safePayload: PersistedSafeDraft = {
      name: draft.name,
      email: draft.email,
      consent: draft.consent,
      hasViewedTerms: draft.hasViewedTerms,
      hasViewedPrivacy: draft.hasViewedPrivacy,
      updatedAt: draft.updatedAt,
    };
    window.sessionStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify(safePayload),
    );
  } catch {
    // Ignore storage quota / privacy-mode errors
  }
}

export function getRegisterDraft(): RegisterDraftState {
  const now = Date.now();
  if (memoryDraft && now - memoryDraft.updatedAt <= DRAFT_TTL_MS) {
    return { ...memoryDraft };
  }

  memoryDraft = null;
  const sessionSafe = readSessionSafeDraft();
  if (sessionSafe) {
    const restored: RegisterDraftState = {
      ...createEmptyDraft(),
      ...sessionSafe,
    };
    memoryDraft = restored;
    return { ...restored };
  }

  return createEmptyDraft();
}

export function updateRegisterDraft(
  patch: Partial<Omit<RegisterDraftState, "updatedAt">>,
): RegisterDraftState {
  const current = getRegisterDraft();
  const next: RegisterDraftState = {
    ...current,
    ...patch,
    updatedAt: Date.now(),
  };
  memoryDraft = next;
  writeSessionSafeDraft(next);
  return { ...next };
}

export function markLegalDocumentViewed(doc: "terms" | "privacy"): void {
  if (doc === "terms") {
    updateRegisterDraft({ hasViewedTerms: true });
  } else {
    updateRegisterDraft({ hasViewedPrivacy: true });
  }
}

export function clearRegisterDraft(): void {
  memoryDraft = null;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage removal errors
    }
  }
}
