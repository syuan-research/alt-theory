// Image request and response handling adapted from @howaboua/pi-codex-imagegen 0.0.17.
// Copyright (c) 2026 Igor Warzocha. See codex-image.LICENSE.
import { readStoredCredential, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { lstat, readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import { Type } from "typebox";
import { toolPath } from "./security-extension.js";

export const CODEX_IMAGE_TOOL = "imagegen";
const provider = "openai-codex";
const endpoint = "https://chatgpt.com/backend-api/codex/images";
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const maxReferenceBytes = 1024 * 1024 * 1024;
const maxResponseBytes = 64 * 1024 * 1024;
const parameters = Type.Object({
  prompt: Type.String({ description: "What to generate or change, including any desired aspect ratio." }),
  path: Type.String({ description: "Output PNG path, absolute or relative to the working folder." }),
  referenced_image_paths: Type.Optional(Type.Array(Type.String(), { maxItems: 5 })),
  transparent_background: Type.Optional(Type.Boolean()),
});

export function hasCodexImageLogin(authPath: string): boolean {
  return readStoredCredential(provider, authPath)?.type === "oauth";
}

function referenceMime(bytes: Buffer): string | undefined {
  if (bytes.subarray(0, 8).equals(pngSignature)) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  const gif = bytes.toString("ascii", 0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") return "image/gif";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
}

async function referenceImage(path: string) {
  const info = await stat(path);
  if (!info.isFile() || info.size > maxReferenceBytes) {
    throw new Error("Reference must be an image file of at most 1 GiB: " + path);
  }
  const bytes = await readFile(path);
  const mime = referenceMime(bytes);
  if (!mime) throw new Error("Reference must be a PNG, JPEG, GIF or WebP: " + path);
  return { image_url: "data:" + mime + ";base64," + bytes.toString("base64") };
}

function codexAccountId(token: string): string {
  try {
    const payload = Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8");
    const claims = JSON.parse(payload) as { "https://api.openai.com/auth"?: { chatgpt_account_id?: unknown } };
    const accountId = claims["https://api.openai.com/auth"]?.chatgpt_account_id;
    if (typeof accountId === "string" && accountId) return accountId;
  } catch {
    // An invalid credential is reported without exposing any token contents.
  }
  throw new Error("ChatGPT account identity unavailable. Reconnect ChatGPT (Codex) in Alt Theory settings.");
}

async function readResponse(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Codex Images returned an empty response.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        await reader.cancel();
        throw new Error("Codex Images returned an oversized response.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as { data?: Array<{ b64_json?: unknown }> };
}

export function createCodexImageTool(
  authPath: string,
  save: (path: string, bytes: Buffer) => Promise<void>,
): ToolDefinition<typeof parameters> {
  return {
    name: CODEX_IMAGE_TOOL,
    label: "Generate image",
    description: "Generate or edit a PNG with the user's ChatGPT Codex subscription. Use only when the user requests an image. Choose the output path using the workspace's existing file conventions. For edits, pass the specific attachment or generated image paths.",
    parameters,
    async execute(_id, args, signal, _onUpdate, ctx) {
      const output = toolPath(ctx.cwd, args.path);
      if (extname(output).toLowerCase() !== ".png") throw new Error("Choose a .png output path.");
      await lstat(output).then(() => {
        throw new Error("Output already exists. Choose a new PNG path: " + output);
      }, (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
      const requestSignal = signal ?? ctx.signal;
      requestSignal?.throwIfAborted();
      if (!hasCodexImageLogin(authPath)) throw new Error("Connect ChatGPT (Codex) in Alt Theory settings.");
      const auth = await ctx.modelRegistry.getProviderAuth(provider);
      const token = auth?.auth.apiKey;
      if (!token) throw new Error("Reconnect ChatGPT (Codex) in Alt Theory settings.");
      const accountId = codexAccountId(token);

      const references: string[] = args.referenced_image_paths ?? [];
      const images = await Promise.all(references.map(path => referenceImage(toolPath(ctx.cwd, path))));
      const operation = images.length ? "edits" : "generations";
      const response = await fetch(endpoint + "/" + operation, {
        method: "POST",
        redirect: "error",
        signal: requestSignal,
        headers: {
          Authorization: "Bearer " + token,
          "ChatGPT-Account-ID": accountId,
          originator: "codex_cli_rs",
          "User-Agent": "codex_cli_rs/0.0.0 (" + process.platform + "; " + process.arch + ")",
          version: "0.0.0",
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          prompt: args.prompt,
          model: "gpt-image-2.5",
          background: args.transparent_background ? "transparent" : "opaque",
          quality: "auto",
          size: "auto",
          ...(images.length ? { images } : {}),
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(response.status === 401 || response.status === 403
          ? "Codex Images declined this account. Check the ChatGPT (Codex) login or image access."
          : "Codex Images request failed (HTTP " + response.status + ").");
      }
      const result = await readResponse(response);
      const data = result?.data?.[0]?.b64_json;
      const bytes = typeof data === "string" ? Buffer.from(data, "base64") : Buffer.alloc(0);
      if (referenceMime(bytes) !== "image/png") throw new Error("Codex Images did not return a PNG.");
      requestSignal?.throwIfAborted();
      await save(output, bytes);
      return {
        content: [{ type: "text", text: "Saved PNG: " + output }],
        details: { path: output },
      };
    },
  };
}
