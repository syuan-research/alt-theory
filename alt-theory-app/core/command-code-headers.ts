export function commandCodeSessionHeaders(
  baseUrl: string | undefined,
  sessionId: string,
): Record<string, string> | undefined {
  if (/^https:\/\/api\.commandcode\.ai\/provider\/v1\/?$/i.test(baseUrl ?? "")) {
    return { "CommandCode-Session-Id": sessionId };
  }
}
