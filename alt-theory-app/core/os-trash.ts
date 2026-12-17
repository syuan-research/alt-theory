import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Cross-platform OS Trash fallback used when running outside Electron
 * (e.g. `start:headless` or server mode). Never falls back to permanent delete.
 */
export async function osTrashItem(absPath: string): Promise<void> {
  if (!absPath || typeof absPath !== "string") {
    throw new Error("Invalid path for Trash");
  }
  if (process.platform === "win32" && (/^\\\\/.test(absPath) || /^\/\//.test(absPath))) {
    throw new Error("Network paths do not have a Recycle Bin; refusing to permanently delete.");
  }

  try {
    lstatSync(absPath);
  } catch {
    throw new Error(`Path not found: ${absPath}`);
  }

  if (process.platform === "win32") {
    const psScript = [
      "Add-Type -AssemblyName Microsoft.VisualBasic",
      "$p = $env:ALT_TRASH_TARGET",
      "$item = Get-Item -LiteralPath $p -Force",
      "if ($item.PSIsContainer) {",
      "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
      "} else {",
      "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
      "}",
    ].join("\n");
    const encoded = Buffer.from(psScript, "utf16le").toString("base64");
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      {
        env: { ...process.env, ALT_TRASH_TARGET: absPath },
        timeout: 30_000,
        windowsHide: true,
      },
    );
    return;
  }

  if (process.platform === "darwin") {
    // Use NSFileManager.trashItemAtURL (same API as Electron shell.trashItem)
    // so symlinks are trashed as links rather than dereferenced via Finder `as alias`.
    const script = [
      'ObjC.import("Foundation");',
      "function run(argv) {",
      "  var url = $.NSURL.fileURLWithPath(argv[0]);",
      "  var err = Ref();",
      "  var ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, err);",
      "  if (!ok) {",
      '    var msg = err[0] ? ObjC.unwrap(err[0].localizedDescription) : "Could not move to Trash";',
      "    throw new Error(msg);",
      "  }",
      "}",
    ].join("\n");
    await execFileAsync("osascript", ["-l", "JavaScript", "-e", script, absPath], { timeout: 30_000 });
    return;
  }

  await execFileAsync("gio", ["trash", "--", absPath], { timeout: 30_000 });
}
