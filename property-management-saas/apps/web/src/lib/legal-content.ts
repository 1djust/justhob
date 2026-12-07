export interface LegalSection {
  id: string;
  number: string;
  title: string;
  highlight?: {
    tone: "warning" | "info";
    label: string;
    text: string;
  };
  paragraphs: string[];
  bullets?: string[];
}

export interface LegalDocumentData {
  slug: "terms" | "privacy";
  badge: string;
  title: string;
  subtitle: string;
  effectiveDate: string;
  lastUpdated: string;
  version: string;
  summaryPoints: string[];
  sections: LegalSection[];
}

export const LEGAL_ENTITY_INFO = {
  companyName: "Djust Technologies Ltd",
  brandName: "PropertyStack",
  registeredAddress:
    "15, Road C Close, Panvilla Estate, Abijo, Lekki-Epe Expressway, Lagos, Nigeria",
  supportEmail: "propertystackapp@gmail.com",
  websiteUrl: "https://propertystack.vercel.app/",
  jurisdiction: "Federal Republic of Nigeria (Arbitration in Lagos State)",
} as const;

export const TERMS_DOCUMENT: LegalDocumentData = {
  slug: "terms",
  badge: "TERMS & CONDITIONS",
  title: "Terms and Conditions of Service",
  subtitle:
    "Binding legal terms governing access to and use of the PropertyStack web platform, mobile applications, and related digital services operated by Djust Technologies Ltd.",
  effectiveDate: "December 4, 2026",
  lastUpdated: "December 5, 2026",
  version: "1.0",
  summaryPoints: [
    "Operated by Djust Technologies Ltd (Lagos, Nigeria); PropertyStack is a property operations software platform, not a real estate agency, bank, or law firm.",
    "Pro (₦5,000/mo or ₦54,000/yr) and Enterprise (₦10,000/mo or ₦108,000/yr) plans include a 3-day statutory refund window solely for billing errors or core service failure; expired workspaces shift managers to read-only + 30-day export while suspending landlord and tenant access.",
    "Optional paid legal lease drafting (10% of annual rent) is fulfilled by independent licensed Nigerian legal practitioners; refundable within 24 hours post-verification only before drafting begins.",
    "Overdue alerts and portal access restrictions are digital software notifications—never statutory Quit/Eviction Notices or authorization for physical self-help.",
  ],
  sections: [
    {
      id: "definitions",
      number: "01",
      title: "Definitions and Platform Roles",
      paragraphs: [
        "These Terms and Conditions (\"Terms\") form a legally binding contract between you (\"User\", \"you\", or \"your\") and Djust Technologies Ltd, incorporated under the laws of the Federal Republic of Nigeria with its registered office at 15, Road C Close, Panvilla Estate, Abijo, Lekki-Epe Expressway, Lagos, Nigeria (\"Djust Technologies\", \"PropertyStack\", \"we\", \"us\", or \"our\").",
        "By ticking the mandatory consent checkbox during registration, clicking \"Create Account\", signing in, or using the PropertyStack web platform, mobile applications, or related services (collectively, the \"Platform\" or \"Services\"), you confirm that you have read, understood, and agreed to these Terms and our Privacy Policy.",
      ],
      bullets: [
        "Workspace: A dedicated management environment created by a Property Manager to administer properties, units, landlords, tenants, leases, invoices, payments, and maintenance workflows.",
        "Property Manager: A registered individual or corporate entity creating or administering a Workspace on its own behalf or as an authorized agent of one or more Landlords.",
        "Landlord (Property Owner): The legal or beneficial owner of a property invited to monitor portfolio activity, execute leases, or approve rent payout bank details.",
        "Tenant: An occupant invited to a Workspace to review and sign leases, view invoices, submit payment records or partial payment proposals, download digital receipts, and log maintenance requests.",
      ],
    },
    {
      id: "eligibility",
      number: "02",
      title: "Eligibility and Authority",
      paragraphs: [
        "You must be at least eighteen (18) years of age and possess full legal capacity under Nigerian law to enter into binding contracts. If you register on behalf of a company, estate firm, or property owner, you warrant that you hold full authority to bind that entity or principal to these Terms.",
        "Landlords and Tenants may access a Workspace only after being duly added or invited by an authorized Property Manager. Workspace creation is subject to fair-use account limits established by Djust Technologies.",
      ],
    },
    {
      id: "platform-nature",
      number: "03",
      title: "Nature of the Platform (No Real Estate, Financial, or Legal Agency)",
      paragraphs: [
        "Djust Technologies provides property operations software only. We are NOT a real estate broker, property manager, estate surveyor, landlord, commercial bank, payment service bank, licensed escrow agent, or law firm.",
        "Djust Technologies is not a party to—and bears no liability under—any tenancy agreement, lease renewal offer, rent collection mandate, or property management contract between Property Managers, Landlords, and Tenants. Disputes over rent, repairs, deposits, or possession rest solely between those contracting parties.",
      ],
    },
    {
      id: "accounts-security",
      number: "04",
      title: "Account Registration, Verification, and Security",
      paragraphs: [
        "You must provide accurate, complete registration and profile information and keep such details current. You may not impersonate any person or entity or misrepresent your affiliation with any party.",
        "Newly created accounts remain restricted until you complete email verification through your registered email address. Unverified or incomplete accounts may receive transactional setup reminders.",
        "You are responsible for safeguarding your login credentials and any enabled multi-factor authentication methods. Where you enable Biometric Sign-In (such as Fingerprint or FaceID) on your mobile device, biometric verification is handled locally by your mobile operating system; PropertyStack never collects or stores your biometric data. Report suspected unauthorized access immediately to propertystackapp@gmail.com.",
      ],
    },
    {
      id: "subscriptions-billing",
      number: "05",
      title: "Subscription Plans, Billing, Refunds, and Workspace Expiry",
      highlight: {
        tone: "info",
        label: "FCCPA 2018 Billing & Expiry Rules",
        text: "Paid plans are non-refundable once activated except within 3 calendar days for verified billing errors or core service failure. Upon subscription expiry, historical data is preserved: Property Managers receive read-only access + a 30-day export window, while Landlord and Tenant access is suspended until renewal.",
      },
      paragraphs: [
        "Workspace subscriptions are offered in Nigerian Naira (₦): Free Plan (₦0: 1 Property, up to 3 Units, 3 Tenants, 1 Owner, 3 active Maintenance Tickets, 5 Invoices/month); Pro Plan (₦5,000/month or ₦54,000/year: up to 10 Properties, 50 Units, 50 Tenants, 3 Owners, unlimited Maintenance & Invoices, Email Notifications, Revenue Analytics); and Enterprise Plan (₦10,000/month or ₦108,000/year: unlimited Properties, Units, Tenants, and Owners, Portfolio Data Exports, Priority Support).",
        "Paid subscriptions are settled via payment to Djust Technologies' designated corporate account displayed on the Platform and take effect upon confirmation of cleared funds. Submitting altered, duplicate, or fraudulent payment documentation is grounds for immediate account termination.",
      ],
      bullets: [
        "Refund Policy: Once activated, Pro and Enterprise subscriptions are non-refundable with no prorated credits for partial periods, except within three (3) calendar days of activation strictly for (a) verified duplicate charges/billing errors attributable to PropertyStack, or (b) total unrectified failure of core Platform availability in accordance with the Federal Competition and Consumer Protection Act (FCCPA) 2018.",
        "No Deletion on Expiry: Subscriptions do not auto-debit. If a paid plan expires without renewal, PropertyStack does NOT delete your tenant, lease, or payment history.",
        "Manager Read-Only + 30-Day Export Window: Upon expiry, the Property Manager retains read-only access to existing Workspace records and a thirty (30) calendar day window to export eligible records or renew.",
        "Landlord & Tenant Access Denied During Expiry: While a Workspace subscription remains expired (or exceeds active Free-tier limits), access to that Workspace for associated Landlords and Tenants is suspended (denied) until the Property Manager renews.",
        "Price Changes: Any material change to subscription pricing requires at least thirty (30) days' prior notice and applies only from your next renewal cycle.",
      ],
    },
    {
      id: "rent-payments",
      number: "06",
      title: "Rent Collection, Payout Accounts, and Payment Disclaimers",
      paragraphs: [
        "Rent payments tracked on PropertyStack are transferred by Tenants directly to the bank account designated by the relevant Landlord or Property Manager, or settled through licensed payment processors where enabled. Digital receipts generated through the Platform reflect payment confirmation recorded for the Workspace and do not constitute an independent guarantee by Djust Technologies that funds have cleared in any bank account.",
        "Property Managers and Landlords are solely responsible for ensuring the accuracy and authorization of all payout bank account details displayed to Tenants. Where Landlord confirmation is required for a proposed payout account update, the previously approved account remains active until confirmed by the assigned Landlord.",
        "Non-Custodial Disclaimer: Djust Technologies does not hold, pool, or custody Tenant rent funds in its own accounts and is not liable for misdirected transfers due to inaccurate bank details supplied by Users, interbank or payment processor delays, disputes over payment confirmation, or Tenant rent arrears.",
      ],
    },
    {
      id: "legal-lease-drafting",
      number: "07",
      title: "Paid Legal Lease Drafting Service (10% Fee)",
      highlight: {
        tone: "warning",
        label: "Independent Legal Counsel & 24-Hour Cancellation Rule",
        text: "Djust Technologies Ltd is NOT a law firm. Paid lease drafting (10% of annual rent) is fulfilled exclusively by independent licensed Nigerian legal practitioners. Fees are refundable only if cancelled within 24 hours after payment verification before drafting commences, and strictly non-refundable once drafting begins or the draft is delivered.",
      },
      paragraphs: [
        "Property Managers may request custom-drafted tenancy agreements through the Platform for a service fee of ten percent (10%) of the stated annual rent, payable according to the fee instructions displayed in-app.",
        "In strict compliance with Section 2(1) of the Legal Practitioners Act (Cap L11, LFN 2004), all paid lease drafting is performed by independent legal practitioners or partner law firms licensed to practice law in Nigeria. Djust Technologies acts solely as a technology facilitator; using the Platform does not establish a solicitor-client relationship with Djust Technologies Ltd.",
        "Partner legal counsel targets delivering the drafted lease agreement within forty-eight (48) business hours of payment confirmation (an estimate subject to party responsiveness and custom clauses).",
      ],
      bullets: [
        "Pre-Verification Cancellation: An unconfirmed request may be cancelled in-app prior to payment verification.",
        "24-Hour Post-Verification Refund Window: A verified legal drafting payment is refundable only if cancelled in writing within twenty-four (24) hours after payment verification, strictly provided drafting has not yet started.",
        "Non-Refundable After Commencement/Delivery: Once legal drafting begins or the drafted agreement is delivered on the Platform, the 10% fee is fully earned and non-refundable regardless of whether any party later declines to sign.",
      ],
    },
    {
      id: "electronic-signatures",
      number: "08",
      title: "Electronic Signatures, Lease Execution, and Statutory Formalities",
      paragraphs: [
        "Landlords, Property Managers (as witnesses or authorized agents), and Tenants expressly consent to review, approve, and execute tenancy agreements and lease renewal offers electronically on PropertyStack.",
        "Pursuant to Section 93 of the Evidence Act 2011 (as amended by the Evidence (Amendment) Act 2023) and Section 17 of the Cybercrimes (Prohibition, Prevention, etc.) Act 2015, parties agree that electronic signatures executed on PropertyStack carry full legal validity and evidentiary admissibility. Forging another person's signature is a criminal offense.",
        "Stamp Duty & Land Registry: Electronic execution on PropertyStack does NOT assess or remit Stamp Duty (FIRS/SIRS) or register long-term leases at State Lands Registries. Contracting parties remain solely responsible for stamping and statutory registration.",
      ],
    },
    {
      id: "overdue-eviction-disclaimer",
      number: "09",
      title: "Overdue Alerts, Portal Restrictions, and Tenancy Law Disclaimer",
      highlight: {
        tone: "warning",
        label: "Statutory Notice to Quit & Self-Help Disclaimer",
        text: "Overdue reminders and portal access restrictions on PropertyStack are digital software notifications ONLY—they are NOT valid statutory Quit Notices, 7-Day Owner's Intention Notices, or court eviction orders, and NEVER authorize physical lockouts or utility disconnections.",
      },
      paragraphs: [
        "PropertyStack dispatches rent reminders and may progressively restrict non-essential Tenant app features when recorded rent obligations remain overdue without an approved payment arrangement.",
        "Under the Tenancy Law of Lagos State 2011, the Recovery of Premises Act/Laws, and equivalent Nigerian state laws, recovering possession of premises requires serving valid statutory written notices and obtaining an order from a court of competent jurisdiction. Landlords and Property Managers are strictly prohibited from relying on PropertyStack notifications to conduct unlawful self-help or forceful evictions.",
      ],
    },
    {
      id: "ai-triage",
      number: "10",
      title: "Automated Maintenance Triage and Emergency Disclaimer",
      paragraphs: [
        "PropertyStack provides automated categorization and priority suggestions for submitted maintenance requests solely as administrative decision-support aids. Such suggestions may contain errors and do not replace professional inspection.",
        "PropertyStack is NOT an emergency response service. Logging a maintenance request does not dispatch fire, police, medical, or utility responders. In any emergency (fire, smoke, electrical hazard, gas leak, flooding, structural failure, or intrusion), vacate danger immediately and call local emergency services.",
      ],
    },
    {
      id: "data-protection",
      number: "11",
      title: "Data Protection and Controller/Processor Roles (NDPA 2023)",
      paragraphs: [
        "Personal data handling is governed by the Nigeria Data Protection Act (NDPA) 2023 and our Privacy Policy. For Tenant and occupant data managed within a Workspace, the Property Manager and/or Landlord is the Data Controller (warranting lawful basis/consent under the NDPA 2023), and Djust Technologies acts strictly as Data Processor. Djust Technologies acts as Data Controller for platform account registration, subscription billing, security administration, and customer support.",
      ],
    },
    {
      id: "acceptable-use",
      number: "12",
      title: "User Content and Acceptable Use",
      paragraphs: [
        "You retain ownership of your User Data and grant Djust Technologies a non-exclusive license to host, store, process, format, and transmit it solely to deliver and maintain the Services.",
      ],
      bullets: [
        "Do not submit falsified payment records, forged signatures, fraudulent identity details, or unauthorized legal documents.",
        "Do not introduce malware, malicious code, or unauthorized automated tools, or attempt to probe, scan, scrape, disrupt, reverse-engineer, or circumvent any security or access-control measure of the Platform.",
        "Do not access or attempt to access accounts, Workspaces, or records belonging to other Users without authorization.",
        "Do not use the Platform for money laundering, fraudulent property schemes, harassment, or any unlawful purpose.",
      ],
    },
    {
      id: "intellectual-property",
      number: "13",
      title: "Intellectual Property Rights",
      paragraphs: [
        "All rights, title, and interest in the PropertyStack software, mobile applications, visual interfaces, logos, trademarks, and documentation (excluding User Data) belong exclusively to Djust Technologies Ltd. No right to use our trademarks or branding is granted without prior written permission.",
      ],
    },
    {
      id: "mobile-eula",
      number: "14",
      title: "Mobile App License and Apple App Store / Google Play EULA Terms",
      paragraphs: [
        "Subject to these Terms, Djust Technologies grants you a personal, non-exclusive, non-transferable, revocable license to install and use the PropertyStack mobile app on devices you own or control through official app stores or official distribution channels authorized on https://propertystack.vercel.app/.",
        "Apple App Store Mandatory Terms: If accessed via Apple iOS, you acknowledge that: (1) these Terms are concluded strictly between you and Djust Technologies Ltd only, not Apple Inc. (\"Apple\"); (2) your license is limited to Apple-branded devices you own or control under Apple Media Services Usage Rules; (3) Apple has zero obligation to furnish maintenance or support; (4) if the app fails any applicable warranty, you may notify Apple for a refund of any app purchase price paid to Apple, and Apple has no other warranty obligation whatsoever; (5) Djust Technologies, not Apple, is responsible for addressing product liability, regulatory compliance, consumer protection, privacy, and third-party intellectual property infringement claims; (6) you warrant you are not located in a U.S.-embargoed country or on any U.S. restricted-party list; (7) developer contact is Djust Technologies Ltd, 15, Road C Close, Panvilla Estate, Abijo, Lekki-Epe Expressway, Lagos, Nigeria (propertystackapp@gmail.com); and (8) Apple and its subsidiaries are third-party beneficiaries of these Terms with the right to enforce them against you.",
        "Google Play Store Terms: Where downloaded via Google Play, Google LLC has no support, maintenance, or warranty liability for the mobile application.",
      ],
    },
    {
      id: "liability-indemnity",
      number: "15",
      title: "Disclaimers, Limitation of Liability, and Indemnification",
      paragraphs: [
        "Subject to non-excludable consumer guarantees under the FCCPA 2018, the Platform is provided on an \"as available\" basis. Djust Technologies shall not be liable for indirect, incidental, consequential, or punitive damages, including lost rent, tenant defaults, failed evictions, or stamp duty penalties.",
        "Aggregate Liability Cap: Djust Technologies Ltd's total cumulative liability in any twelve (12)-month period shall not exceed the greater of (a) total subscription fees paid by you to Djust Technologies Ltd in the preceding twelve (12) months, or (b) Fifty Thousand Naira (₦50,000) for Free Plan users. Nothing excludes liability for fraud, willful misconduct, gross negligence, or non-excludable statutory rights under Nigerian law.",
        "Indemnification: You agree to indemnify and hold harmless Djust Technologies Ltd from third-party claims, fines, or legal costs arising from your breach of these Terms, unlawful evictions/self-help lockouts, submitting personal data without NDPA 2023 lawful basis, or submitting fraudulent payment or signature records.",
      ],
    },
    {
      id: "termination",
      number: "16",
      title: "Suspension, Termination, and Updates",
      paragraphs: [
        "You may discontinue use or request account closure at any time via propertystackapp@gmail.com. We may suspend or terminate access immediately for fraud, falsified payment records, security violations, or legal compulsion. Material updates to these Terms will be notified at least fourteen (14) days in advance via email or in-app notice.",
      ],
    },
    {
      id: "governing-law",
      number: "17",
      title: "Governing Law and Arbitration in Lagos State",
      paragraphs: [
        "These Terms are governed by the laws of the Federal Republic of Nigeria. In the event of any dispute, the complaining party shall first send a written Notice of Dispute to propertystackapp@gmail.com, and both parties shall negotiate in good faith for thirty (30) calendar days.",
        "Any dispute unresolved after thirty (30) days shall be finally resolved by binding arbitration in Lagos, Lagos State, Nigeria, in English, before a single arbitrator appointed by mutual agreement within fourteen (14) days—or failing agreement, appointed by the Lagos Court of Arbitration (LCA)—in accordance with the Arbitration and Mediation Act 2023. Either party may seek urgent injunctive relief before courts of competent jurisdiction in Lagos State to protect intellectual property, confidential data, or Platform security.",
      ],
    },
    {
      id: "contact",
      number: "18",
      title: "Contact Information",
      paragraphs: [
        "All legal notices, billing questions, refund claims, and support inquiries should be directed to Djust Technologies Ltd at 15, Road C Close, Panvilla Estate, Abijo, Lekki-Epe Expressway, Lagos, Nigeria, or via email at propertystackapp@gmail.com.",
      ],
    },
  ],
};

