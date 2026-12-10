import { useEffect, useState, type RefObject } from "react";

type RowBucket = "" | " narrow" | " narrow tiny";

function bucketOf(width: number): RowBucket {
  if (width < 360) return " narrow tiny";
  if (width < 460) return " narrow";
  return "";
}

/** Both composers fold permission, then model labels at the same widths. */
export function useComposerRow(rowRef: RefObject<HTMLDivElement | null>) {
  const [bucket, setBucket] = useState<RowBucket>("");
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const sync = (width: number) => setBucket(bucketOf(width));
    const observer = new ResizeObserver(([entry]) => {
      if (document.body.classList.contains("resizing-pane")) return;
      sync(entry.contentRect.width);
    });
    const onResizeEnd = () => sync(row.getBoundingClientRect().width);
    observer.observe(row);
    window.addEventListener("alt-pane-resize-end", onResizeEnd);
    return () => {
      observer.disconnect();
      window.removeEventListener("alt-pane-resize-end", onResizeEnd);
    };
  }, [rowRef]);
  return `row${bucket}`;
}
