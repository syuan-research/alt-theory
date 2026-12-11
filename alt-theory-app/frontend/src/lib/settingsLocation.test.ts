import assert from "node:assert/strict";
import test from "node:test";
import { initialSettingsPath } from "./settingsLocation.ts";

test("the legacy config URL provides the Models query before the shell mounts", () => {
  const target = new URL(initialSettingsPath("/config")!, "http://localhost");
  assert.equal(target.pathname, "/");
  assert.equal(target.searchParams.get("settings"), "models");
  assert.equal(initialSettingsPath("/"), null);
});
