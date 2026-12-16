import { t } from "@/i18n";
import { marked } from "marked";
import { contentLink, type ContentLink } from "@/lib/contentLinks";
import { isExternalOnlyPath } from "../../../shared/artifact-types";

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

function sanitizeRenderedHtml(html: string): string {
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
  return template.innerHTML;
}

/** Escape raw HTML tokens without changing Markdown link destinations or code. */
export function renderMarkdown(text: string): string {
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
  return sanitizeRenderedHtml(rawHtml);
}
