import * as React from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    | "primary"
    | "secondary"
    | "danger"
    | "success"
    | "accent"
    | "ghost"
    | "outline";
  size?: "sm" | "md" | "lg" | "icon";
  isLoading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = "primary",
      size = "md",
      isLoading = false,
      children,
      disabled,
      ...props
    },
    ref,
  ) => {
    const baseStyles =
      "inline-flex items-center justify-center font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/25 dark:focus-visible:ring-[#3B82F6]/35 disabled:opacity-50 disabled:pointer-events-none active:translate-y-px cursor-pointer select-none";

    const variants = {
      primary:
        "bg-[#0A192F] text-white border border-[#0A192F] hover:bg-[#112240] dark:bg-[#0066FF] dark:text-white dark:border-[#0066FF] dark:hover:bg-[#1A75FF] shadow-2xs",
      secondary:
        "bg-slate-100 text-[#0A192F] border border-slate-200/80 hover:bg-slate-200/70 dark:bg-[#13223D] dark:text-slate-100 dark:border-slate-700/80 dark:hover:bg-[#1A2D4F]",
      danger:
        "bg-rose-600 text-white border border-rose-700/30 hover:bg-rose-700 shadow-2xs",
      success:
        "bg-emerald-700 text-white border border-emerald-800/30 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 shadow-2xs",
      accent:
        "bg-[#0066FF] text-white border border-[#0052CC]/30 hover:bg-[#0052CC] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] shadow-2xs",
      ghost:
        "bg-transparent text-slate-600 hover:bg-slate-100 hover:text-[#0A192F] dark:text-slate-400 dark:hover:bg-[#13223D] dark:hover:text-slate-100",
      outline:
        "bg-white text-[#0A192F] border border-slate-200 hover:bg-slate-50 hover:border-slate-300 dark:bg-[#0D1829] dark:text-slate-200 dark:border-slate-800 dark:hover:bg-[#13223D] dark:hover:text-white shadow-2xs",
    };

    const sizes = {
      sm: "h-8 px-3 text-xs rounded-md gap-1.5",
      md: "h-9 px-3.5 text-sm rounded-lg gap-2",
      lg: "h-10 px-5 text-sm rounded-lg gap-2",
      icon: "h-8 w-8 p-0 rounded-md shrink-0",
    };

    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        {...props}
      >
        {isLoading ? (
          <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin shrink-0" />
        ) : null}
        {children}
      </button>
    );
  },
);

Button.displayName = "Button";

export { Button };
