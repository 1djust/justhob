"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogIn, UserPlus, ArrowLeft, Mail } from "lucide-react";

export function GetStartedGateway() {
  const [email, setEmail] = React.useState("");
  const router = useRouter();

  // Read email passed from the landing page hero form
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlEmail = params.get("email");
    if (urlEmail) setEmail(urlEmail);
  }, []);

  const signInHref = email
    ? `/login?email=${encodeURIComponent(email)}`
    : "/login";

  const signUpHref = email
    ? `/register?email=${encodeURIComponent(email)}`
    : "/register";

  return (
    <div className="w-full space-y-6">
      {/* Detected email pill */}
      {email && (
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
          <Mail className="h-4 w-4 text-slate-400 shrink-0" />
          <span className="text-sm font-medium text-slate-700 dark:text-slate-200 truncate">
            {email}
          </span>
          <button
            type="button"
            onClick={() => {
              setEmail("");
              router.replace("/get-started");
            }}
            className="ml-auto text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors shrink-0"
          >
            Change
          </button>
        </div>
      )}

      {/* Two clear action cards */}
      <div className="space-y-3">
        {/* Sign In card */}
        <Link
          href={signInHref}
          className="group flex items-center gap-4 w-full p-5 rounded-2xl border-2 border-slate-200 dark:border-slate-700 hover:border-primary dark:hover:border-primary bg-white dark:bg-slate-900/50 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-all shadow-sm hover:shadow-md"
        >
          <div className="h-11 w-11 rounded-xl bg-primary/10 dark:bg-primary/20 flex items-center justify-center shrink-0 group-hover:bg-primary/20 dark:group-hover:bg-primary/30 transition-colors">
            <LogIn className="h-5 w-5 text-primary" />
          </div>
          <div className="flex-1 text-left">
            <p className="font-bold text-slate-900 dark:text-white text-base leading-tight">
              Sign in
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              I already have an account
            </p>
          </div>
          <span className="text-slate-300 dark:text-slate-600 group-hover:text-primary transition-colors font-bold text-lg">
            →
          </span>
        </Link>

        {/* Create account card */}
        <Link
          href={signUpHref}
          className="group flex items-center gap-4 w-full p-5 rounded-2xl border-2 border-slate-200 dark:border-slate-700 hover:border-primary dark:hover:border-primary bg-white dark:bg-slate-900/50 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-all shadow-sm hover:shadow-md"
        >
          <div className="h-11 w-11 rounded-xl bg-primary/10 dark:bg-primary/20 flex items-center justify-center shrink-0 group-hover:bg-primary/20 dark:group-hover:bg-primary/30 transition-colors">
            <UserPlus className="h-5 w-5 text-primary" />
          </div>
          <div className="flex-1 text-left">
            <p className="font-bold text-slate-900 dark:text-white text-base leading-tight">
              Create account
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              I&apos;m new to PropertyStack
            </p>
          </div>
          <span className="text-slate-300 dark:text-slate-600 group-hover:text-primary transition-colors font-bold text-lg">
            →
          </span>
        </Link>
      </div>

      {/* Divider */}
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-slate-200 dark:border-slate-700" />
        </div>
        <div className="relative flex justify-center">
          <span className="px-3 bg-background text-xs text-slate-400 font-medium">
            Not sure? Choose Sign in — we&apos;ll guide you from there.
          </span>
        </div>
      </div>

      {/* Back link */}
      <Link
        href="/"
        className="flex items-center justify-center gap-1.5 text-sm text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to home
      </Link>
    </div>
  );
}

