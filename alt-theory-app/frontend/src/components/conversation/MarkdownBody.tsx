import { listWorkingFolders, sessionArtifactUrl } from "@/api/session-files";
import { resolveFileLink } from "@/lib/contentLinks";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { renderMarkdown } from "@/lib/markdown";
import { cn } from "@/lib/cn";
import { t } from "@/i18n";
import { useConversationContext } from "@/context/ConversationContext";
import { useContentLinks } from "@/components/conversation/useContentLinks";
import { sessionLinkText, writeSessionDrag } from "@/lib/sessionDrag";
import { MermaidViewer } from "@/components/conversation/MermaidViewer";
import { contentLink, selectionMarkdown } from "@/lib/contentLinks";
import type { FileRef } from "@/lib/fileContent";
import { renderMermaidSvg, type MermaidTheme } from "@/lib/mermaidRenderer";

function currentMermaidTheme(): MermaidTheme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

/**
 * Split on blank lines: prefix is treated as finished blocks; suffix is still
 * growing. Finished prefix must not be DOM-replaced on every token — that is
 * what made already-stable lines in the *current* reply flash (including when
 * those lines sat in the viewport while later parts updated off-screen).
 */
function splitFinishedAndTail(text: string): { finished: string; tail: string } {
  const cut = text.lastIndexOf("\n\n");
  if (cut < 0) return { finished: "", tail: text };
  return { finished: text.slice(0, cut + 2), tail: text.slice(cut + 2) };
}

/**
 * Rendered markdown, with ```mermaid fences drawn as diagrams (alpha.3).
 *
 * Streaming: freeze HTML for blank-line-finished blocks; only re-parse the
 * growing tail. Final (non-streaming) messages still render as one document
 * so mermaid and full structure match the settled text.
 */
