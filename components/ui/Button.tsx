import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "danger";
const VARIANT: Record<ButtonVariant, string> = { primary: "btn-primary", secondary: "btn-secondary", danger: "btn-danger" };
export const buttonClass = (variant: ButtonVariant = "primary", extra = "") => `btn ${VARIANT[variant]} ${extra}`.trim();

export function Button({ variant = "primary", className = "", type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button type={type} className={buttonClass(variant, className)} {...rest} />;
}

/** A link that looks like a button: for navigation, never for actions that change data. */
export function LinkButton({ href, variant = "secondary", className = "", children }: { href: string; variant?: ButtonVariant; className?: string; children: ReactNode }) {
  return <Link href={href} className={buttonClass(variant, className)}>{children}</Link>;
}
