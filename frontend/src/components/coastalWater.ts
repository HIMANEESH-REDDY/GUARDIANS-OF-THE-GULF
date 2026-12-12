import type { Map as MapLibreMap, StyleImageInterface } from 'maplibre-gl';

// A seamless animated water surface. The style clips it to mapped water polygons.
// This is illustrative shading, not a measurement of sea conditions.
import type { MarineConditions } from '../data/marine';
export function installCoastalWater(map:MapLibreMap,reducedMotion:()=>boolean,marine:()=>MarineConditions|undefined = ()=>undefined,layerId='water') {
  const size=128, data=new Uint8Array(size*size*4);
  const tau=Math.PI*2;
  let last=-Infinity, frame=0;
  function paint(t:number){
    const forecast=marine();
    const strength=Math.max(.3,Math.min(1.6,(forecast?.waveHeightM ?? 1.5)/1.5));
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const u=x*tau/size,v=y*tau/size;
      const a=Math.sin(3*u+2*v+t*.7),b=Math.sin(7*u-3*v-t*1.1);
      const c=Math.sin(13*u+9*v+t*1.6),d=Math.sin(22*u-17*v-t*2.1);
      const ripple=(.52*a+.28*b+.14*c+.06*d)*strength;
      const light=Math.pow(Math.max(0,.48*a+.35*b+.17*c),5)*.65;
      const i=(y*size+x)*4;
      data[i]=Math.round(21+9*ripple+light*105);
      data[i+1]=Math.round(77+13*ripple+light*105);
      data[i+2]=Math.round(103+18*ripple+light*100);
      data[i+3]=255;
    }
  }
  paint(0);
  const image:StyleImageInterface={width:size,height:size,data,
    render(){
      if(reducedMotion())return false;
      const now=performance.now();
      if(now-last<95){map.triggerRepaint();return false;}
      last=now;frame+=.12*8/Math.max(3,Math.min(20,marine()?.wavePeriodS??8));paint(frame);map.triggerRepaint();return true;
    }
  };
  map.addImage('coastal-wave-surface',image,{pixelRatio:1});
  if(map.getLayer(layerId)){
    map.setPaintProperty(layerId,'fill-pattern','coastal-wave-surface');
    map.setPaintProperty(layerId,'fill-opacity',1);
    return true;
  }
  return false;
}
