import type { TranscriptMessage } from "./websocket-protocol.js";

export interface SourceReadParts {
  thinking?: boolean;
  toolInput?: boolean;
  toolOutput?: boolean;
  searchOnly?: boolean;
}

export function sourceText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) =>
    ["text", "input_text", "output_text"].includes(part?.type) && typeof part.text === "string" ? part.text : "",
  ).filter(Boolean).join("\n");
}

export function sourceHasAttachment(content: unknown) {
  return Array.isArray(content) && content.some((part) => ["image", "input_image", "output_image", "document", "file"].includes(part?.type));
}

/** Source positions name rows independently of the requested level of detail. */
export class SourceHistoryRows {
  readonly rows: TranscriptMessage[] = [];
  private readonly calls = new Map<string, TranscriptMessage>();
  private readonly positions = new Map<string, number>();

  constructor(readonly parts: SourceReadParts = {}) {}

  private add(key: string | number, at: unknown, row: Omit<TranscriptMessage, "timestamp">) {
    const entryId = String(key);
    const position = this.positions.get(entryId) ?? 0;
    this.positions.set(entryId, position + 1);
    const time = typeof at === "string" ? Date.parse(at) : typeof at === "number" ? at : NaN;
    const timestamp = Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? new Date(time).toISOString() : null;
    const message = { ...row, entryId, rowId: entryId + ":" + position, timestamp };
    this.rows.push(message);
    return message;
  }

  message(key: string | number, at: unknown, role: "user" | "assistant", text: string, thinking?: string) {
    if (text.trim() || thinking) {
      this.add(key, at, { role, text, ...(this.parts.thinking && thinking ? { thinking } : {}) });
    }
  }

  attachment(key: string | number, at: unknown, role: "user" | "assistant") {
    this.add(key, at, { role, text: "[Attachment in the original conversation]", attachmentOnly: true });
  }

  call(key: string | number, at: unknown, id: string, name: string, input?: unknown) {
    const tool = this.add(key, at, {
      role: "tool", text: "", toolType: "call", toolCallId: id, toolName: name,
      ...(this.parts.toolInput && input !== undefined
        ? { toolInput: typeof input === "string" ? input : JSON.stringify(input, null, 2) } : {}),
    });
    if (id) this.calls.set(id, tool);
  }

  result(key: string | number, at: unknown, id: string, output: string, failed = false, name?: string) {
    const call = this.calls.get(id);
    if (call) {
      call.success = !failed;
      if (this.parts.toolOutput) call.text = output;
      this.calls.delete(id);
    } else {
      this.add(key, at, {
        role: "tool", toolType: "result", toolCallId: id, toolName: name ?? "tool result",
        text: this.parts.toolOutput ? output : "", success: !failed,
      });
    }
  }
}
