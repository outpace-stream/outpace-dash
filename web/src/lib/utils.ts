import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * The plain text of `children` when it is only strings and numbers (as `Kill {name}?` compiles
 * to), else undefined. Dialog titles use it as a tooltip, so a clamped title stays readable.
 */
export function plainText(children: unknown): string | undefined {
  const parts = Array.isArray(children) ? children : [children];
  if (!parts.every((part) => typeof part === "string" || typeof part === "number"))
    return undefined;
  const text = parts.join("");
  return text === "" ? undefined : text;
}
