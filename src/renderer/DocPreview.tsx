import { useEffect, useRef, useState } from "react";
import type { DocBuild } from "../shared/documents";

/**
 * Превью документа: те же разметка и стили, что уходят в PDF. Стили документа ограничены классом
 * .sfd, а текст в разметке уже экранирован при построении, поэтому её можно вставлять как есть.
 * Лист уменьшается, если не помещается по ширине.
 */
export function DocPreview({ build }: { build: DocBuild }) {
  const stage = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const { width, margin } = build.model.page;
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    // 1 мм = 96 / 25,4 пикселя CSS.
    const fit = () =>
      setZoom(Math.min(1, element.clientWidth / (width * 3.7795)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);
  return (
    <div className="doc-stage" ref={stage}>
      <div
        className="doc-paper"
        style={{ width: `${width}mm`, padding: `${margin}mm`, zoom }}
      >
        <style>{build.css}</style>
        <div dangerouslySetInnerHTML={{ __html: build.body }} />
      </div>
    </div>
  );
}
