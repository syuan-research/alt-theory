import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "@/i18n";

export interface LightboxImage {
  source: string;
  url: string;
  alt: string;
}

type ViewMode = "fit" | "scroll" | "zoom";

const TALL_RATIO = 1.8;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

export function ImageLightbox({
  images,
  initialIndex,
  onClose,
  onOpenInPane,
  onOpenDefault,
}: {
  images: LightboxImage[];
  initialIndex: number;
  onClose: () => void;
  onOpenInPane: (source: string) => void;
  onOpenDefault: (source: string) => void;
}) {
  const [index, setIndex] = useState(() => Math.max(0, Math.min(images.length - 1, initialIndex)));
  const current = images[index];
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [mode, setMode] = useState<ViewMode>("fit");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const suppressStageClickRef = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus();
    };
  }, []);

  const isTall = Boolean(natural && natural.w > 0 && natural.h / natural.w > TALL_RATIO);

  const currentDisplayedZoom = useCallback((): number => {
    if (mode === "zoom") return zoom;
    const img = imgRef.current;
    if (img && img.naturalWidth > 0 && img.clientWidth > 0) {
      return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, img.clientWidth / img.naturalWidth));
    }
    return 1;
  }, [mode, zoom]);

  const applyZoomDelta = useCallback((factor: number) => {
    const base = currentDisplayedZoom();
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(base * factor * 100) / 100));
    setMode("zoom");
    setZoom(next);
  }, [currentDisplayedZoom]);

  const resetForImage = useCallback((w: number, h: number) => {
    setNatural({ w, h });
    setPan({ x: 0, y: 0 });
    setZoom(1);
    if (w > 0 && h / w > TALL_RATIO) {
      setMode("scroll");
      if (stageRef.current) stageRef.current.scrollTop = 0;
    } else {
      setMode("fit");
    }
  }, []);

  useEffect(() => {
    setNatural(null);
    setPan({ x: 0, y: 0 });
    setZoom(1);
    setMode("fit");
  }, [index]);

  const prev = useCallback(() => setIndex((i) => (i > 0 ? i - 1 : images.length - 1)), [images.length]);
  const next = useCallback(() => setIndex((i) => (i < images.length - 1 ? i + 1 : 0)), [images.length]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft" && images.length > 1) {
        event.preventDefault();
        prev();
      } else if (event.key === "ArrowRight" && images.length > 1) {
        event.preventDefault();
        next();
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        applyZoomDelta(1.2);
      } else if (event.key === "-") {
        event.preventDefault();
        applyZoomDelta(1 / 1.2);
      } else if (event.key === "0") {
        event.preventDefault();
        setPan({ x: 0, y: 0 });
        setZoom(1);
        setMode(isTall ? "scroll" : "fit");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, prev, next, images.length, isTall, applyZoomDelta]);

  // Non-passive wheel handler so Ctrl/Meta+wheel (or wheel in fit/zoom mode) can preventDefault cleanly.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      if (mode === "scroll" && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      applyZoomDelta(event.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [mode, applyZoomDelta]);

  if (!current) return null;

  const displayName = current.alt || current.source.split(/[\\/]/).pop() || current.source;

  const toggleDoubleClick = () => {
    if (mode === "zoom") {
      setPan({ x: 0, y: 0 });
      setZoom(1);
      setMode(isTall ? "scroll" : "fit");
    } else {
      setPan({ x: 0, y: 0 });
      setZoom(1);
      setMode("zoom");
    }
  };

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="image-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={displayName}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="image-lightbox-bar">
        <span className="image-lightbox-title" title={current.source}>
          {displayName}
          {images.length > 1 ? ` (${index + 1}/${images.length})` : ""}
        </span>
        <div className="image-lightbox-actions">
          {images.length > 1 ? (
            <>
              <button type="button" className="image-lightbox-btn" onClick={prev} aria-label={t("Previous")} data-tip={t("Previous")}>
                <i className="ph ph-caret-left" aria-hidden="true" />
              </button>
              <button type="button" className="image-lightbox-btn" onClick={next} aria-label={t("Next")} data-tip={t("Next")}>
                <i className="ph ph-caret-right" aria-hidden="true" />
              </button>
            </>
          ) : null}
          {isTall ? (
            <button
              type="button"
              className={`image-lightbox-btn${mode === "scroll" ? " on" : ""}`}
              onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1); setMode("scroll"); }}
            >
              {t("Fit width")}
            </button>
          ) : null}
          <button
            type="button"
            className={`image-lightbox-btn${mode === "fit" ? " on" : ""}`}
            onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1); setMode("fit"); }}
          >
            {t("Fit window")}
          </button>
          <button
            type="button"
            className={`image-lightbox-btn${mode === "zoom" && zoom === 1 ? " on" : ""}`}
            onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1); setMode("zoom"); }}
          >
            100%
          </button>
          <button
            type="button"
            className="image-lightbox-btn"
            aria-label={t("Zoom out")}
            onClick={() => applyZoomDelta(1 / 1.2)}
          >
            <i className="ph ph-minus" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="image-lightbox-btn"
            aria-label={t("Zoom in")}
            onClick={() => applyZoomDelta(1.2)}
          >
            <i className="ph ph-plus" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="image-lightbox-btn"
            onClick={() => { onOpenInPane(current.source); onClose(); }}
          >
            {t("Open in right pane")}
          </button>
          <button
            type="button"
            className="image-lightbox-btn"
            onClick={() => onOpenDefault(current.source)}
          >
            {t("Open with default app")}
          </button>
          <button type="button" className="image-lightbox-btn close" onClick={onClose} aria-label={t("Close")}>
            <i className="ph ph-x" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        ref={stageRef}
        className={`image-lightbox-stage mode-${mode}`}
        onClick={(event) => {
          if (suppressStageClickRef.current) {
            suppressStageClickRef.current = false;
            return;
          }
          if (event.target === event.currentTarget) onClose();
        }}
        onPointerDown={(event) => {
          if (mode !== "zoom" || event.button !== 0) return;
          // Only pan when pointer starts on the image itself (clicking backdrop closes normally).
          if (event.target !== imgRef.current) return;
          suppressStageClickRef.current = false;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            origX: pan.x,
            origY: pan.y,
          };
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          const dx = event.clientX - drag.startX;
          const dy = event.clientY - drag.startY;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) suppressStageClickRef.current = true;
          setPan({ x: drag.origX + dx, y: drag.origY + dy });
        }}
        onPointerUp={(event) => {
          if (dragRef.current?.pointerId === event.pointerId) {
            // Pointer capture retargets the following click onto stage; suppress closing it.
            suppressStageClickRef.current = true;
            dragRef.current = null;
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
      >
        <img
          ref={imgRef}
          src={current.url}
          alt={displayName}
          className={`image-lightbox-img mode-${mode}`}
          draggable={false}
          onDoubleClick={toggleDoubleClick}
          onLoad={(event) => {
            const img = event.currentTarget;
            resetForImage(img.naturalWidth, img.naturalHeight);
          }}
          style={
            mode === "zoom"
              ? { transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }
              : undefined
          }
        />
      </div>
    </div>,
    document.body,
  );
}
