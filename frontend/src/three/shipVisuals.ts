import * as THREE from 'three';

export const SEA_RADIUS = 100.35;
export const WAVE_AMPLITUDE = {low:0.005,medium:0.012,high:0.022} as const;

/** Identical phases to the ocean vertex shader. Purely visual, never changes AIS coordinates. */
export function visualWave(x:number,y:number,z:number,t:number,amp:number):number {
  return amp*(Math.sin(x*.72+y*.21+z*.38+t*1.15)*.55
    +Math.sin(-x*.38+y*.58+z*.81-t*.87)*.30
    +Math.sin(x*1.33-y*.74+z*.19+t*1.8)*.15);
}
export function overlaps(a:{x:number;y:number;r:number},b:{x:number;y:number;r:number}):boolean {
  return (a.x-b.x)**2+(a.y-b.y)**2 < (a.r+b.r)**2;
}

let iconTexture:THREE.CanvasTexture|undefined;
export function shipIconTexture():THREE.CanvasTexture {
  if(iconTexture)return iconTexture;
  const c=document.createElement('canvas');c.width=96;c.height=128;
  const ctx=c.getContext('2d')!;
  ctx.lineJoin='round';ctx.lineCap='round';
  // Bow points up; stern flat. A top-down civilian ship pictogram, not an abstract diamond.
  ctx.beginPath();ctx.moveTo(48,5);ctx.bezierCurveTo(61,15,75,35,75,53);ctx.lineTo(75,108);
  ctx.quadraticCurveTo(75,121,63,121);ctx.lineTo(33,121);ctx.quadraticCurveTo(21,121,21,108);
  ctx.lineTo(21,53);ctx.bezierCurveTo(21,35,35,15,48,5);ctx.closePath();
  ctx.fillStyle='#f4f8fc';ctx.fill();ctx.lineWidth=9;ctx.strokeStyle='#142631';ctx.stroke();
  ctx.fillStyle='#263b49';ctx.fillRect(31,45,34,42);
  ctx.fillStyle='#a8c7d4';ctx.fillRect(33,91,30,17);
  ctx.strokeStyle='#9ab6c6';ctx.lineWidth=3;
  for(let y=51;y<85;y+=8){ctx.beginPath();ctx.moveTo(35,y);ctx.lineTo(61,y);ctx.stroke();}
  iconTexture=new THREE.CanvasTexture(c);iconTexture.colorSpace=THREE.SRGBColorSpace;
  return iconTexture;
}

