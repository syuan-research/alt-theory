import { basename, dirname, resolve, sep } from "path";

export interface OfferedSkill {
  name: string;
  path: string;
  sha256?: string | null;
  source?: string | null;
}

export interface InvokedSkill {
  name: string;
  path: string | null;
}

export interface ReadSkill {
  name: string;
  path: string | null;
  files: string[];
  evidence: "explicit" | "read";
}

export function invokedSkillNamesFromPrompt(text: string): string[] {
  const match = text.match(/^\s*\/skill:([^\s]+)/);
  return match ? [match[1]] : [];
}

function normalizePath(path: string): string {
  const resolved = resolve(path);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function skillRootPath(skillPath: string): string | null {
  return basename(skillPath) === "SKILL.md" ? dirname(skillPath) : null;
}

function matchesSkillPath(skillPath: string, targetPath: string): boolean {
  const target = normalizePath(targetPath);
  const file = normalizePath(skillPath);
  if (target === file) return true;
  const root = skillRootPath(skillPath);
  if (!root) return false;
  const normalizedRoot = normalizePath(root);
  return target.startsWith(normalizedRoot + sep);
}

function toolReadPath(argumentsValue: unknown): string | null {
  let args = argumentsValue;
  if (typeof argumentsValue === "string") {
    const raw = argumentsValue;
    try {
      args = JSON.parse(raw);
    } catch {
      return raw.trim() || null;
    }
  }
  if (!args || typeof args !== "object") return null;
  const record = args as Record<string, unknown>;
  for (const key of ["path", "file_path", "filePath", "file"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

/** Provided, explicitly invoked, and actually read Skills for one run. */
export function collectRunSkillUsage(
  entries: Array<{ type?: string; message?: unknown }>,
  offered: OfferedSkill[],
  promptText: string,
  cwd: string,
): { offered: OfferedSkill[]; invoked: InvokedSkill[]; read: ReadSkill[] } {
  const offeredSnapshot = offered.map((skill) => ({ ...skill }));
  const invoked: InvokedSkill[] = invokedSkillNamesFromPrompt(promptText).map((name) => ({
    name,
    path: offeredSnapshot.find((skill) => skill.name === name)?.path ?? null,
  }));
  const readByName = new Map<string, ReadSkill>();
  const addRead = (skill: OfferedSkill, file: string, evidence: "explicit" | "read") => {
    const existing = readByName.get(skill.name);
    if (!existing) {
      readByName.set(skill.name, { name: skill.name, path: skill.path, files: [file], evidence });
      return;
    }
    if (!existing.files.includes(file)) existing.files.push(file);
    if (evidence === "explicit") existing.evidence = "explicit";
  };
  for (const invokedSkill of invoked) {
    const match = offeredSnapshot.find((skill) => skill.name === invokedSkill.name);
    if (match) addRead(match, match.path, "explicit");
  }
  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const message = entry.message as { role?: string; content?: unknown } | undefined;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (!block || typeof block !== "object") continue;
      const call = block as { type?: string; name?: string; arguments?: unknown };
      if (call.type !== "toolCall" || call.name !== "read") continue;
      const rawPath = toolReadPath(call.arguments);
      if (!rawPath) continue;
      const target = resolve(cwd, rawPath);
      for (const skill of offeredSnapshot) {
        if (matchesSkillPath(skill.path, target)) addRead(skill, target, "read");
      }
    }
  }
  return { offered: offeredSnapshot, invoked, read: [...readByName.values()] };
}

export function parseOfferedSkillsFromSystemPrompt(text: string): OfferedSkill[] {
  const skills: OfferedSkill[] = [];
  const skillsBlock = text.match(/<available_skills>([\s\S]*?)<\/available_skills>/)?.[1] ?? "";
  const skillRegex = /<skill>\s*<name>([\s\S]*?)<\/name>[\s\S]*?<location>([\s\S]*?)<\/location>\s*<\/skill>/g;
  const decode = (value: string) => value
    .replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"').replaceAll("&apos;", "'");
  for (const match of skillsBlock.matchAll(skillRegex)) {
    const name = decode(match[1].trim());
    const path = decode(match[2].trim());
    if (name && path) skills.push({ name, path, sha256: null, source: null });
  }
  return skills;
}
