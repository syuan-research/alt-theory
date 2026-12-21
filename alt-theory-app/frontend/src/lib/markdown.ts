import { t } from "@/i18n";
import { marked } from "marked";
import { contentLink, type ContentLink } from "@/lib/contentLinks";
import { isExternalOnlyPath, isImagePath } from "../../../shared/artifact-types";

marked.setOptions({
  breaks: true,
  gfm: true,
});

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fileExtensionOf(address: string): string | null {
  const clean = address.replace(/[?#].*$/, "").replace(/:\d+(?::\d+)?$/, "");
  if (!clean || /[\\/]$/.test(clean)) return null;
  const base = clean.split(/[\\/]/).pop() ?? "";
  const match = /\.([a-z][a-z0-9]{0,7})$/i.exec(base);
  if (!match) return null;
  return match[1].toUpperCase();
}

function decorateLink(node: Element, link: ContentLink): void {
  if (node.hasAttribute("data-image-open")) return;
  const label = (node.textContent ?? "").trim();
  if (link.kind === "anchor") return;
  if (link.kind === "web") {
    node.setAttribute("data-tip-title", t("Open in browser"));
    node.setAttribute("data-tip", link.address);
    node.setAttribute("data-link-badge", "↗");
    return;
  }
  if (link.kind === "app") {
    node.setAttribute("data-tip-title", t("Open in Alt Theory Lab"));
    node.setAttribute("data-tip", link.address);
    return;
  }
  if (link.kind === "page") {
    node.setAttribute("data-tip-title", t("Open in right pane"));
    node.setAttribute("data-tip", link.address);
    return;
  }
  if (link.kind === "conversation") {
    node.setAttribute("data-tip-title", t("Jump to conversation"));
    node.setAttribute("data-tip", link.sessionId);
    return;
  }
  // Local file or folder link
  const isFolder = /[\\/]$/.test(link.address.replace(/[?#].*$/, ""));
  if (isFolder) {
    node.setAttribute("data-tip-title", t("Open folder"));
    node.setAttribute("data-tip", link.address);
    if (!/[\\/]$/.test(label)) node.setAttribute("data-link-badge", "/");
    return;
  }
  const ext = fileExtensionOf(link.address);
  node.setAttribute(
    "data-tip-title",
    isExternalOnlyPath(link.address) ? t("Open with default app") : t("Open in right pane"),
  );
  node.setAttribute("data-tip", link.address);
  if (ext && !label.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) {
    node.setAttribute("data-link-badge", ext);
  }
}

function normalizeImageKey(source: string): string {
  return source.trim().replace(/[?#].*$/, "").replace(/\\/g, "/").toLowerCase();
}

function isLocalImageLink(node: Element): { href: string; address: string; label: string } | null {
  if (node.tagName !== "A" || node.hasAttribute("data-image-open")) return null;
  const href = node.getAttribute("href") || "";
  const link = contentLink(href);
  if (!link || link.kind !== "file") return null;
  if (!isImagePath(link.address)) return null;
  const label = (node.textContent ?? "").trim() || link.address.split(/[\\/]/).pop() || href;
  return { href, address: link.address, label };
}

/**
 * Decide whether a paragraph or list item is "dedicated" to presenting its
 * local image link(s) using block structure & text density (never colon-only
 * regexes). Excludes tables, code blocks, and headings.
 */
function blockIsDedicatedToImages(block: Element, imageAnchors: Element[]): boolean {
  if (imageAnchors.length === 0) return false;
  // Clone without nested lists (for <li>) so sub-bullets don't inflate parent length.
  const clone = block.cloneNode(true) as Element;
  for (const nested of clone.querySelectorAll("ul, ol, .md-auto-images")) nested.remove();
  const clonedAnchors = [...clone.querySelectorAll("a[href]")].filter((a) => isLocalImageLink(a) !== null);
  const fullText = (clone.textContent ?? "").trim();
  const lastAnchorText = clonedAnchors.at(-1)?.textContent?.trim() ?? "";
  for (const a of clonedAnchors) a.remove();
  const stripped = (clone.textContent ?? "")
    .replace(/[\s:：\-—–·•()（）[\]【】「」『』,，。.;；!！?？/\\|]+/g, "")
    .trim();
  // Dedicated if remaining prose is brief (short caption / label / standalone link),
  // OR if the image link sits near the very end of a concise line.
  if (stripped.length <= 28) return true;
  if (lastAnchorText && stripped.length <= 60) {
    const lastIdx = fullText.lastIndexOf(lastAnchorText);
    if (lastIdx >= 0) {
      const trailing = fullText
        .slice(lastIdx + lastAnchorText.length)
        .replace(/[\s()（）[\]【】「」『』,，。.;；!！?？]+/g, "");
      if (trailing.length <= 10) return true;
    }
  }
  return false;
}

function createAutoImageCard(doc: Document, info: { href: string; address: string; label: string }): HTMLElement {
  const card = doc.createElement("figure");
  card.className = "md-inline-image-card";
  card.setAttribute("data-inline-image", "true");
  card.setAttribute("data-image-source", info.href);

  const frame = doc.createElement("div");
  frame.className = "md-inline-image-frame";
  frame.setAttribute("data-lightbox-trigger", "true");
  frame.setAttribute("data-image-source", info.href);
  frame.setAttribute("data-image-alt", info.label);
  frame.setAttribute("role", "button");
  frame.setAttribute("tabindex", "0");
  frame.setAttribute("aria-label", t("Preview image"));

  const img = doc.createElement("img");
  img.setAttribute("data-image-source", info.href);
  img.setAttribute("alt", info.label);
  img.setAttribute("loading", "lazy");

  const tallBadge = doc.createElement("span");
  tallBadge.className = "md-tall-badge";
  tallBadge.setAttribute("hidden", "");
  tallBadge.textContent = t("Tall image");

  frame.append(img, tallBadge);

  const bar = doc.createElement("figcaption");
  bar.className = "md-inline-image-bar";

  const name = doc.createElement("span");
  name.className = "md-inline-image-name";
  name.textContent = info.label;

  const toggle = doc.createElement("button");
  toggle.type = "button";
  toggle.className = "md-inline-image-toggle";
  toggle.setAttribute("data-inline-image-toggle", "true");
  toggle.textContent = t("Hide image");

  bar.append(name, toggle);
  card.append(frame, bar);
  return card;
}

function injectAutoImagePreviews(root: DocumentFragment): void {
  const doc = root.ownerDocument;
  const seen = new Set<string>();
  for (const img of root.querySelectorAll(".markdown-image img[data-image-source]")) {
    const src = img.getAttribute("data-image-source");
    if (src) seen.add(normalizeImageKey(src));
  }

  const blocks = [...root.querySelectorAll("p, li")];
  for (const block of blocks) {
    if (block.closest("table, pre, code, h1, h2, h3, h4, h5, h6, .markdown-image, .md-auto-images")) continue;
    // For <p> inside <li>, let the <p> handle its own inline images; for <li> with child <p>, skip <li> to avoid double-processing.
    if (block.tagName === "LI" && block.querySelector(":scope > p")) continue;

    const anchors = [...block.querySelectorAll("a[href]")].filter((a) => {
      if (a.closest("ul, ol") !== block.closest("ul, ol")) return false;
      return isLocalImageLink(a) !== null;
    });
    if (anchors.length === 0) continue;

    if (!blockIsDedicatedToImages(block, anchors)) {
      for (const anchor of anchors) {
        const info = isLocalImageLink(anchor);
        if (info) anchor.setAttribute("data-hover-image-source", info.href);
      }
      continue;
    }

    const fresh: Array<{ href: string; address: string; label: string }> = [];
    for (const anchor of anchors) {
      const info = isLocalImageLink(anchor);
      if (!info) continue;
      const key = normalizeImageKey(info.href);
      if (seen.has(key)) {
        anchor.setAttribute("data-hover-image-source", info.href);
        continue;
      }
      seen.add(key);
      fresh.push(info);
    }
    if (fresh.length === 0) continue;

    const container = doc.createElement("div");
    container.className = fresh.length > 1 ? "md-auto-images multi" : "md-auto-images";
    for (const info of fresh) container.append(createAutoImageCard(doc, info));

    if (block.tagName === "LI") {
      const nestedList = block.querySelector(":scope > ul, :scope > ol");
      if (nestedList) block.insertBefore(container, nestedList);
      else block.append(container);
    } else {
      block.after(container);
    }
  }
}

function sanitizeRenderedHtml(html: string, autoEmbedImages = false): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("*").forEach((node) => {
    if (node.tagName === "A") {
      const href = node.getAttribute("href") || "";
      const link = contentLink(href);
      if (!link) {
        node.removeAttribute("href");
      } else {
        // Only web links may open a window; the click handler routes the rest.
        if (link.kind === "web" || link.kind === "page") node.setAttribute("target", "_blank");
        else node.removeAttribute("target");
        node.setAttribute("rel", "noreferrer noopener");
        decorateLink(node, link);
      }
      return;
    }
    for (const attr of [...node.attributes]) {
      if (/^on/i.test(attr.name) || attr.name === "style") {
        node.removeAttribute(attr.name);
      }
    }
  });
  if (autoEmbedImages) {
    injectAutoImagePreviews(template.content);
  }
  return template.innerHTML;
}

/** Escape raw HTML tokens without changing Markdown link destinations or code. */
export function renderMarkdown(text: string, options: { autoEmbedImages?: boolean } = {}): string {
  const renderer = new marked.Renderer();
  renderer.image = ({ href, text, title }) => {
    const source = escapeHtml(href);
    const remote = /^https?:\/\//i.test(href) || /^data:image\//i.test(href);
    const src = remote ? ' src="' + source + '"' : '';
    const tooltip = title ? ' title="' + escapeHtml(title) + '"' : '';
    const open = contentLink(href)
      ? ' <a data-image-open="true" href="' + source + '">' + escapeHtml(t("Open image")) + '</a>'
      : '';
    return '<span class="markdown-image">'
      + '<img data-image-source="' + source + '"' + src + ' alt="' + escapeHtml(text) + '"' + tooltip + ' loading="lazy" />'
      + '<span class="image-caption">' + escapeHtml(text) + open + '</span></span>';
  };
  renderer.html = ({ text }) => escapeHtml(text);
  const rawHtml = marked.parse(text, { renderer }) as string;
  return sanitizeRenderedHtml(rawHtml, options.autoEmbedImages === true);
}
