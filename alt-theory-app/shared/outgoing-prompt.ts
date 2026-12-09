export function buildOutgoingPrompt(text: string, stagedPaths: Iterable<string>): string {
  const staged = [...stagedPaths];
  if (!staged.length) return text;
  const attachmentLine = `(Attachments: ${staged.join(", ")})`;
  return text ? `${text}\n\n${attachmentLine}` : attachmentLine;
}
