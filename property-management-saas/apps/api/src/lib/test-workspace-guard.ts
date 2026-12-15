const DEFAULT_DESIGNATED_QA_EMAILS = ["djustusvpn@gmail.com"] as const;

const TEST_WORKSPACE_NAME_PATTERN =
  /(?:^\[(?:test|sandbox|qa)\]|(?:\b(?:test|sandbox)\b))/i;

const TEST_EMAIL_LOCAL_PATTERN =
  /(?:^e2e[-_]|^test[-_]|[-_]test$|\+test$)/i;

const TEST_EMAIL_DOMAIN_SUFFIXES = [
  ".local",
  "@test.com",
  "@example.com",
  "@limits.com",
  "@security.com",
  "@test-gatekeeper.com",
  "@audittest.com",
  "@logstest.com",
  "@legaltest.com",
  "@preparmy.com",
  "@justhob.com",
] as const;

function parseConfiguredQaEmails(rawEnv?: string): Set<string> {
  const allowed = new Set<string>(
    DEFAULT_DESIGNATED_QA_EMAILS.map((e) => e.toLowerCase()),
  );
  const source = rawEnv ?? process.env.SIMULATION_ALLOWED_EMAILS ?? "";
  for (const entry of source.split(",")) {
    const normalized = entry.trim().toLowerCase();
    if (normalized.length > 0) {
      allowed.add(normalized);
    }
  }
  return allowed;
}

export function isDesignatedTestEmail(
  email: string | null | undefined,
  configuredQaEmails?: ReadonlySet<string>,
): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;

  const allowlist = configuredQaEmails ?? parseConfiguredQaEmails();
  if (allowlist.has(normalized)) {
    return true;
  }

  for (const suffix of TEST_EMAIL_DOMAIN_SUFFIXES) {
    if (normalized.endsWith(suffix)) {
      return true;
    }
  }

  const atIndex = normalized.indexOf("@");
  const localPart = atIndex > 0 ? normalized.slice(0, atIndex) : normalized;
  return TEST_EMAIL_LOCAL_PATTERN.test(localPart);
}

/**
 * Determines whether a workspace is a designated QA / test workspace eligible
 * for synthetic lifecycle simulations (7d/1d warnings, forced expiry, custom date overrides).
 * Real customer workspaces always return `false`.
 */
export function isDesignatedTestWorkspace(params: {
  workspaceName: string | null | undefined;
  memberEmails: ReadonlyArray<string | null | undefined>;
  rawAllowedEmailsEnv?: string;
}): boolean {
  const trimmedName = params.workspaceName?.trim() ?? "";
  if (trimmedName.length > 0 && TEST_WORKSPACE_NAME_PATTERN.test(trimmedName)) {
    return true;
  }

  const allowlist = parseConfiguredQaEmails(params.rawAllowedEmailsEnv);
  return params.memberEmails.some((email) =>
    isDesignatedTestEmail(email, allowlist),
  );
}
