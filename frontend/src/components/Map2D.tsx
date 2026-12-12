import { useEffect, useRef, useState } from 'react';
import { getEarthCanvas, lonLatToXY, REGION_LABELS } from '../geo';
import type { DisplayVessel } from '../types';

/** 2D equirectangular fallback map (also used automatically if WebGL fails). */
export default function Map2D({
  vessels,
  selectedId,
  onSelect,
}: {
  vessels: DisplayVessel[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [imagery, setImagery] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => setImagery(image);
    image.src = import.meta.env.BASE_URL + 'visuals/earth-4096.jpg';
    return () => { image.onload = null; };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement!;
    const draw = () => {
    const w = parent.clientWidth || 800;
    const h = Math.max(240, Math.min(parent.clientHeight || 450, (w / 2)));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.drawImage(imagery ?? getEarthCanvas(), 0, 0, w, h);
    ctx.fillStyle = 'rgba(4,16,28,0.13)';
    ctx.fillRect(0,0,w,h);
    ctx.strokeStyle = 'rgba(200,230,242,0.14)';
    ctx.lineWidth = 0.6;
    for (let lon=-180;lon<=180;lon+=30) {
      const [x]=lonLatToXY(lon,0,w,h);ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();
    }
    for (let lat=-60;lat<=60;lat+=30) {
      const [,y]=lonLatToXY(0,lat,w,h);ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();
    }
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(220,242,248,0.8)';
    ctx.textAlign = 'center';
    for (const r of REGION_LABELS) {
      const [x, y] = lonLatToXY(r.lon, r.lat, w, h);
      ctx.fillText(r.name, x, y);
    }
    for (const v of vessels) {
      const [x, y] = lonLatToXY(v.longitude, v.latitude, w, h);
      const sel = v.obs.id === selectedId;
      ctx.beginPath();
      ctx.arc(x, y, sel ? 8 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = sel ? '#ffb84d' : '#7fd4d9';
      ctx.fill();
      ctx.strokeStyle = 'rgba(2,10,20,0.9)';
      ctx.stroke();
      if (sel) {
        ctx.fillStyle = '#fff';
        ctx.fillText(v.obs.name ?? v.obs.id, Math.min(Math.max(x, 60), w - 60), y - 12);
      }
    }
    canvas.dataset.w = String(w);
    canvas.dataset.h = String(h);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [vessels, selectedId, imagery]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const w = Number(canvas.dataset.w || rect.width);
    const h = Number(canvas.dataset.h || rect.height);
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let best: string | null = null;
    let bestD = 18;
    for (const v of vessels) {
      const [x, y] = lonLatToXY(v.longitude, v.latitude, w, h);
      const d = Math.hypot(mx - x, my - y);
      if (d < bestD) {
        bestD = d;
        best = v.obs.id;
      }
    }
    onSelect(best);
  };

  return (
    <div className="map2d-wrap">
      <canvas ref={canvasRef} onClick={handleClick} className="map2d" role="img" aria-label="2D fallback map with vessel positions" />
      <p className="map2d-note">{imagery ? 'NASA Earth Observatory · Blue Marble' : 'Illustrative offline basemap'} — same observations, no 3D water. Click a marker to select.</p>
    </div>
  );
}
