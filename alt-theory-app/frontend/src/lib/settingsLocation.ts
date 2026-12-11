/** The previous standalone settings URL now opens Models inside the shell. */
export function initialSettingsPath(pathname: string): string | null {
  return /^\/config\/?$/i.test(pathname) ? "/?settings=models" : null;
}
