import {describe,it,expect} from 'vitest';
import {PlaneGeometry,BufferAttribute} from 'three';
import {createWaterUpdater} from './illustrativeWater';
describe('illustrative water displacement',()=>{
 it('preserves original heights and computed normals across phases',()=>{
  const original=new PlaneGeometry(5000,5000,20,20),cached=original.clone();
  const update=createWaterUpdater(cached);
  for(const t of [0,.3,1.75,100]){
   const p=original.attributes.position;
   for(let i=0;i<p.count;i++)p.setZ(i,.18*Math.sin(p.getX(i)*.08+t)+.13*Math.sin(p.getY(i)*.11-t*.8));
   original.computeVertexNormals();update(t);
   for(const attr of ['position','normal'])for(let i=0;i<original.attributes[attr].array.length;i++)expect(cached.attributes[attr].array[i]).toBeCloseTo(original.attributes[attr].array[i],6);
  }
  original.dispose();cached.dispose();
 });
 it('updates the buffer version each frame',()=>{
  const g=new PlaneGeometry(1,1,2,2),p=g.attributes.position as BufferAttribute,version=p.version;
  const update=createWaterUpdater(g);update(1);expect(p.version).toBe(version+1);g.dispose();
 });
});
