import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {studioShips,frameStudioShip} from './studioShips';

describe('illustrative studio catalog',()=>{
  it('lists seven unique models with declared provenance',()=>{
    expect(studioShips.map(s=>s.file).sort()).toEqual(['cargo.glb','container-panamax.glb','fishing.glb','offshore-supply.glb','other.glb','passenger.glb','tanker.glb']);
    expect(studioShips.filter(s=>s.normalized)).toHaveLength(5);
    expect(studioShips.every(s=>s.source.startsWith('https://')&&s.license==='CC0')).toBe(true);
  });
  for(const ship of studioShips) it('frames '+ship.file,()=>{
    const scene=new THREE.Group();
    const geo=new THREE.BoxGeometry(2,3,6),mat=new THREE.MeshBasicMaterial();
    const mesh=new THREE.Mesh(geo,mat);
    mesh.position.set(5,4,-3);scene.add(mesh);
    const root=frameStudioShip(scene,ship);
    const b=new THREE.Box3().setFromObject(root),c=b.getCenter(new THREE.Vector3()),size=b.getSize(new THREE.Vector3());
    expect(c.x).toBeCloseTo(0);expect(c.z).toBeCloseTo(0);
    if(ship.normalized){
      expect(Math.max(size.x,size.z)).toBeCloseTo(ship.length);
      expect(b.min.y).toBeCloseTo(-size.y*.20);
    }else{expect(b.min.y).toBeCloseTo(-ship.depth!);}
    geo.dispose();mat.dispose();
  });
  it('rejects empty geometry',()=>expect(()=>frameStudioShip(new THREE.Group(),studioShips[0])).toThrow());
});
