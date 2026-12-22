"use client";

import * as React from "react";

/**
 * 404 Illustration — Giant "404" numeral with two illustrated characters
 * holding unplugged power cord halves across the "0", surrounded by subtle
 * floating gears, picture frame, and document motifs.
 */
export function NotFoundIllustration(): React.JSX.Element {
  return (
    <div className="w-full max-w-2xl mx-auto select-none">
      <svg
        viewBox="0 0 760 365"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="404 unplugged power cord illustration"
        className="w-full h-auto overflow-visible"
      >
        {/* Subtle Floating Gears (Top Center) */}
        <g
          aria-hidden="true"
          className="text-slate-200 dark:text-slate-800"
          transform="translate(362, 40)"
        >
          <circle cx="0" cy="0" r="17" fill="currentColor" />
          <rect x="-4" y="-25" width="8" height="9" rx="2" fill="currentColor" />
          <rect x="-4" y="16" width="8" height="9" rx="2" fill="currentColor" />
          <rect x="-25" y="-4" width="9" height="8" rx="2" fill="currentColor" />
          <rect x="16" y="-4" width="9" height="8" rx="2" fill="currentColor" />
          <rect
            x="-4"
            y="-25"
            width="8"
            height="9"
            rx="2"
            fill="currentColor"
            transform="rotate(45)"
          />
          <rect
            x="-4"
            y="-25"
            width="8"
            height="9"
            rx="2"
            fill="currentColor"
            transform="rotate(135)"
          />
          <rect
            x="-4"
            y="-25"
            width="8"
            height="9"
            rx="2"
            fill="currentColor"
            transform="rotate(225)"
          />
          <rect
            x="-4"
            y="-25"
            width="8"
            height="9"
            rx="2"
            fill="currentColor"
            transform="rotate(315)"
          />
          <circle
            cx="0"
            cy="0"
            r="8"
            className="fill-background"
          />
        </g>

        <g
          aria-hidden="true"
          className="text-slate-200 dark:text-slate-800"
          transform="translate(402, 58) scale(0.6)"
        >
          <circle cx="0" cy="0" r="17" fill="currentColor" />
          <rect x="-4" y="-25" width="8" height="9" rx="2" fill="currentColor" />
          <rect x="-4" y="16" width="8" height="9" rx="2" fill="currentColor" />
          <rect x="-25" y="-4" width="9" height="8" rx="2" fill="currentColor" />
          <rect x="16" y="-4" width="9" height="8" rx="2" fill="currentColor" />
          <rect
            x="-4"
            y="-25"
            width="8"
            height="9"
            rx="2"
            fill="currentColor"
            transform="rotate(45)"
          />
          <rect
            x="-4"
            y="-25"
            width="8"
            height="9"
            rx="2"
            fill="currentColor"
            transform="rotate(135)"
          />
          <rect
            x="-4"
            y="-25"
            width="8"
            height="9"
            rx="2"
            fill="currentColor"
            transform="rotate(225)"
          />
          <rect
            x="-4"
            y="-25"
            width="8"
            height="9"
            rx="2"
            fill="currentColor"
            transform="rotate(315)"
          />
          <circle cx="0" cy="0" r="8" className="fill-background" />
        </g>

        {/* Subtle Floating Gear (Bottom Left) */}
        <g
          aria-hidden="true"
          className="text-slate-200/80 dark:text-slate-800/80"
          transform="translate(122, 332) scale(0.45)"
        >
          <circle cx="0" cy="0" r="17" fill="currentColor" />
          <rect x="-4" y="-25" width="8" height="9" rx="2" fill="currentColor" />
          <rect x="-4" y="16" width="8" height="9" rx="2" fill="currentColor" />
          <rect x="-25" y="-4" width="9" height="8" rx="2" fill="currentColor" />
          <rect x="16" y="-4" width="9" height="8" rx="2" fill="currentColor" />
          <circle cx="0" cy="0" r="8" className="fill-background" />
        </g>

        {/* Subtle Floating Picture Frame Icon (Top Right) */}
        <g
          aria-hidden="true"
          transform="translate(596, 86) rotate(-5)"
          className="opacity-65 dark:opacity-35"
        >
          <rect width="54" height="40" rx="4" fill="#E2E8F0" />
          <rect x="4" y="4" width="46" height="32" rx="2" fill="#F1F5F9" />
          <circle cx="15" cy="14" r="3.5" fill="#CBD5E1" />
          <path d="M7 33L20 19L30 29L37 22L47 33H7Z" fill="#CBD5E1" />
        </g>

        {/* Subtle Floating Document Sheet Icon (Bottom Right) */}
        <g
          aria-hidden="true"
          transform="translate(574, 300) rotate(8)"
          className="opacity-65 dark:opacity-35"
        >
          <path
            d="M0 4C0 1.79 1.79 0 4 0H32L44 12V48C44 50.21 42.21 52 40 52H4C1.79 52 0 50.21 0 48V4Z"
            fill="#E2E8F0"
          />
          <path d="M32 0L44 12H35C33.34 12 32 10.66 32 9V0Z" fill="#CBD5E1" />
          <rect x="8" y="19" width="28" height="2.5" rx="1.25" fill="#CBD5E1" />
          <rect x="8" y="26" width="28" height="2.5" rx="1.25" fill="#CBD5E1" />
          <rect x="8" y="33" width="22" height="2.5" rx="1.25" fill="#CBD5E1" />
          <rect x="8" y="40" width="16" height="2.5" rx="1.25" fill="#CBD5E1" />
        </g>

        {/* Giant Bold "404" Centerpiece Typography */}
        <text
          x="380"
          y="238"
          textAnchor="middle"
          className="fill-slate-950 dark:fill-slate-100"
          style={{
            fontFamily: "var(--font-sans), system-ui, sans-serif",
            fontSize: "198px",
            fontWeight: 900,
            letterSpacing: "-0.04em",
          }}
        >
          404
        </text>

        {/* ==================== LEFT CHARACTER & MALE PLUG ==================== */}
        {/* Left Character Legs & Shoes */}
        <g>
          {/* Left Shoe */}
          <path
            d="M174 328L185 307L197 311L187 328L171 334C168 335 167 331 174 328Z"
            fill="#2E3F51"
          />
          <path d="M169 333.5L188 327.5L188.8 329.5L170 335.5Z" fill="#FFFFFF" />
          {/* Right Shoe */}
          <path
            d="M289 310L300 310L317 323C320 325 318 327 313 327H288L289 310Z"
            fill="#2E3F51"
          />
          <rect x="288" y="325.5" width="30" height="2" rx="1" fill="#FFFFFF" />

          {/* Trousers (Wide Dynamic Stance) */}
          <path
            d="M206 218H248L299 312L286 315L232 242L196 313L183 308L206 218Z"
            fill="#192330"
          />
        </g>

        {/* Left Trailing Cord Loop */}
        <path
          d="M189 324H212C225 324 228 310 225 282C222 254 218 228 224 202"
          stroke="#F06449"
          strokeWidth="6"
          strokeLinecap="round"
        />

        {/* Left Character Torso, Head & Back Arm */}
        <g>
          {/* Back Right Arm reaching toward plug */}
          <path
            d="M250 156L288 184L316 177"
            stroke="#F4B393"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Right Sleeve */}
          <path d="M242 146L266 164L256 178L236 162Z" fill="#2C3E50" />

          {/* T-Shirt Torso */}
          <path
            d="M204 148C204 140 214 136 228 136C242 136 252 141 254 150L249 221H205L204 148Z"
            fill="#3B4F63"
          />

          {/* Neck & Head */}
          <path d="M222 124H235V141H222Z" fill="#E69D7B" />
          <ellipse cx="231" cy="112" rx="14.5" ry="17" fill="#F6BC9D" />
          {/* Curly Short Hair */}
          <path
            d="M216 112C214 101 219 91 230 91C241 91 248 97 246 105C243 102 238 100 232 101C226 102 222 106 220 114L216 112Z"
            fill="#1A222E"
          />
          <circle cx="222" cy="96" r="5" fill="#1A222E" />
          <circle cx="231" cy="93" r="5.5" fill="#1A222E" />
          <circle cx="240" cy="96" r="4.5" fill="#1A222E" />
          <circle cx="217" cy="103" r="4.5" fill="#1A222E" />
          {/* Ear & Facial Features */}
          <circle cx="217" cy="113" r="3.5" fill="#F6BC9D" />
          <circle cx="231" cy="109" r="1.5" fill="#1A222E" />
          <circle cx="240" cy="109" r="1.5" fill="#1A222E" />
          <path
            d="M236 111L238 116H235"
            stroke="#D98B68"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M231 120C234 122 238 121.5 240 119.5"
            stroke="#1A222E"
            strokeWidth="1.5"
            strokeLinecap="round"
          />

          {/* Left Sleeve & Front Arm Pulling Cord */}
          <path d="M206 146L190 169L204 179L218 158Z" fill="#465C72" />
          <path
            d="M196 173L184 195L224 194"
            stroke="#F6BC9D"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Main Cord Segment Held by Left Character -> Male Plug */}
        <path
          d="M222 197L336 173"
          stroke="#F06449"
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        {/* Left Character Hands Gripping Cord */}
        <circle cx="226" cy="195" r="6" fill="#F6BC9D" />
        <circle cx="315" cy="177" r="5.5" fill="#F4B393" />

        {/* Giant 3D Male Power Plug (Overlapping Left Side of "0") */}
        <g transform="translate(352, 168) rotate(-12)">
          {/* Prongs */}
          <rect x="22" y="-12" width="22" height="6.5" rx="3" fill="#CBD5E1" />
          <rect x="22" y="-9" width="22" height="3.5" rx="1.7" fill="#94A3B8" />
          <rect x="22" y="5" width="22" height="6.5" rx="3" fill="#CBD5E1" />
          <rect x="22" y="8" width="22" height="3.5" rx="1.7" fill="#94A3B8" />
          {/* Strain-relief Collar */}
          <rect x="-24" y="-7" width="12" height="14" rx="4" fill="#D94E37" />
          {/* Plug Dome Body */}
          <path
            d="M-15 -14C-15 -18 -6 -25 14 -27V27C-6 25 -15 18 -15 14V-14Z"
            fill="#F06449"
          />
          {/* Angled Plug Front Face */}
          <ellipse cx="15" cy="0" rx="10" ry="27" fill="#D64933" />
          <ellipse cx="16.5" cy="0" rx="8.5" ry="24.5" fill="#FA7E66" />
          {/* Re-draw Prong Front Bases on Face */}
          <rect x="16" y="-12" width="26" height="6.5" rx="3" fill="#E2E8F0" />
          <rect x="16" y="5" width="26" height="6.5" rx="3" fill="#E2E8F0" />
        </g>

        {/* ==================== RIGHT CHARACTER & FEMALE SOCKET ==================== */}
        {/* Giant 3D Female Power Socket (Overlapping Right Side of "0") */}
        <g transform="translate(425, 173) rotate(10)">
          {/* Strain-relief Collar */}
          <rect x="14" y="-7" width="12" height="14" rx="4" fill="#D94E37" />
          {/* Socket Dome Body */}
          <path
            d="M16 -14C16 -18 7 -25 -13 -27V27C7 25 16 18 16 14V-14Z"
            fill="#F06449"
          />
          {/* Angled Socket Front Face & Slots */}
          <ellipse cx="-13" cy="0" rx="10" ry="27" fill="#C9412C" />
          <ellipse cx="-14" cy="0" rx="8" ry="24" fill="#E55840" />
          <rect x="-17" y="-12" width="3.5" height="8" rx="1.5" fill="#5B1910" />
          <rect x="-17" y="4" width="3.5" height="8" rx="1.5" fill="#5B1910" />
        </g>

        {/* Right Character Legs & Shoes */}
        <g>
          {/* Left Front Shoe */}
          <path
            d="M487 312L476 312L461 324C458 326 460 328 465 328H488L487 312Z"
            fill="#2E3F51"
          />
          <rect x="459" y="326.5" width="29" height="2" rx="1" fill="#FFFFFF" />
          {/* Right Back Shoe */}
          <path
            d="M558 312L547 312L535 324C532 326 534 328 539 328H560L558 312Z"
            fill="#2E3F51"
          />
          <rect x="533" y="326.5" width="27" height="2" rx="1" fill="#FFFFFF" />

          {/* Trousers */}
          <path
            d="M509 218H547L560 313L547 314L525 245L488 314L475 311L509 218Z"
            fill="#192330"
          />
        </g>

        {/* Right Trailing Cord to Floor */}
        <path
          d="M539 197L557 325H575"
          stroke="#F06449"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Right Character Torso, Head & Arms */}
        <g>
          {/* Right character Front Left Arm reaching toward socket */}
          <path
            d="M507 160L486 196L460 183"
            stroke="#F4B393"
            strokeWidth="11"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Left Sleeve */}
          <path d="M512 151L493 171L504 182L521 163Z" fill="#2C3E50" />

          {/* Torso Tee */}
          <path
            d="M507 152C508 144 516 139 528 139C541 139 549 145 550 154L546 221H508L507 152Z"
            fill="#3B4F63"
          />

          {/* Wavy Dark Bob Hair (Back Layer) */}
          <circle cx="508" cy="118" r="11" fill="#1A222E" />
          <circle cx="541" cy="116" r="12" fill="#1A222E" />
          <circle cx="539" cy="127" r="9" fill="#1A222E" />

          {/* Neck & Head */}
          <path d="M521 128H533V143H521Z" fill="#E69D7B" />
          <ellipse cx="523" cy="116" rx="13.5" ry="16" fill="#F6BC9D" />

          {/* Wavy Bob Hair (Front Curls) */}
          <path
            d="M511 105C514 96 525 94 534 98C542 102 546 113 542 124C537 116 534 108 525 106C519 105 515 108 511 105Z"
            fill="#1A222E"
          />
          <circle cx="514" cy="101" r="6" fill="#1A222E" />
          <circle cx="526" cy="99" r="6.5" fill="#1A222E" />
          <circle cx="537" cy="105" r="6.5" fill="#1A222E" />

          {/* Facial Features */}
          <circle cx="515" cy="113" r="1.4" fill="#1A222E" />
          <circle cx="523" cy="113" r="1.4" fill="#1A222E" />
          <path
            d="M518 115L516.5 119.5H519"
            stroke="#D98B68"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M517 123C519.5 124.8 523 124.5 525 122.8"
            stroke="#1A222E"
            strokeWidth="1.4"
            strokeLinecap="round"
          />

          {/* Back Right Sleeve & Arm Pulling Cord */}
          <path d="M542 150L560 172L547 182L532 162Z" fill="#465C72" />
          <path
            d="M554 176L566 191L539 198"
            stroke="#F6BC9D"
            strokeWidth="11"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Main Cord Segment from Socket -> Right Character */}
        <path
          d="M447 178L540 197"
          stroke="#F06449"
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        {/* Right Character Hands Gripping Cord */}
        <circle cx="462" cy="181" r="5.5" fill="#F4B393" />
        <circle cx="539" cy="197" r="5.5" fill="#F6BC9D" />
      </svg>
    </div>
  );
}

