import { lstatSync } from "node:fs";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { toolPath } from "./security-extension.js";

export const MOVE_TO_TRASH_TOOL = "move_to_trash";

const moveToTrashSchema = Type.Object({
  path: Type.String({ description: "Path to the file or folder to move to the system Trash (relative or absolute)" }),
});

export function createMoveToTrashToolDefinition(
  cwd: string,
  trash: (absolutePath: string) => Promise<void>,
): ToolDefinition<typeof moveToTrashSchema, undefined> {
  return {
    name: MOVE_TO_TRASH_TOOL,
    label: MOVE_TO_TRASH_TOOL,
    description:
      "Move a file or folder to the system Trash (Recycle Bin) instead of deleting it permanently. Prefer this over shell rm when removing user files, drafts, or old output folders.",
    promptSnippet: "Move a file or folder to the system Trash",
    parameters: moveToTrashSchema,
    async execute(_toolCallId, { path: rawPath }, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Operation aborted");
      const target = toolPath(ctx?.cwd || cwd, rawPath);
      try {
        lstatSync(target);
      } catch {
        throw new Error(`Path not found: ${rawPath}`);
      }
      await trash(target);
      return {
        content: [{ type: "text", text: `Moved ${rawPath} to Trash` }],
        details: undefined,
      };
    },
  };
}
