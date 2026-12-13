import type { ButtonHTMLAttributes, ReactNode } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "gold" | "wood" | "ghost" | "link"; size?: "s" | "m" };

/** A pixel button: hard bevel, no rounding. */
export function Button({ variant = "wood", size = "m", className, type, ...rest }: Props): ReactNode {
  return <button type={type ?? "button"} className={`btn btn-${variant} btn-${size} ${className ?? ""}`} {...rest} />;
}
