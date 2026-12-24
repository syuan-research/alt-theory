import test from "node:test";
import assert from "node:assert/strict";
import { contentLink, resolveFileLink } from "./contentLinks";
import { isExternalOnlyPath } from "../../../shared/artifact-types";

test("links distinguish local pages, web addresses, and files without changing destinations", () => {
  assert.deepEqual(contentLink("https://example.com/q?a=1&b=2"), { kind: "web", address: "https://example.com/q?a=1&b=2" });
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    assert.equal(contentLink(`http://${host}:8080/code`)?.kind, "page");
  }
  assert.deepEqual(contentLink("file:///C:/work/my%20notes.md"), { kind: "file", address: "C:/work/my notes.md" });
  assert.deepEqual(contentLink("C:\\work\\notes.md"), { kind: "file", address: "C:/work/notes.md" });
  assert.equal(contentLink("javascript:alert(1)"), null);
  // Network hosts would make the OS connect and send credentials on click.
  assert.equal(contentLink("file://server/share/a.exe"), null);
  assert.equal(contentLink("//server/share/a.exe"), null);
  assert.equal(contentLink("\\\\server\\share\\a.exe"), null);
  assert.equal(contentLink("#methods")?.kind, "anchor");
  assert.equal(contentLink("file:///C:/work/notes%23one.md#methods")?.address, "C:/work/notes#one.md");
  assert.deepEqual(contentLink("alttheory-lab://session/20261221-101010__none__none?row=a%3A1"),
    { kind: "app", address: "alttheory-lab://session/20261221-101010__none__none?row=a%3A1" });
  assert.equal(contentLink("alttheory-lab:session"), null);
});

const folders = [
  { id: "primary", path: "C:/work", role: "primary" as const, managed: false, available: true },
  { id: "managed", path: "C:/work/session/workspace", role: "secondary" as const, managed: true, available: true },
];

test("chat links to Windows Office and WPS files resolve to a native drive path for external opening", () => {
  for (const ext of ["docx", "xlsx", "pptx", "wps", "et", "dps"]) {
    const link = contentLink(`/C:/work/報告%201.${ext}`);
    assert.ok(link?.kind === "file");
    const { address } = resolveFileLink(link.address, folders);
    assert.equal(address, `C:/work/報告 1.${ext}`);
    assert.ok(isExternalOnlyPath(address));
  }
});

test("file links reuse working/managed addresses and resolve relative to the shown document", () => {
  assert.deepEqual(resolveFileLink("c:/WORK/notes.md", folders).ref, { root: "working", path: "primary/notes.md" });
  assert.deepEqual(resolveFileLink("../notes.md", folders, { root: "working", path: "primary/docs/index.md" }).ref,
    { root: "working", path: "primary/notes.md" });
  assert.deepEqual(resolveFileLink("C:/work/session/workspace/output.md", folders).ref, { root: "workspace", path: "output.md" });
  assert.equal(resolveFileLink("C:/work-other/notes.md", folders).ref, null);
  assert.deepEqual(resolveFileLink("notes.md", folders).ref, { root: "working", path: "primary/notes.md" });
  assert.deepEqual(resolveFileLink("C:/work/notes.md:12", folders).ref, { root: "working", path: "primary/notes.md" });
  assert.deepEqual(resolveFileLink("other.md", folders, { root: "records", path: "summary.md" }).ref,
    { root: "records", path: "other.md" });
  assert.deepEqual(resolveFileLink("c:/work/session/records/summary.md", folders).ref, { root: "records", path: "summary.md" });
});

test("a conversation reference is its own link kind, and a closing parenthesis is not part of the row", () => {
  assert.deepEqual(contentLink("conversation:2026-a_b.c#3619b1c0:0"), { kind: "conversation", address: "conversation:2026-a_b.c#3619b1c0:0", sessionId: "2026-a_b.c", row: "3619b1c0:0" });
  assert.equal(contentLink("conversation:x"), null);
});
