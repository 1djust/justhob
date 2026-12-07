"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  ShieldCheck,
  Scale,
  AlertTriangle,
  Info,
  Mail,
  MapPin,
  ArrowUpRight,
} from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  LEGAL_ENTITY_INFO,
  type LegalDocumentData,
} from "@/lib/legal-content";
import { markLegalDocumentViewed } from "@/lib/register-draft-store";

interface LegalDocumentLayoutProps {
  document: LegalDocumentData;
  fromRegister: boolean;
}

export function LegalDocumentLayout({
  document,
  fromRegister,
}: LegalDocumentLayoutProps): React.JSX.Element {
  const [activeSectionId, setActiveSectionId] = React.useState<string>(
    document.sections[0]?.id ?? "",
  );

  React.useEffect(() => {
    if (fromRegister) {
      markLegalDocumentViewed(document.slug);
    }
  }, [fromRegister, document.slug]);

  React.useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveSectionId(visible[0].target.id);
        }
      },
      { rootMargin: "-18% 0px -68% 0px", threshold: 0 },
    );

    document.sections.forEach((section) => {
      const el = window.document.getElementById(section.id);
      if (el) {
        observer.observe(el);
      }
    });

    return () => observer.disconnect();
  }, [document.sections]);

  const companionHref =
    document.slug === "terms"
      ? fromRegister
        ? "/privacy?from=register"
        : "/privacy"
      : fromRegister
        ? "/terms?from=register"
        : "/terms";

  const companionLabel =
    document.slug === "terms" ? "Privacy Policy" : "Terms & Conditions";

  return (
    <div className="min-h-screen bg-background text-foreground selection:bg-ring/20">
      {/* Sticky Top Command Bar */}
      <header className="sticky top-0 z-40 border-b-2 border-border bg-background/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              href={fromRegister ? "/register" : "/"}
              className="inline-flex items-center gap-2.5 group shrink-0"
            >
              <Image
                src="/images/assets/logo.png"
                alt="PropertyStack Logo"
                width={32}
                height={32}
                className="h-8 w-8 object-contain"
              />
              <span className="font-bold tracking-tight text-base sm:text-lg hidden sm:inline">
                PropertyStack
              </span>
            </Link>
            <span className="hidden md:inline-block h-5 w-px bg-border" />
            <span className="text-xs font-mono uppercase tracking-widest text-muted-foreground truncate hidden md:inline">
              Legal Ledger / v{document.version}
            </span>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <Link
              href={companionHref}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-semibold border border-border bg-card hover:bg-secondary rounded-sm transition-colors"
            >
              {document.slug === "terms" ? (
                <ShieldCheck className="w-4 h-4 text-[#0066FF]" />
              ) : (
                <FileText className="w-4 h-4 text-[#0066FF]" />
              )}
              <span>{companionLabel}</span>
            </Link>

            {fromRegister ? (
              <Link
                href="/register"
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-bold bg-[#0066FF] hover:bg-[#0052CC] text-white rounded-sm shadow-sm active:translate-y-px"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Return to Sign Up</span>
              </Link>
            ) : (
              <Link
                href="/register"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-bold bg-primary text-primary-foreground hover:opacity-90 rounded-sm"
              >
                <span>Get Started</span>
                <ArrowUpRight className="w-4 h-4" />
              </Link>
            )}

            <ThemeToggle />
          </div>
        </div>

        {/* Sign-Up Progress Preservation Strip */}
        {fromRegister && (
          <div className="bg-[#0A192F] text-white border-t border-[#1E293B]">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  Your sign-up progress is saved. Review this document and click{" "}
                  <strong className="text-white">Return to Sign Up</strong> to
                  continue right where you stopped.
                </span>
              </div>
              <Link
                href="/register"
                className="text-[#60A5FA] hover:text-white font-bold underline underline-offset-4 shrink-0"
              >
                Continue Registration &rarr;
              </Link>
            </div>
          </div>
        )}
      </header>

      {/* Architectural Monumental Header Banner */}
      <section className="relative overflow-hidden bg-[#0A192F] text-white border-b-2 border-[#1E293B]">
        <div
          className="absolute inset-0 opacity-10 pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(to right, #0066FF 1px, transparent 1px), linear-gradient(to bottom, #0066FF 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 lg:py-20">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#0066FF]/20 border border-[#0066FF]/50 text-[#93C5FD] text-xs font-mono font-bold tracking-widest uppercase mb-6">
            <Scale className="w-3.5 h-3.5" />
            <span>{document.badge}</span>
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-[1.08] max-w-4xl mb-5">
            {document.title}
          </h1>

          <p className="text-slate-300 text-base sm:text-lg max-w-3xl leading-relaxed mb-8">
            {document.subtitle}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-6 border-t border-white/15 max-w-4xl text-xs sm:text-sm">
            <div>
              <div className="font-mono uppercase tracking-wider text-slate-400 text-[11px] mb-1">
                Contracting Operator
              </div>
              <div className="font-bold text-white">
                {LEGAL_ENTITY_INFO.companyName}
              </div>
            </div>
            <div>
              <div className="font-mono uppercase tracking-wider text-slate-400 text-[11px] mb-1">
                Effective / Last Updated
              </div>
              <div className="font-bold text-white">
                {document.lastUpdated} (v{document.version})
              </div>
            </div>
            <div>
              <div className="font-mono uppercase tracking-wider text-slate-400 text-[11px] mb-1">
                Governing Law & Venue
              </div>
              <div className="font-bold text-white">
                Nigeria &bull; Lagos Arbitration
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Ledger Body: Asymmetric Sticky Index Rail + Optimal-Measure Legal Clauses */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
        <div className="flex flex-col lg:flex-row gap-10 lg:gap-14 items-start">
          {/* Sticky Section Jump Rail */}
          <aside
            aria-label="Document sections"
            className="w-full lg:w-72 shrink-0 lg:sticky lg:top-28 border-2 border-border bg-card p-5 rounded-sm"
          >
            <div className="text-[11px] font-mono font-bold uppercase tracking-widest text-muted-foreground pb-3 mb-3 border-b border-border flex items-center justify-between">
              <span>Clause Index</span>
              <span>{document.sections.length} Sections</span>
            </div>
            <nav className="max-h-[48vh] lg:max-h-[62vh] overflow-y-auto pr-1 space-y-1">
              {document.sections.map((section) => {
                const isActive = activeSectionId === section.id;
                return (
                  <a
                    key={section.id}
                    href={`#${section.id}`}
                    onClick={() => setActiveSectionId(section.id)}
                    className={`flex items-start gap-2.5 px-2.5 py-2 text-xs leading-snug rounded-sm border-l-2 transition-colors ${
                      isActive
                        ? "border-[#0066FF] bg-[#0066FF]/10 text-foreground font-bold"
                        : "border-transparent text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                    }`}
                  >
                    <span className="font-mono text-[11px] opacity-75 shrink-0 mt-0.5">
                      {section.number}
                    </span>
                    <span>{section.title}</span>
                  </a>
                );
              })}
            </nav>
          </aside>

          {/* Primary Clause Stream */}
          <div className="flex-1 min-w-0 max-w-3xl space-y-10">
            {/* Executive Summary Box */}
            <div className="border-2 border-border bg-card p-6 sm:p-8 rounded-sm shadow-xs">
              <div className="text-xs font-mono font-bold uppercase tracking-widest text-[#0066FF] mb-2">
                Key Highlights at a Glance
              </div>
              <p className="text-xs text-muted-foreground mb-4">
                This summary aids readability and does not replace the full
                binding clauses below.
              </p>
              <ul className="space-y-3">
                {document.summaryPoints.map((point, index) => (
                  <li
                    key={index}
                    className="flex items-start gap-3 text-sm leading-relaxed text-foreground"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-1" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Numbered Legal Clauses */}
            <div className="space-y-12">
              {document.sections.map((section) => (
                <article
                  key={section.id}
                  id={section.id}
                  className="scroll-mt-32 pb-10 border-b border-border last:border-b-0"
                >
                  <div className="flex items-baseline gap-3 mb-4">
                    <span className="font-mono text-sm font-black px-2 py-0.5 bg-[#0A192F] text-white dark:bg-[#0066FF] rounded-sm">
                      {section.number}
                    </span>
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                      {section.title}
                    </h2>
                  </div>

                  {section.highlight && (
                    <div
                      className={`my-5 p-4 sm:p-5 border-l-4 rounded-sm ${
                        section.highlight.tone === "warning"
                          ? "border-amber-500 bg-amber-500/10"
                          : "border-[#0066FF] bg-[#0066FF]/10"
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider mb-1.5 text-foreground">
                        {section.highlight.tone === "warning" ? (
                          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : (
                          <Info className="w-4 h-4 text-[#0066FF] shrink-0" />
                        )}
                        <span>{section.highlight.label}</span>
                      </div>
                      <p className="text-sm leading-relaxed text-foreground/90">
                        {section.highlight.text}
                      </p>
                    </div>
                  )}

                  <div className="space-y-4">
                    {section.paragraphs.map((paragraph, pIdx) => (
                      <p
                        key={pIdx}
                        className="text-[15px] sm:text-base leading-[1.7] text-foreground/90"
                      >
                        {paragraph}
                      </p>
                    ))}
                  </div>

                  {section.bullets && section.bullets.length > 0 && (
                    <ul className="mt-4 space-y-2.5 pl-1">
                      {section.bullets.map((bullet, bIdx) => (
                        <li
                          key={bIdx}
                          className="flex items-start gap-3 text-sm sm:text-[15px] leading-relaxed text-foreground/85"
                        >
                          <span className="mt-2 h-1.5 w-1.5 bg-[#0066FF] shrink-0" />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>

            {/* Official Registered Entity & Contact Card */}
            <div className="border-2 border-border bg-secondary/40 p-6 sm:p-8 rounded-sm space-y-4">
              <div className="text-xs font-mono font-bold uppercase tracking-widest text-muted-foreground">
                Official Corporate & Legal Notice Address
              </div>
              <div className="text-lg font-bold text-foreground">
                {LEGAL_ENTITY_INFO.companyName} (operating{" "}
                {LEGAL_ENTITY_INFO.brandName})
              </div>
              <div className="space-y-2 text-sm text-muted-foreground">
                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-[#0066FF] shrink-0 mt-0.5" />
                  <span>{LEGAL_ENTITY_INFO.registeredAddress}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Mail className="w-4 h-4 text-[#0066FF] shrink-0" />
                  <a
                    href={`mailto:${LEGAL_ENTITY_INFO.supportEmail}`}
                    className="text-[#0066FF] hover:underline font-medium"
                  >
                    {LEGAL_ENTITY_INFO.supportEmail}
                  </a>
                </div>
              </div>
            </div>

            {/* Bottom Action Bar */}
            <div className="pt-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
              <Link
                href={companionHref}
                className="inline-flex items-center justify-center gap-2 px-5 py-3.5 text-sm font-semibold border-2 border-border bg-card hover:bg-secondary rounded-sm"
              >
                <span>Read {companionLabel}</span>
                <ArrowUpRight className="w-4 h-4" />
              </Link>

              {fromRegister ? (
                <Link
                  href="/register"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-bold bg-[#0066FF] hover:bg-[#0052CC] text-white rounded-sm shadow-md"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Done Reading &mdash; Return to Sign Up</span>
                </Link>
              ) : (
                <Link
                  href="/"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-bold bg-primary text-primary-foreground hover:opacity-90 rounded-sm"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to PropertyStack Home</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