export function MarkdownBody({
  text,
  className,
  renderMermaid = true,
  streaming = false,
  sessionId,
  baseFile,
  baseFolderPath,
  draftPrimaryDir,
  markRow,
}: {
  text: string;
  className?: string;
  renderMermaid?: boolean;
  streaming?: boolean;
  sessionId?: string | null;
  baseFile?: FileRef;
  baseFolderPath?: string | null;
  draftPrimaryDir?: string | null;
  /** Transcript row id: this text takes reader marks (lib/marks.ts). */
  markRow?: string;
}) {
  const conversation = useConversationContext();
  const fileSessionId = sessionId === undefined ? conversation.sessionId : sessionId;
  const links = useContentLinks(fileSessionId, baseFile, baseFolderPath, draftPrimaryDir);
  const fileOwner = useMemo(() => fileSessionId ??
    (draftPrimaryDir !== undefined ? { primaryDir: draftPrimaryDir } : null), [fileSessionId, draftPrimaryDir]);
  const imageFolders = useMemo(() => {
    let pending: ReturnType<typeof listWorkingFolders> | undefined;
    return () => fileOwner !== null ? (pending ??= listWorkingFolders(fileOwner)) : Promise.resolve(null);
  }, [fileOwner]);
  const rootRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<HTMLDivElement>(null);
  const frozenFinishedRef = useRef("");

  useLayoutEffect(() => {
    if (!streaming) {
      frozenFinishedRef.current = "";
      return;
    }
    const finishedEl = finishedRef.current;
    const tailEl = tailRef.current;
    if (!finishedEl || !tailEl) return;

    const { finished, tail } = splitFinishedAndTail(text);

    // Only when a new finished block appears do we touch the frozen region.
    if (finished !== frozenFinishedRef.current) {
      frozenFinishedRef.current = finished;
      finishedEl.innerHTML = finished ? renderMarkdown(finished) : "";
    }

    tailEl.innerHTML = tail ? renderMarkdown(tail) : "";
  }, [text, streaming]);

  const sourceHtml = useMemo(
    () => (streaming ? "" : renderMarkdown(text)),
    [text, streaming],
  );

  const [diagramHtml, setDiagramHtml] = useState<{
    source: string;
    rendered: string;
  } | null>(null);
  const [viewerDiagram, setViewerDiagram] = useState<{
    source: string;
    svg: string;
  } | null>(null);
  const [mermaidTheme, setMermaidTheme] = useState<MermaidTheme>(currentMermaidTheme);

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setMermaidTheme(currentMermaidTheme()));
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!renderMermaid || streaming) return;
    const host = document.createElement("div");
    host.innerHTML = sourceHtml;
    const blocks = host.querySelectorAll<HTMLElement>("code.language-mermaid");
    if (blocks.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const block of blocks) {
        if (cancelled) return;
        const source = block.textContent ?? "";
        const target = block.parentElement ?? block;
        try {
          const svg = await renderMermaidSvg(source, mermaidTheme);
          if (cancelled) return;
          const figure = document.createElement("div");
          figure.className = "mermaid-figure";
          figure.innerHTML = svg;
          // Diagram + fenced source in one block. Open and source are explicit
          // controls so selecting text inside the diagram keeps working.
          const wrap = document.createElement("div");
          wrap.className = "mermaid-block";
          const actions = document.createElement("div");
          actions.className = "mermaid-actions";
          const open = document.createElement("button");
          open.type = "button";
          open.className = "mermaid-toggle mermaid-open";
          open.textContent = t("Open diagram");
          const toggle = document.createElement("button");
          toggle.type = "button";
          toggle.className = "mermaid-toggle";
          toggle.textContent = t("Source code");
          const sourcePre = target.cloneNode(true) as HTMLElement;
          sourcePre.classList.add("mermaid-source");
          // The fenced code already contains the original text for copying.
          actions.append(open, toggle);
          wrap.append(actions, figure, sourcePre);
          target.replaceWith(wrap);
        } catch {
          // Leave the source visible — a broken diagram is still readable text.
        }
      }
      if (!cancelled) {
        setDiagramHtml({ source: sourceHtml, rendered: host.innerHTML });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [renderMermaid, sourceHtml, streaming, mermaidTheme]);

  const html =
    renderMermaid && diagramHtml?.source === sourceHtml
      ? diagramHtml.rendered
      : sourceHtml;
  // Stable identity prevents same-HTML renders from replacing selected DOM text.
  const innerHtml = useMemo(() => ({ __html: html }), [html]);

  useEffect(() => {
    const host = rootRef.current;
    if (!host || fileOwner === null) return;
    for (const img of host.querySelectorAll<HTMLImageElement>("img[data-image-source]:not([data-image-resolved])")) {
      const source = img.dataset.imageSource!;
      const link = contentLink(source);
      if (link?.kind !== "file") continue;
      img.dataset.imageResolved = "true";
      void imageFolders().then(async response => {
        if (!response) return;
        const folders = [...response.folders];
        if (response.workspacePath && !folders.some(folder => folder.managed)) folders.push({ id: "managed", path: response.workspacePath, role: "secondary", managed: true, available: true });
        const { ref } = resolveFileLink(link.address, folders, baseFile, baseFolderPath);
        if (!ref) return;
        const url = await sessionArtifactUrl(fileOwner, ref.root, ref.path);
        if (img.isConnected) img.src = url;
      }).catch(() => { /* The caption and open action remain usable on load failure. */ });
    }
  }, [text, html, streaming, fileOwner, imageFolders, baseFile?.root, baseFile?.path, baseFolderPath]);

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
    const href = anchor?.getAttribute("href");
    if (href && contentLink(href)?.kind !== "anchor") {
      event.preventDefault();
      if (anchor?.hasAttribute("data-image-open")) links.openImage(href);
      else links.open(href);
      return;
    }
    const figure = (event.target as Element).closest<HTMLElement>(".mermaid-figure");
    if (figure && !(event.target as Element).closest(".mermaid-open")) {
      return;
    }
    onMermaidToggle(event);
  };
  // A middle click would open a file link as a window of the app's own address.
  const onAuxClick = (event: MouseEvent<HTMLDivElement>) => {
    const href = (event.target as Element).closest<HTMLAnchorElement>("a[href]")?.getAttribute("href");
    const kind = href ? contentLink(href)?.kind : undefined;
    if (event.button !== 1 || !href || kind === "web" || kind === "page") return;
    event.preventDefault();
    if (kind === "file") links.open(href);
  };
  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
    const href = anchor?.getAttribute("href");
    if (href) links.context(event, href);
  };
  const onDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
    const href = anchor?.getAttribute("href");
    const link = href ? contentLink(href) : null;
    if (anchor && link?.kind === "conversation") {
      writeSessionDrag(event.dataTransfer, link.sessionId, sessionLinkText(link.sessionId, anchor.textContent ?? undefined, link.row));
    }
  };
  const onCopy = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!event.currentTarget.contains(range.commonAncestorContainer)) return;
    const fragment = range.cloneContents();
    const ancestor = range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    const enclosingLink = ancestor?.closest<HTMLAnchorElement>("a[href]");
    if (!fragment.querySelector("a[href]") && !enclosingLink) return;
    const host = document.createElement("div");
    if (enclosingLink) {
      const anchor = document.createElement("a");
      anchor.setAttribute("href", enclosingLink.getAttribute("href")!);
      anchor.append(fragment);
      host.append(anchor);
    } else host.append(fragment);
    event.preventDefault();
    event.clipboardData.setData("text/plain", selectionMarkdown(host).trimEnd());
    event.clipboardData.setData("text/html", host.innerHTML);
  };

  if (streaming) {
    return (
      <div ref={rootRef} className={cn("markdown-body", className)} onClick={onClick} onAuxClick={onAuxClick} onContextMenu={onContextMenu} onCopy={onCopy} onDragStart={onDragStart}>
        <div ref={finishedRef} className="md-stream-finished" />
        <div ref={tailRef} className="md-stream-tail" />
        {links.menu}
      </div>
    );
  }

  function onMermaidToggle(event: MouseEvent<HTMLDivElement>) {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      ".mermaid-toggle",
    );
    if (!button) return;
    const block = button.closest(".mermaid-block");
    if (!block) return;
    if (button.classList.contains("mermaid-open")) {
      const figure = block.querySelector<HTMLElement>(".mermaid-figure");
      const source = block.querySelector<HTMLElement>(".mermaid-source")?.textContent ?? "";
      if (figure) setViewerDiagram({ source, svg: figure.innerHTML });
      return;
    }
    const showingSource = block.classList.toggle("show-source");
    button.textContent = showingSource ? t("Rendered") : t("Source code");
  }

  return (<>
    <div
      ref={rootRef}
      className={cn("markdown-body", className)}
      data-mark-row={markRow}
      onClick={onClick}
      onAuxClick={onAuxClick}
      onContextMenu={onContextMenu}
      onCopy={onCopy}
      onDragStart={onDragStart}
      dangerouslySetInnerHTML={innerHtml}
    />
    {links.menu}
    {viewerDiagram ? (
      <MermaidViewer
        svg={viewerDiagram.svg}
        source={viewerDiagram.source}
        theme={mermaidTheme}
        onClose={() => setViewerDiagram(null)}
      />
    ) : null}
  </>);
}
