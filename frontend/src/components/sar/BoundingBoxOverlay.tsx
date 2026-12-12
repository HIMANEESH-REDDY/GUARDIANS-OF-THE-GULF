import type { SarDetection } from '../../types';

interface BoundingBoxOverlayProps {
  width: number;
  height: number;
  detections: SarDetection[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function BoundingBoxOverlay({
  width,
  height,
  detections,
  selectedId,
  onSelect,
}: BoundingBoxOverlayProps) {
  if (detections.length === 0 || width <= 0 || height <= 0) return null;

  return (
    <svg
      className="os-bbox-svg"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`SAR vessel detection overlay with ${detections.length} detections`}
    >
      {detections.map((det) => {
        const isSelected = det.id === selectedId;
        const x = det.bbox.unit === 'normalized' ? det.bbox.x * width : det.bbox.x;
        const y = det.bbox.unit === 'normalized' ? det.bbox.y * height : det.bbox.y;
        const w = det.bbox.unit === 'normalized' ? det.bbox.width * width : det.bbox.width;
        const h = det.bbox.unit === 'normalized' ? det.bbox.height * height : det.bbox.height;
        const stroke = isSelected ? '#f59e0b' : '#22d3ee';

        const labelText = `${det.id} · ${Math.round(det.confidence * 100)}%`;
        const pillWidth = Math.max(84, labelText.length * 6.8 + 12);
        const pillX = Math.max(0, Math.min(x, Math.max(0, width - pillWidth)));
        const pillY = Math.max(0, y - 18);

        return (
          <g
            key={det.id}
            className={`os-bbox-group ${isSelected ? 'is-selected' : ''}`}
            onClick={() => onSelect(det.id)}
            style={{ cursor: 'pointer' }}
          >
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              fill={isSelected ? 'rgba(245, 158, 11, 0.16)' : 'rgba(34, 211, 238, 0.1)'}
              stroke={stroke}
              strokeWidth={isSelected ? 3 : 2}
              rx={3}
            />
            <rect
              x={pillX}
              y={pillY}
              width={pillWidth}
              height={17}
              rx={3}
              fill={isSelected ? '#f59e0b' : '#0f172a'}
              fillOpacity={0.9}
              stroke={stroke}
              strokeWidth={1}
            />
            <text
              x={pillX + 6}
              y={pillY + 12}
              fill={isSelected ? '#090d16' : '#e2e8f0'}
              fontSize="10.5"
              fontWeight="700"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
            >
              {labelText}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
