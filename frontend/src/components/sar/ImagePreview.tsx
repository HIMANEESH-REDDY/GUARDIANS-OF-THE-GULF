import { useEffect, useState } from 'react';
import type { SarDetection } from '../../types';
import { BoundingBoxOverlay } from './BoundingBoxOverlay';

interface ImagePreviewProps {
  imageUrl: string;
  annotatedImageUrl?: string;
  alt: string;
  naturalWidth?: number;
  naturalHeight?: number;
  detections?: SarDetection[];
  selectedDetectionId?: string | null;
  onSelectDetection?: (id: string) => void;
  showBoxes: boolean;
  onToggleBoxes: (show: boolean) => void;
  isDemo?: boolean;
}

export function ImagePreview({
  imageUrl,
  annotatedImageUrl,
  alt,
  naturalWidth = 640,
  naturalHeight = 420,
  detections = [],
  selectedDetectionId = null,
  onSelectDetection,
  showBoxes,
  onToggleBoxes,
  isDemo = false,
}: ImagePreviewProps) {
  const [imgDims, setImgDims] = useState<{ w: number; h: number }>({
    w: naturalWidth,
    h: naturalHeight,
  });
  const [tiffNotice, setTiffNotice] = useState(false);

  const displayUrl = showBoxes && annotatedImageUrl ? annotatedImageUrl : imageUrl;
  const w = imgDims.w || naturalWidth;
  const h = imgDims.h || naturalHeight;

  useEffect(() => {
    setTiffNotice(false);
  }, [displayUrl]);

  return (
    <div className="os-sar-viewer">
      <div className="os-sar-viewer-bar">
        <span className="os-viewer-dim">
          {w} × {h} px {isDemo ? '· DEMO SCENE' : ''}
        </span>
        {detections.length > 0 && (
          <label className="os-check-inline">
            <input
              type="checkbox"
              checked={showBoxes}
              onChange={(e) => onToggleBoxes(e.target.checked)}
            />
            Show detection overlays ({detections.length})
          </label>
        )}
      </div>

      <div className="os-sar-canvas-wrap">
        {tiffNotice ? (
          <div className="os-tiff-fallback">
            <strong>Browser preview unavailable for raw TIFF encoding</strong>
            <p>
              Most browsers do not natively decode uncompressed 16-bit GeoTIFF pixels inside &lt;img&gt;.
              The file is still validated and ready to submit to the SAR backend for server-side decoding.
            </p>
          </div>
        ) : (
          <div className="os-sar-stage" style={{ aspectRatio: `${w} / ${h}` }}>
            <img
              src={displayUrl}
              alt={alt}
              className="os-sar-img"
              onLoad={(e) => {
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setImgDims({ w: el.naturalWidth, h: el.naturalHeight });
                }
                setTiffNotice(false);
              }}
              onError={() => {
                setTiffNotice(true);
              }}
            />
            {showBoxes && !annotatedImageUrl && detections.length > 0 && onSelectDetection ? (
              <BoundingBoxOverlay
                width={w}
                height={h}
                detections={detections}
                selectedId={selectedDetectionId}
                onSelect={onSelectDetection}
              />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