/**
 * 500 Illustration — Cobalt blue rounded wall power outlet with soft diagonal
 * drop shadow, tall bold "500" numerals below, and an unplugged 3D two-prong
 * plug trailing a sweeping golden-amber cord to the lower-right.
 */
export function ServerErrorIllustration(): React.JSX.Element {
  return (
    <div className="relative w-full max-w-2xl mx-auto select-none">
      <svg
        viewBox="0 0 680 320"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="500 unplugged wall socket and server cord illustration"
        className="w-full h-auto overflow-visible"
      >
        <defs>
          <linearGradient
            id="socketLongShadow"
            x1="286"
            y1="30"
            x2="455"
            y2="235"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#0F172A" stopOpacity="0.11" />
            <stop offset="100%" stopColor="#0F172A" stopOpacity="0" />
          </linearGradient>

          <linearGradient
            id="outletPlateGrad"
            x1="286"
            y1="20"
            x2="394"
            y2="176"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#1D4ED8" />
          </linearGradient>

          <linearGradient
            id="numeral500Grad"
            x1="340"
            y1="195"
            x2="340"
            y2="288"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#1D4ED8" />
            <stop offset="100%" stopColor="#3B82F6" />
          </linearGradient>
        </defs>

        {/* Soft Diagonal Architectural Cast Shadow behind Wall Outlet */}
        <path
          d="M388 26L505 143L410 250L292 172L388 26Z"
          fill="url(#socketLongShadow)"
          className="dark:opacity-35"
        />

        {/* Rounded Cobalt Blue Wall Outlet Plate */}
        <rect
          x="284"
          y="20"
          width="112"
          height="156"
          rx="16"
          fill="url(#outletPlateGrad)"
          stroke="#1E40AF"
          strokeWidth="1.5"
        />
        {/* Subtle Bottom Elevation Lip on Outlet Plate */}
        <rect
          x="284"
          y="168"
          width="112"
          height="8"
          rx="4"
          fill="#1E3A8A"
          opacity="0.45"
        />

        {/* Inner White Socket Face (Flat Top & Bottom, Curved Sides) */}
        <path
          d="M321 63H359C369 75 373 86 373 98C373 110 369 121 359 133H321C311 121 307 110 307 98C307 86 311 75 321 63Z"
          fill="#FFFFFF"
        />
        {/* Two Vertical Prong Slots */}
        <rect x="327" y="84" width="6.5" height="28" rx="3.25" fill="#1D4ED8" />
        <rect x="346.5" y="84" width="6.5" height="28" rx="3.25" fill="#1D4ED8" />

        {/* Tall Bold "500" Numerals Beneath Outlet */}
        <text
          x="340"
          y="272"
          textAnchor="middle"
          fill="url(#numeral500Grad)"
          style={{
            fontFamily: "var(--font-sans), system-ui, sans-serif",
            fontSize: "82px",
            fontWeight: 800,
            letterSpacing: "0.08em",
          }}
        >
          500
        </text>

        {/* Sweeping Golden-Amber Power Cord Shadow */}
        <path
          d="M494 202C554 236 628 262 620 308C612 354 534 388 548 450C556 485 585 512 612 536"
          stroke="#0F172A"
          strokeOpacity="0.1"
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        {/* Sweeping Golden-Amber Power Cord */}
        <path
          d="M492 197C552 231 626 257 618 303C610 349 532 383 546 445C554 480 583 507 610 531"
          stroke="#F59E0B"
          strokeWidth="5"
          strokeLinecap="round"
        />

        {/* Soft Elliptical Ground Shadow Under Plug */}
        <ellipse
          cx="474"
          cy="223"
          rx="27"
          ry="5.5"
          fill="#0F172A"
          fillOpacity="0.13"
          className="dark:fill-black/40"
        />

        {/* 3D Angled Two-Prong Unplugged Plug Head */}
        <g transform="translate(468, 192) rotate(14)">
          {/* Left-pointing Prongs */}
          <rect x="-32" y="-12" width="18" height="6" rx="3" fill="#CBD5E1" />
          <rect x="-32" y="5" width="18" height="6" rx="3" fill="#CBD5E1" />

          {/* White 3D Plug Dome Body */}
          <path
            d="M-12 -22C6 -22 25 -12 28 0C25 12 6 22 -12 22V-22Z"
            fill="#FFFFFF"
          />
          <path
            d="M-12 6C4 8 18 6 27 1C23 13 5 22 -12 22V6Z"
            fill="#E2E8F0"
          />
          {/* Cord Collar */}
          <rect x="24" y="-5" width="7" height="10" rx="3" fill="#E2E8F0" />

          {/* Angled Cobalt Blue Plug Front Face */}
          <ellipse cx="-12" cy="0" rx="8.5" ry="22" fill="#2563EB" />
          {/* Prong Anchors on Blue Face */}
          <rect x="-26" y="-11" width="15" height="5.5" rx="2.75" fill="#E2E8F0" />
          <rect x="-26" y="5.5" width="15" height="5.5" rx="2.75" fill="#E2E8F0" />
        </g>
      </svg>
    </div>
  );
}
