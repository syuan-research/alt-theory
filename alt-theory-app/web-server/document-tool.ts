import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { randomUUID } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import { basename, extname, join } from "path";
import { toolPath } from "../core/security-extension.js";
import { addAbortListener } from "node:events";
import { Worker } from "node:worker_threads";
import type { ExtractResult } from "./workspace-extract.js";

async function convertDocument(source: string, signal?: AbortSignal): Promise<ExtractResult> {
  signal?.throwIfAborted();
  const workerUrl = import.meta.url.endsWith(".ts")
    ? new URL("./workspace-extract-worker.ts", import.meta.url)
    : new URL("../web-server/workspace-extract-worker.js", import.meta.url);
  const worker = new Worker(workerUrl, { workerData: source });
  let abort: ReturnType<typeof addAbortListener> | undefined;
  try {
    return await new Promise<ExtractResult>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", (code) => reject(new Error("Document conversion exited early (code " + code + ")")));
      if (signal) abort = addAbortListener(signal, () => reject(signal.reason));
    });
  } finally {
    abort?.[Symbol.dispose]();
    // The parsers do synchronous work and offer no cancellation API.
    void worker.terminate();
  }
}

const parameters = Type.Object({ path: Type.String({ description: "Document file path" }) });

/** The normal read-path policy checks the input; output is app-managed derived text. */
export function createDocumentTool(paths: () => { cwd: string; extractedDir: string }): ToolDefinition<typeof parameters> {
  return {
    name: "convert_document",
    label: "Convert document",
    description: "Fallback document conversion for PDF, DOCX, XLSX and PPTX. Prefer existing document-reading and conversion tools or skills. Use this only when the conversation lacks a usable conversion capability, or the existing conversion cannot run because of missing dependencies or execution failure. Needing conversion alone is not a reason to use this fallback. Returns a text file path; use read with offset/limit or search to inspect it in parts. The original file is unchanged.",
    parameters,
    async execute(_id, params, signal) {
      const { cwd, extractedDir } = paths();
      const source = toolPath(cwd, params.path);
      const result = await convertDocument(source, signal);
      signal?.throwIfAborted();
      mkdirSync(extractedDir, { recursive: true });
      const output = join(extractedDir, `${basename(source, extname(source))}-${randomUUID().slice(0, 8)}${result.outputExt}`);
      writeFileSync(output, result.content, "utf-8");
      return {
        content: [{ type: "text", text: `Extracted document text: ${output}\nRead this file with offset/limit or search it as needed.` }],
        details: { path: output },
      };
    },
  };
}
