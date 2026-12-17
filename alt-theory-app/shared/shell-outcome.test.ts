import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyShellFailure, isShellToolName } from "./shell-outcome.js";

test("isShellToolName recognizes bash, powershell, shell, and case variants", () => {
  assert.equal(isShellToolName("bash"), true);
  assert.equal(isShellToolName("powershell"), true);
  assert.equal(isShellToolName("Bash"), true);
  assert.equal(isShellToolName("shell_command"), true);
  assert.equal(isShellToolName("read"), false);
  assert.equal(isShellToolName(undefined), false);
});

test("classifyShellFailure distinguishes runtime errors, timeout, abort, and pre-execution blocks", () => {
  assert.equal(classifyShellFailure("bash", false, "ok"), undefined);
  assert.equal(classifyShellFailure("read", true, "Blocked — read"), undefined);

  assert.equal(
    classifyShellFailure("bash", true, "ValueError: bad float\n\nCommand exited with code 1"),
    "failed",
  );
  assert.equal(
    classifyShellFailure("powershell", true, "Blocked — printed by script\n\nCommand exited with code 2"),
    "failed",
  );
  assert.equal(
    classifyShellFailure("bash", true, "partial output\n\nCommand timed out after 30 seconds"),
    "timeout",
  );
  assert.equal(
    classifyShellFailure(
      "bash",
      true,
      "Command timed out after 30 seconds. The shell exited with code 0 after 1 seconds, but background processes it started kept writing output until the timeout.",
    ),
    "timeout",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Command aborted"),
    "aborted",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Operation aborted"),
    "aborted",
  );

  // Security-extension & approval blocks
  assert.equal(
    classifyShellFailure("bash", true, "Smart approval denied this action: outside project"),
    "blocked",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Run command — not approved by the user"),
    "blocked",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Run command — not approved by the user (user note: move to archive instead)"),
    "blocked",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Run command — the run was stopped before the user answered"),
    "blocked",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Run command — requires user approval, and no approval dialog is available right now."),
    "blocked",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Run command — the approval timed out; the user may be away. You can try again later."),
    "blocked",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Blocked — this conversation is read-only, so commands are not available."),
    "blocked",
  );
  assert.equal(
    classifyShellFailure("bash", true, 'Blocked "rm" — this command can damage the system or erase data, so it is not allowed here.'),
    "blocked",
  );
  assert.equal(
    classifyShellFailure("bash", true, "Access to credential path denied: ~/.ssh"),
    "blocked",
  );

  // Imported / fallback error text defaults to failed (not blocked)
  assert.equal(
    classifyShellFailure("bash", true, "Traceback: something broke"),
    "failed",
  );
});
