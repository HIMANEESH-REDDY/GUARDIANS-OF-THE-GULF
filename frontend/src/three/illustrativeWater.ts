import type { BufferAttribute, PlaneGeometry } from 'three';

// Cache the stationary components of the illustrative water surface.
// The phase addition identity preserves the original displacement formula.
export function createWaterUpdater(geometry: PlaneGeometry) {
  const position=geometry.getAttribute('position') as BufferAttribute;
  const coordinates=position.array as Float32Array;
  const count=position.count;
  const sx=new Float64Array(count),cx=new Float64Array(count);
  const sy=new Float64Array(count),cy=new Float64Array(count);
  for(let i=0;i<count;i++){
    const x=position.getX(i)*.08,y=position.getY(i)*.11;
    sx[i]=Math.sin(x);cx[i]=Math.cos(x);sy[i]=Math.sin(y);cy[i]=Math.cos(y);
  }
  return (t:number)=>{
    const st=Math.sin(t),ct=Math.cos(t),sv=Math.sin(t*.8),cv=Math.cos(t*.8);
    for(let i=0;i<count;i++) coordinates[i*3+2]=.18*(sx[i]*ct+cx[i]*st)+.13*(sy[i]*cv-cy[i]*sv);
    position.needsUpdate=true;
    geometry.computeVertexNormals();
  };
}
