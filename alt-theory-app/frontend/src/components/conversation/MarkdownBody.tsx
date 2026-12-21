import { sessionArtifactUrl } from "@/api/session-files";
import { desktopFiles } from "@/lib/native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { createPortal } from "react-dom";
import { renderMarkdown } from "@/lib/markdown";
import { cn } from "@/lib/cn";
import { t } from "@/i18n";
import { useConversationContext } from "@/context/ConversationContext";
import { useApp } from "@/context/AppProvider";
import { useContentLinks } from "@/components/conversation/useContentLinks";
import { sessionLinkText, writeSessionDrag } from "@/lib/sessionDrag";
import { MermaidViewer } from "@/components/conversation/MermaidViewer";
import { ImageLightbox, type LightboxImage } from "@/components/conversation/ImageLightbox";
import { contentLink, selectionMarkdown } from "@/lib/contentLinks";
import type { FileRef } from "@/lib/fileContent";
import { renderMermaidSvg } from "@/lib/mermaidRenderer";
import { useTheme } from "@/lib/theme";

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
  onOpenLocalFile,
}: {
  text: string;
  className?: string;
  renderMermaid?: boolean;
  streaming?: boolean;
  sessionId?: string | null;
  baseFile?: FileRef;
  baseFolderPath?: string | null;
  draftPrimaryDir?: string | null;
  /** Transcript row id: this text takes reader marks (lib/markAnchoring.ts). */
  markRow?: string;
  /** Override local file link clicks (e.g. stay in Settings/Assets side editor). */
  onOpenLocalFile?: (absolutePath: string) => void;
}) {
  const conversation = useConversationContext();
  const fileSessionId = sessionId === undefined ? conversation.sessionId : sessionId;
  const links = useContentLinks(fileSessionId, baseFile, baseFolderPath, draftPrimaryDir, onOpenLocalFile);
  const { owner: fileOwner, resolve } = links;
  const app = useApp();
  const rootRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<HTMLDivElement>(null);
  const frozenFinishedRef = useRef("");
  const resolvedUrlsRef = useRef(new Map<string, string>());
  const collapsedImagesRef = useRef(new Set<string>());
  const [lightbox, setLightbox] = useState<{ images: LightboxImage[]; index: number } | null>(null);
  const [hoverPreview, setHoverPreview] = useState<{ source: string; url: string; x: number; y: number } | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const running = app.sessions
    .filter((row) => row.runStatus === "running" || row.runStatus === "awaiting-approval")
    .map((row) => row.sessionId);
  const runningKey = running.join("|");
  const seenRunning = useRef(running);
  const refreshSeen = useRef(0);

  useEffect(() => {
    const finished = seenRunning.current.some((id) => !running.includes(id));
    seenRunning.current = running;
    if (!finished) return;
    resolvedUrlsRef.current.clear();
    setRefreshToken((value) => value + 1);
  }, [runningKey]);

  useEffect(() => {
    resolvedUrlsRef.current.clear();
  }, [fileOwner, baseFile?.root, baseFile?.path, baseFolderPath]);

  useEffect(() => {
    if (!hoverPreview) return;
    const clear = () => setHoverPreview(null);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("blur", clear);
    };
  }, [hoverPreview]);

  useEffect(() => {
    setHoverPreview(null);
  }, [text, streaming]);

  const resolveImageUrl = useCallback(async (source: string): Promise<string | null> => {
    const cached = resolvedUrlsRef.current.get(source);
    if (cached) return cached;
    const local = desktopFiles();
    if (fileOwner === null && !local) return null;
    const link = contentLink(source);
    if (link?.kind !== "file") return null;
    try {
      const { link: resolved, ref } = await resolve(source, true);
      const url =
        ref && fileOwner !== null
          ? await sessionArtifactUrl(fileOwner, ref.root, ref.path)
          : local && resolved?.kind === "file" && /^(?:[a-z]:[\\/]|\/)/i.test(resolved.address)
            ? await local.artifactUrl(resolved.address)
            : null;
      if (url) resolvedUrlsRef.current.set(source, url);
      return url;
    } catch {
      return null;
    }
  }, [fileOwner, resolve]);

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
    // Auto-embed images only in finished blocks; keep the growing tail static.
    if (finished !== frozenFinishedRef.current) {
      frozenFinishedRef.current = finished;
      finishedEl.innerHTML = finished ? renderMarkdown(finished, { autoEmbedImages: true }) : "";
    }

    tailEl.innerHTML = tail ? renderMarkdown(tail, { autoEmbedImages: false }) : "";
  }, [text, streaming]);

  const sourceHtml = useMemo(
    () => (streaming ? "" : renderMarkdown(text, { autoEmbedImages: true })),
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
  const hasMermaid = renderMermaid && !streaming && sourceHtml.includes("language-mermaid");
  const mermaidTheme = useTheme(hasMermaid);

  useEffect(() => {
    if (!hasMermaid) return;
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
  }, [hasMermaid, sourceHtml, mermaidTheme]);

  const html =
    renderMermaid && diagramHtml?.source === sourceHtml
      ? diagramHtml.rendered
      : sourceHtml;
  // Stable identity prevents same-HTML renders from replacing selected DOM text.
  const innerHtml = useMemo(() => ({ __html: html }), [html]);

  useEffect(() => {
    const host = rootRef.current;
    if (!host) return;
    if (refreshSeen.current !== refreshToken) {
      refreshSeen.current = refreshToken;
      for (const img of host.querySelectorAll<HTMLImageElement>("img[data-image-source]")) {
        if (contentLink(img.dataset.imageSource ?? "")?.kind !== "file") continue;
        delete img.dataset.imageResolved;
        delete img.dataset.imageBound;
        const card = img.closest<HTMLElement>(".md-inline-image-card");
        if (card) card.hidden = false;
      }
    }
    const markTallIfNeeded = (img: HTMLImageElement) => {
      const frame = img.closest<HTMLElement>(".md-inline-image-frame");
      if (!frame || img.naturalWidth <= 0) return;
      if (img.naturalHeight / img.naturalWidth > 2.2) {
        frame.classList.add("is-tall");
        frame.querySelector<HTMLElement>(".md-tall-badge")?.removeAttribute("hidden");
      }
    };
    const bindImageEvents = (img: HTMLImageElement) => {
      if (img.dataset.imageBound) return;
      img.dataset.imageBound = "true";
      if (img.complete && img.naturalWidth > 0) {
        markTallIfNeeded(img);
      } else {
        img.addEventListener("load", () => markTallIfNeeded(img), { once: true });
        img.addEventListener("error", () => {
          const card = img.closest<HTMLElement>(".md-inline-image-card");
          if (card) card.hidden = true;
        }, { once: true });
      }
    };
    for (const card of host.querySelectorAll<HTMLElement>(".md-inline-image-card[data-image-source]")) {
      const src = card.dataset.imageSource;
      if (src && collapsedImagesRef.current.has(src)) {
        card.classList.add("is-collapsed");
        const btn = card.querySelector<HTMLButtonElement>("[data-inline-image-toggle]");
        if (btn) btn.textContent = t("Show image");
      }
    }
    for (const img of host.querySelectorAll<HTMLImageElement>("img[data-image-source]:not([data-image-resolved])")) {
      const source = img.dataset.imageSource!;
      bindImageEvents(img);
      const link = contentLink(source);
      if (link?.kind !== "file") {
        img.dataset.imageResolved = "true";
        continue;
      }
      img.dataset.imageResolved = "true";
      void resolveImageUrl(source).then((url) => {
        if (url && img.isConnected) {
          img.src = url;
        } else if (!url && img.isConnected) {
          const card = img.closest<HTMLElement>(".md-inline-image-card");
          if (card) card.hidden = true;
        }
      });
    }
  }, [text, html, streaming, resolveImageUrl, refreshToken]);

  const openLightboxFor = (clickedImg: HTMLImageElement | null, fallbackSource?: string | null) => {
    const host = rootRef.current;
    if (!host) return;
    const imgs = [...host.querySelectorAll<HTMLImageElement>(".markdown-image img, .md-inline-image-frame img")]
      .filter((img) => Boolean(img.getAttribute("src")) && !img.closest("[hidden], .is-collapsed"));
    const items: LightboxImage[] = imgs.map((img) => ({
      source: img.dataset.imageSource || img.getAttribute("src") || "",
      url: img.currentSrc || img.src,
      alt: img.alt || "",
    }));
    const idx = clickedImg
      ? imgs.indexOf(clickedImg)
      : fallbackSource
        ? items.findIndex((item) => item.source === fallbackSource)
        : -1;
    if (idx >= 0 && items.length > 0) {
      setLightbox({ images: items, index: idx });
    }
  };

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    setHoverPreview(null);
    const target = event.target as Element;
    const toggleBtn = target.closest<HTMLButtonElement>("[data-inline-image-toggle]");
    if (toggleBtn) {
      event.preventDefault();
      const card = toggleBtn.closest<HTMLElement>(".md-inline-image-card");
      if (card) {
        const collapsed = card.classList.toggle("is-collapsed");
        const src = card.dataset.imageSource;
        if (src) {
          if (collapsed) collapsedImagesRef.current.add(src);
          else collapsedImagesRef.current.delete(src);
        }
        toggleBtn.textContent = collapsed ? t("Show image") : t("Hide image");
      }
      return;
    }
    const lightboxTrigger = target.closest<HTMLElement>("[data-lightbox-trigger]");
    if (lightboxTrigger) {
      event.preventDefault();
      const img = lightboxTrigger.querySelector<HTMLImageElement>("img");
      openLightboxFor(img, lightboxTrigger.dataset.imageSource);
      return;
    }
    const mdImg = target.closest<HTMLImageElement>(".markdown-image img");
    if (mdImg && mdImg.getAttribute("src")) {
      event.preventDefault();
      openLightboxFor(mdImg, mdImg.dataset.imageSource);
      return;
    }
    const anchor = target.closest<HTMLAnchorElement>("a[href]");
    const href = anchor?.getAttribute("href");
    if (href && contentLink(href)?.kind !== "anchor") {
      event.preventDefault();
      if (anchor?.hasAttribute("data-image-open")) links.openImage(href);
      else links.open(href);
      return;
    }
    const figure = target.closest<HTMLElement>(".mermaid-figure");
    if (figure && !target.closest(".mermaid-open")) {
      return;
    }
    onMermaidToggle(event);
  };
  const onMouseOver = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[data-hover-image-source]");
    if (!anchor) return;
    const source = anchor.dataset.hoverImageSource;
    if (!source) return;
    const rect = anchor.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 220, Math.max(12, rect.left));
    const y = rect.bottom + 8 + 160 > window.innerHeight ? Math.max(12, rect.top - 168) : rect.bottom + 8;
    void resolveImageUrl(source).then((url) => {
      if (url && anchor.matches(":hover")) {
        setHoverPreview({ source, url, x, y });
      }
    });
  };
  const onMouseOut = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[data-hover-image-source]");
    if (!anchor) return;
    const related = event.relatedTarget as Node | null;
    if (related && anchor.contains(related)) return;
    setHoverPreview((prev) => (prev?.source === anchor.dataset.hoverImageSource ? null : prev));
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const trigger = (event.target as Element).closest<HTMLElement>("[data-lightbox-trigger]");
    if (!trigger) return;
    event.preventDefault();
    openLightboxFor(trigger.querySelector<HTMLImageElement>("img"), trigger.dataset.imageSource);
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

  const hoverPortal = hoverPreview
    ? createPortal(
        <div
          className="md-hover-image-preview"
          style={{ left: hoverPreview.x, top: hoverPreview.y }}
          aria-hidden="true"
        >
          <img src={hoverPreview.url} alt="" />
        </div>,
        document.body,
      )
    : null;

  const lightboxPortal = lightbox ? (
    <ImageLightbox
      images={lightbox.images}
      initialIndex={lightbox.index}
      onClose={() => setLightbox(null)}
      onOpenInPane={(source) => links.openImage(source)}
      onOpenDefault={(source) => links.openDefault(source)}
    />
  ) : null;

  if (streaming) {
    return (
      <>
        <div ref={rootRef} className={cn("markdown-body", className)} onClick={onClick} onAuxClick={onAuxClick} onContextMenu={onContextMenu} onCopy={onCopy} onDragStart={onDragStart} onMouseOver={onMouseOver} onMouseOut={onMouseOut} onKeyDown={onKeyDown}>
          <div ref={finishedRef} className="md-stream-finished" />
          <div ref={tailRef} className="md-stream-tail" />
          {links.menu}
        </div>
        {hoverPortal}
        {lightboxPortal}
      </>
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
      onMouseOver={onMouseOver}
      onMouseOut={onMouseOut}
      onKeyDown={onKeyDown}
      dangerouslySetInnerHTML={innerHtml}
    />
    {links.menu}
    {hoverPortal}
    {lightboxPortal}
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
