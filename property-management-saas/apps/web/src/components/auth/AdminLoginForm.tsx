"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, ShieldCheck, Lock, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { apiFetch, ApiError, API_BASE_URL, type ApiOptions } from "@/lib/api";

export function AdminLoginForm() {
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [securityKey, setSecurityKey] = React.useState("");
  const [mfaCode, setMfaCode] = React.useState("");
  const [factorId, setFactorId] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [showSecurityKey, setShowSecurityKey] = React.useState(false);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [loadingMessage, setLoadingMessage] = React.useState("");
  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const router = useRouter();

  // Retry wrapper for cold-start resilience
  const fetchWithRetry = async (
    url: string,
    options: ApiOptions,
    maxRetries = 2,
  ): Promise<ReturnType<typeof apiFetch>> => {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await apiFetch(url, {
          ...options,
          silent: attempt < maxRetries ? true : options.silent,
        });
      } catch (err: unknown) {
        const isNetworkError =
          (err instanceof ApiError && err.code === "NETWORK_UNREACHABLE") ||
          (err instanceof TypeError &&
            err.message.toLowerCase().includes("fetch"));
        const isLastAttempt = attempt === maxRetries;

        if (!isNetworkError || isLastAttempt) throw err;

        // Server is cold-starting — wake it up and retry
        setLoadingMessage(
          attempt === 0
            ? "Waking up server… please wait"
            : "Almost there… reconnecting",
        );

        // Ping health endpoint to trigger wake-up
        try {
          await fetch(`${API_BASE_URL}/health`, {
            signal: AbortSignal.timeout(55_000),
          });
        } catch {
          // Wait briefly before next retry when local/remote listener is restarting
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    }
    throw new Error("Failed to connect to server");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      if (step === 1) {
        setLoadingMessage("");
        // 1. Authenticate via centralized API with Super Admin attack notifications & lockout shield
        const loginRes = (await fetchWithRetry("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password, client: "web_admin" }),
        })) as {
          access_token: string;
          session?: {
            access_token: string;
            refresh_token: string;
          };
        };

        if (!loginRes?.session?.access_token || !loginRes?.session?.refresh_token) {
          throw new Error("Failed to authenticate admin session");
        }

        const { data, error: sessionError } = await supabase.auth.setSession({
          access_token: loginRes.session.access_token,
          refresh_token: loginRes.session.refresh_token,
        });

        if (sessionError || !data.user) {
          throw new Error(sessionError?.message || "Invalid login credentials");
        }

        // Check if MFA is required
        const { data: aalData, error: aalError } =
          await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (
          !aalError &&
          aalData &&
          aalData.currentLevel === "aal1" &&
          aalData.nextLevel === "aal2"
        ) {
          const factors = data.user.factors || [];
          const totp = factors.find(
            (f: { factor_type: string; status: string; id: string }) =>
              f.factor_type === "totp" && f.status === "verified",
          );
          if (totp) {
            setFactorId(totp.id);
            setStep(2); // Go to MFA step
            setLoading(false);
            return;
          }
        }

        // If no MFA required, go to Security Key step
        setStep(3);
      } else if (step === 2) {
        // 2. Verify MFA code
        if (!factorId || !mfaCode || mfaCode.length !== 6) return;

        const { error: mfaError } = await supabase.auth.mfa.challengeAndVerify({
          factorId,
          code: mfaCode,
        });

        if (mfaError) {
          throw new Error(mfaError.message || "Invalid 2FA code");
        }

        // Go to Security Key step
        setStep(3);
      } else {
        // 3. Sync and Verify with Backend using the Security Key
        const verifyResponse = await apiFetch("/api/admin/verify", {
          method: "POST",
          body: JSON.stringify({ securityKey: securityKey.trim() }),
        });

        if (!verifyResponse.success) {
          await supabase.auth.signOut();
          setStep(1);
          throw new Error("Verification failed. Invalid Security Key.");
        }

        // Final sync to ensure everything is set up
        await apiFetch("/api/auth/sync", { method: "POST" });

        router.push("/super-admin");
      }
    } catch (err: unknown) {
      const errorObj = err as Error;
      console.warn("Admin login failed:", errorObj.message);
      setError(errorObj.message || "An unexpected error occurred");

      // If verification failed in step 2 or 3, sign out and reset
      if (step === 2 || step === 3) {
        await supabase.auth.signOut();
        setStep(1);
      }
    } finally {
      setLoading(false);
      setLoadingMessage("");
    }
  };

  return (
    <div className="w-full max-w-md mx-auto">
      <div className="text-center mb-10">
        <div className="w-16 h-16 bg-rose-600 rounded-2xl mx-auto mb-6 flex items-center justify-center shadow-lg shadow-rose-600/20">
          <ShieldCheck className="w-10 h-10 text-white" />
        </div>
        <h2 className="text-3xl font-black tracking-tighter text-zinc-900 dark:text-white">
          Admin Portal
        </h2>
        <p className="text-zinc-500 dark:text-zinc-400 mt-2 text-sm font-medium">
          Authorised Access Only
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div className="p-4 text-sm text-rose-500 bg-rose-500/10 rounded-2xl border border-rose-500/20 font-bold animate-in fade-in slide-in-from-top-1 duration-200">
            {error}
          </div>
        )}

        {step === 1 && (
          <>
            <div className="space-y-2 animate-in fade-in duration-300">
              <label
                htmlFor="admin-email"
                className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-400 ml-1"
              >
                Admin Identity
              </label>
              <input
                id="admin-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="flex h-12 w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50 px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/20 transition-all"
                placeholder="admin@yourdomain.com"
                required
                disabled={loading}
              />
            </div>

            <div className="space-y-2 animate-in fade-in duration-300">
              <label
                htmlFor="admin-password"
                className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-400 ml-1"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="flex h-12 w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50 px-4 py-2 pr-12 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/20 transition-all"
                  required
                  disabled={loading}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-rose-500 transition-colors"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex items-center justify-center gap-2 rounded-2xl text-sm font-black transition-all bg-primary text-white hover:bg-primary/90 hover:scale-[1.02] h-14 w-full mt-6 shadow-lg shadow-primary/20 active:scale-[0.98] disabled:opacity-50"
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-5 w-5 animate-spin" />
                  {loadingMessage || "Authenticating…"}
                </span>
              ) : (
                <>
                  <Lock className="w-4 h-4" />
                  Authentication
                </>
              )}
            </button>
          </>
        )}

        {step === 2 && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <div className="text-center">
              <h3 className="text-lg font-bold text-zinc-950 dark:text-white">
                Two-Factor Authentication
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                Enter the 6-digit verification code from your authenticator app.
              </p>
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={mfaCode}
                onChange={(e) =>
                  setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="000000"
                className="flex h-14 w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50 px-4 py-2 text-center text-2xl font-mono font-bold tracking-[0.3em] focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                required
                disabled={loading}
                autoFocus
              />
            </div>

            <button
              type="submit"
              disabled={loading || mfaCode.length !== 6}
              className="flex items-center justify-center gap-2 rounded-2xl text-sm font-black transition-all bg-primary text-white hover:bg-primary/90 hover:scale-[1.02] h-14 w-full shadow-lg shadow-primary/20 active:scale-[0.98] disabled:opacity-50"
            >
              {loading ? (
                <div className="animate-spin h-5 w-5 border-2 border-current border-t-transparent rounded-full" />
              ) : (
                "Verify 2FA PIN"
              )}
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                await supabase.auth.signOut();
                setStep(1);
                setError("");
                setMfaCode("");
              }}
              className="text-xs text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 w-full mt-4 text-center font-semibold block"
            >
              ← Back to Sign In
            </button>
          </div>
        )}

        {step === 3 && (
          <>
            <div className="space-y-2 animate-in fade-in duration-300">
              <div className="flex items-center justify-between ml-1">
                <label className="text-[10px] font-black uppercase tracking-[0.2em] text-rose-500">
                  Admin Security Key
                </label>
                <span className="text-[10px] text-zinc-400">
                  Elevated Clearance Required
                </span>
              </div>
              <div className="relative">
                <input
                  type={showSecurityKey ? "text" : "password"}
                  value={securityKey}
                  onChange={(e) => setSecurityKey(e.target.value)}
                  className="flex h-12 w-full rounded-2xl border border-rose-200 dark:border-rose-900/30 bg-white/50 dark:bg-zinc-900/50 px-4 pr-12 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/20 transition-all font-mono"
                  required
                  disabled={loading}
                  placeholder="Enter your admin security key"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowSecurityKey(!showSecurityKey)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-rose-500 transition-colors"
                >
                  {showSecurityKey ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                Enter your configured Admin Security Key to unlock administrative controls.
              </p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex items-center justify-center gap-2 rounded-2xl text-sm font-black transition-all bg-rose-600 text-white hover:bg-rose-700 hover:scale-[1.02] h-14 w-full mt-6 shadow-lg shadow-rose-600/20 active:scale-[0.98] disabled:opacity-50"
            >
              {loading ? (
                <div className="animate-spin h-5 w-5 border-2 border-current border-t-transparent rounded-full" />
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  Unlock System
                </>
              )}
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                await supabase.auth.signOut();
                setStep(1);
                setError("");
                setSecurityKey("");
              }}
              className="text-xs text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 w-full mt-4 text-center font-semibold block"
            >
              ← Back to Sign In
            </button>
          </>
        )}
      </form>

      <div className="mt-12 text-center">
        <p className="text-[10px] text-zinc-400 uppercase font-bold tracking-[0.2em]">
          Internal Access System v1.0
        </p>
      </div>
    </div>
  );
}
