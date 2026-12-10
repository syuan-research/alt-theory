import type { DiscoveryLists } from "@/api/types";

export function displayKb(
  domain: string | null | undefined,
  discovery?: DiscoveryLists | null
): string {
  if (!domain) return "—";
  if (domain === "none") return "Off";
  if (domain === "all") return "All";
  const match = discovery?.kbDomains.find((item) => item.slug === domain);
  return match?.displayName || domain;
}

export function isVisibleSessionWarning(warning: string): boolean {
  return warning !== "original assembly manifest is missing" &&
    !/^(?:provider|model|role preset|KB domain|app context hash|custom instruction hash|soul hash|role preset hash) differs from original session$/.test(warning);
}
