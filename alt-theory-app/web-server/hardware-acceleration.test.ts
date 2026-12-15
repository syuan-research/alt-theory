import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const require = createRequire(import.meta.url);
const { configureHardwareAcceleration } = require("../../electron/hardware-acceleration.cjs");

function profile(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "alt-gpu-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stateFile = join(dir, "electron-gpu.json");
  return {
    stateFile,
    launch() {
      let disabled = false;
      const app = Object.assign(new EventEmitter(), {
        commandLine: { hasSwitch: () => false },
        disableHardwareAcceleration: () => { disabled = true; },
      });
      const logs: string[] = [];
      const gpu = configureHardwareAcceleration({ app, stateFile, log: (line: string) => logs.push(line) });
      const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter() });
      gpu.watchWindow(window);
      return { app, gpu, window, logs, disabled };
    },
    read() {
      return JSON.parse(readFileSync(stateFile, "utf8"));
    },
  };
}

test("clean startup and the desktop setting persist independently of Electron readiness", (t) => {
  const data = profile(t);
  const first = data.launch();
  assert.equal(first.disabled, false);
  assert.deepEqual(first.gpu.getPreference(), { enabled: true, autoFallback: false });
  first.gpu.finishStartup();
  first.app.emit("before-quit");
  assert.deepEqual(data.read(), { mode: "auto" });

  const next = data.launch();
  assert.deepEqual(next.gpu.setPreference(false), { enabled: false, autoFallback: false });
  next.gpu.finishStartup();
  const software = data.launch();
  assert.equal(software.disabled, true);
  software.app.emit("child-process-gone", {}, { type: "GPU", reason: "crashed", exitCode: 1 });
  assert.deepEqual(data.read(), { mode: "disabled" });
  software.gpu.setPreference(true);
  assert.equal(data.launch().disabled, false);
});

test("closing a grey/unready window before finishStartup preserves startingPid for next-launch fallback", (t) => {
  const data = profile(t);
  const stuck = data.launch();
  stuck.window.emit("closed");
  stuck.app.emit("before-quit");
  assert.equal(data.read().startingPid, process.pid);
});

test("GPU crash persists one fallback and a software launch can retry hardware", (t) => {
  const data = profile(t);
  const first = data.launch();
  first.gpu.finishStartup();
  const crash = { type: "GPU", reason: "crashed", exitCode: -2147483645 };
  first.app.emit("child-process-gone", {}, crash);
  const fallback = data.read().fallback;
  assert.match(fallback.reason, /GPU crashed/);
  assert.ok(Date.parse(fallback.at));
  first.app.emit("child-process-gone", {}, crash);
  first.app.emit("before-quit");
  assert.deepEqual(data.read().fallback, fallback);

  const recovered = data.launch();
  assert.equal(recovered.disabled, true);
  assert.deepEqual(recovered.gpu.getPreference(), { enabled: false, autoFallback: true });
  assert.match(recovered.logs[0], /software rendering.*GPU crashed/);
  recovered.gpu.setPreference(true);
  assert.equal(data.launch().disabled, false);
});

test("an interrupted startup without a child-process event is detected on the next launch", (t) => {
  const data = profile(t);
  writeFileSync(data.stateFile, JSON.stringify({ mode: "auto", startingPid: 2_147_483_647 }));
  assert.equal(data.launch().disabled, true);
  assert.match(data.read().fallback.reason, /previous startup ended/);
});

test("only sustained startup renderer hangs set a fallback", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const data = profile(t);
  const desktop = data.launch();
  desktop.window.emit("unresponsive");
  desktop.window.emit("responsive");
  t.mock.timers.tick(15_000);
  assert.equal(desktop.gpu.getPreference().autoFallback, false);
  desktop.window.emit("unresponsive");
  t.mock.timers.tick(15_000);
  assert.match(data.read().fallback.reason, /stopped responding during startup/);
});