export const PRIVACY_DOCUMENT: LegalDocumentData = {
  slug: "privacy",
  badge: "PRIVACY POLICY",
  title: "Privacy Policy & Data Protection Notice",
  subtitle:
    "How Djust Technologies Ltd collects, uses, safeguards, and processes your contact details and personal data on PropertyStack under the Nigeria Data Protection Act (NDPA) 2023.",
  effectiveDate: "December 4, 2026",
  lastUpdated: "December 5, 2026",
  version: "1.0",
  summaryPoints: [
    "Compliant with the Nigeria Data Protection Act (NDPA) 2023 and Nigeria Data Protection Commission (NDPC) guidelines.",
    "We use your contact information strictly for account verification, lease/payment notifications, receipts, and workspace operations—we NEVER sell your data to advertisers.",
    "Property Managers and Landlords act as Data Controllers for tenant workspace records; Djust Technologies Ltd acts as Data Processor (and Controller for platform accounts & billing).",
    "Biometric sign-in (FaceID/Fingerprint) is handled locally by your mobile device operating system and never collected by PropertyStack.",
  ],
  sections: [
    {
      id: "controller-processor",
      number: "01",
      title: "Data Controller vs. Data Processor Roles",
      paragraphs: [
        "Djust Technologies Ltd (\"Djust Technologies\", \"PropertyStack\", \"we\", \"us\"), registered at 15, Road C Close, Panvilla Estate, Abijo, Lekki-Epe Expressway, Lagos, Nigeria, processes personal data in strict compliance with the Nigeria Data Protection Act (NDPA) 2023.",
        "Djust Technologies acts as the Data Controller for account registration details, identity verification, Workspace subscription billing, and platform security administration. When a Property Manager or Landlord manages Tenant profiles, leases, identification photographs, or rent records inside a Workspace, that Property Manager or Landlord is the Data Controller and Djust Technologies acts strictly as the Data Processor.",
      ],
    },
    {
      id: "data-collected",
      number: "02",
      title: "Personal Data We Collect",
      paragraphs: [
        "Depending on whether you use PropertyStack as a Property Manager, Landlord, or Tenant, we collect only the data necessary to operate your account and Workspace:",
      ],
      bullets: [
        "Identity & Contact Information: Full name, email address, phone number, residential or office address, occupation, and Workspace role.",
        "Lease & Execution Records: Electronic signatures, execution timestamps, lease agreements, and Tenant identification photographs.",
        "Financial & Settlement Records: Designated payout bank account numbers, bank identifiers, account holder names, invoice balances, payment references, and submitted proof-of-payment documentation. We NEVER collect bank PINs, BVN, or full card numbers.",
        "Maintenance & Communications: Maintenance request descriptions, submitted repair photos, and in-app ticket messages.",
        "Technical & Usage Information: Device and connection metadata, session and security records, and basic diagnostic information needed to maintain account integrity.",
        "Device-Local Biometrics: Fingerprint and FaceID verification runs locally on your mobile device; biometric data never leaves your phone.",
      ],
    },
    {
      id: "how-we-use-data",
      number: "03",
      title: "How We Use Your Contact Information and Personal Data",
      highlight: {
        tone: "info",
        label: "Zero Data Brokerage Guarantee",
        text: "Djust Technologies Ltd never sells, rents, or trades your email address, phone number, tenant directory, or financial records to third-party marketers or data brokers.",
      },
      paragraphs: [
        "Under Section 25 of the NDPA 2023 (contract performance, consent, legal obligation, and legitimate interest), we use your contact details and personal data to:",
      ],
      bullets: [
        "Verify your email address and account access, prevent unauthorized or fraudulent accounts, and send setup reminders for incomplete registrations.",
        "Facilitate multi-party lease execution, deliver signed lease copies to signing parties, send rent reminders and status notifications, confirm payout bank account updates, and issue digital receipts.",
        "Categorize maintenance issue descriptions to assist repair prioritization without using personal identities to train external public models.",
        "Process Workspace plan upgrades and paid legal lease requests, maintain Workspace activity records, and comply with Nigerian legal obligations.",
      ],
    },
    {
      id: "sharing-subprocessors",
      number: "04",
      title: "Authorized Sharing and Categories of Recipients",
      paragraphs: [
        "Your data is strictly isolated per Workspace so only authorized members of your specific Workspace (such as your assigned Property Manager and Landlord) can access relevant tenancy records.",
        "Where a Property Manager requests paid legal lease drafting, party and lease details are shared solely with independent licensed Nigerian legal practitioners preparing the agreement. In accordance with Section 27(1)(e) of the NDPA 2023, we also engage vetted service providers strictly as necessary to operate the Platform—including cloud hosting and encrypted storage providers, licensed payment and bank-verification processors, transactional email providers, and optional automated triage services—each bound by strict confidentiality and data-protection obligations, or disclose information where strictly compelled by Nigerian law.",
      ],
    },
    {
      id: "cross-border-retention",
      number: "05",
      title: "Cross-Border Transfers and Data Retention",
      paragraphs: [
        "Personal data may be processed or stored on secure cloud infrastructure located within or outside Nigeria, protected by encryption, access controls, and standard contractual safeguards aligned with Part VI of the NDPA 2023.",
        "Workspace records are retained while your Workspace remains active. If a paid Workspace expires, historical records are preserved in read-only mode for the Property Manager with a 30-day export window while Landlord and Tenant access is suspended. Operational, diagnostic, and security records are retained only for limited periods necessary for system integrity, fraud prevention, and regulatory compliance, after which they are purged or anonymized.",
      ],
    },
    {
      id: "security-measures",
      number: "06",
      title: "Data Security and Breach Notification",
      paragraphs: [
        "We maintain administrative, technical, and organizational safeguards—including encryption in transit and at rest, strict Workspace access isolation, secure session controls, and encrypted mobile credential storage. In the event of a qualifying personal data breach posing risk to data subjects, we notify the Nigeria Data Protection Commission (NDPC) within 72 hours as mandated by the NDPA 2023.",
      ],
    },
    {
      id: "ndpa-rights",
      number: "07",
      title: "Your Data Subject Rights (NDPA 2023)",
      paragraphs: [
        "Under the Nigeria Data Protection Act 2023, you have the right to request access to, rectification of, erasure of, portability of, or restriction/objection regarding your personal data, and to withdraw consent where applicable. You also have the right to lodge a complaint with the Nigeria Data Protection Commission (https://ndpc.gov.ng).",
        "To exercise your rights, email propertystackapp@gmail.com with the subject \"Privacy / Data Subject Request\". Verified requests are fulfilled within thirty (30) days.",
      ],
    },
    {
      id: "children-contact",
      number: "08",
      title: "Age Restriction, Updates, and Contact",
      paragraphs: [
        "PropertyStack is strictly for users aged 18 and older. Material changes to this Privacy Policy will be communicated via email or in-app notice.",
        "Data Protection Contact: Djust Technologies Ltd, 15, Road C Close, Panvilla Estate, Abijo, Lekki-Epe Expressway, Lagos, Nigeria — Email: propertystackapp@gmail.com.",
      ],
    },
  ],
};
