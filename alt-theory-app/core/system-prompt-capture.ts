import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";

export interface SystemPromptCaptureRef {
  sha256: string;
  at: string;
  model: string | null;
  provider: string | null;
  api: string | null;
  chars: number;
}

const PROMPTS_DIR = "system-prompts";
const CAPTURE_LOG = "system-prompt-captures.jsonl";
const SHA256 = /^[a-f0-9]{64}$/;

function blockText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => blockText(item))
      .filter((text) => text.trim().length > 0)
      .join("\n\n");
  }
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  if (typeof record.text === "string") return record.text;
  if (record.parts !== undefined) return blockText(record.parts);
  if (record.content !== undefined) return blockText(record.content);
  return "";
}

/** The system-role text actually present in a provider request payload. */
export function extractSystemPromptText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const body = payload as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["system", "instructions", "systemInstruction", "system_instruction"]) {
    const text = blockText(body[key]);
    if (text.trim()) parts.push(text);
  }
  for (const key of ["messages", "input", "contents"]) {
    const list = body[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const message = item as Record<string, unknown>;
      if (message.role !== "system" && message.role !== "developer") continue;
      const text = blockText(message.content ?? message.parts ?? message);
      if (text.trim()) parts.push(text);
    }
  }
  return parts.join("\n\n");
}

export function captureSystemPrompt(
  recordsDir: string,
  text: string,
  info: { model?: string | null; provider?: string | null; api?: string | null },
): SystemPromptCaptureRef | null {
  if (!text.trim()) return null;
  const sha256 = createHash("sha256").update(text, "utf8").digest("hex");
  const dir = join(recordsDir, PROMPTS_DIR);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, sha256 + ".md");
  if (!existsSync(file)) writeFileSync(file, text, "utf8");
  const ref: SystemPromptCaptureRef = {
    sha256,
    at: new Date().toISOString(),
    model: info.model ?? null,
    provider: info.provider ?? null,
    api: info.api ?? null,
    chars: text.length,
  };
  appendFileSync(join(recordsDir, CAPTURE_LOG), JSON.stringify({ schemaVersion: 1, ...ref }) + "\n", "utf8");
  return ref;
}

function readCaptureLog(recordsDir: string): SystemPromptCaptureRef[] {
  const path = join(recordsDir, CAPTURE_LOG);
  if (!existsSync(path)) return [];
  const refs: SystemPromptCaptureRef[] = [];
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as Partial<SystemPromptCaptureRef> & { schemaVersion?: number };
      if (typeof parsed.sha256 !== "string" || !SHA256.test(parsed.sha256)) continue;
      refs.push({
        sha256: parsed.sha256,
        at: typeof parsed.at === "string" ? parsed.at : "",
        model: typeof parsed.model === "string" ? parsed.model : null,
        provider: typeof parsed.provider === "string" ? parsed.provider : null,
        api: typeof parsed.api === "string" ? parsed.api : null,
        chars: typeof parsed.chars === "number" ? parsed.chars : 0,
      });
    } catch {
      // A damaged capture line must not hide the rest.
    }
  }
  return refs;
}

export function systemPromptCaptureCount(recordsDir: string): number {
  return readCaptureLog(recordsDir).length;
}

export function readSystemPromptCapturesSince(recordsDir: string, offset: number): SystemPromptCaptureRef[] {
  return readCaptureLog(recordsDir).slice(Math.max(0, offset));
}

export function readCapturedSystemPrompt(recordsDir: string, sha256: string): string | null {
  if (!SHA256.test(sha256)) return null;
  const file = join(recordsDir, PROMPTS_DIR, sha256 + ".md");
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8");
}
