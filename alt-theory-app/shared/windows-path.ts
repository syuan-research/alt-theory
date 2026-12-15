/** Ordinary drive and network paths can also arrive with the Windows namespace prefix. */
export function stripWindowsPathNamespace(path: string): string {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
}
