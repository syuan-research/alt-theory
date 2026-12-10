import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { isLoopbackWebUrl } = createRequire(import.meta.url)("../../electron/loopback-url.cjs");

test("desktop navigation recognizes parsed HTTP(S) loopback hosts", () => {
  for (const url of ["http://127.0.0.1:8000", "https://localhost:8080/a", "http://[::1]:9000/"]) {
    assert.equal(isLoopbackWebUrl(url), true, url);
  }
  for (const url of ["https://localhost.example.test/", "https://example.test/", "file:///localhost", "not a URL"]) {
    assert.equal(isLoopbackWebUrl(url), false, url);
  }
});
