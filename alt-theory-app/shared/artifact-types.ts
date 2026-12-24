/** Formats the browser can display directly; TIFF needs a separate decoder. */
export function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)(?:[?#]|$)/i.test(path);
}
export function isHtmlPath(path: string): boolean {
  return /\.html?(?:[?#]|$)/i.test(path);
}

/**
 * Formats the in-app right pane cannot preview (Office documents, PDFs,
 * archives, audio/video, binaries, statistical datasets). Desktop clicks open
 * these directly in the system default app instead of an error tab.
 */
export function isExternalOnlyPath(path: string): boolean {
  if (/\.(wps|wpt|et|ett|dps|dpt|docm|pptm|ppsx?)(?:[?#]|$)/i.test(path)) return true;
  return /\.(docx?|xlsx?|xlsm|xlsb|pptx?|odt|ods|odp|rtf|pdf|epub|zip|7z|rar|tar|gz|tgz|bz2|xz|mp3|wav|m4a|flac|ogg|aac|mp4|mov|mkv|avi|webm|exe|msi|dmg|pkg|app|dll|so|dylib|bin|db|sqlite3?|parquet|feather|rds|rdata|sav|dta|sas7bdat|mat|h5|hdf5|pkl|pickle|npz|npy|ttf|otf|woff2?|psd|ai|fig|sketch|dwg|dxf|tiff?|heic)(?:[?#]|$)/i.test(path);
}
