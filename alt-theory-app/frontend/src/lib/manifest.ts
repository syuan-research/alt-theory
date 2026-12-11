export function isVisibleSessionWarning(warning: string): boolean {
  return warning !== "original assembly manifest is missing" &&
    !/^(?:provider|model|role preset|KB domain|app context hash|custom instruction hash|soul hash|role preset hash) differs from original session$/.test(warning);
}
