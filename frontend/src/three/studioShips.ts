import * as THREE from 'three';
import manifest from '../../public/visuals/manifest.json';

type LegacyCategory = 'cargo' | 'tanker' | 'fishing' | 'passenger' | 'other';
export type StudioShip = {
  name: string; file: string; length: number; beam?: number; depth?: number;
  source: string; license: string; normalized: boolean;
};
function legacy(category: LegacyCategory, name: string): StudioShip {
  return {name, file: category + '.glb', length: 100, source: manifest[category].source,
    license: manifest[category].license, normalized: true};
}
export const studioShips: readonly StudioShip[] = [
  {name:'Panamax container ship',file:'container-panamax.glb',length:262.2,beam:32.7,depth:12,source:'https://www.innerscene.com/tools/library/3d-parts/container-ship-loaded-5ee3b06d',license:'CC0',normalized:false},
  {name:'Offshore supply vessel',file:'offshore-supply.glb',length:86.7,beam:18,depth:5,source:'https://www.innerscene.com/tools/library/3d-parts/offshore-supply-vessel-338a99a7',license:'CC0',normalized:false},
  legacy('cargo','Cargo ship'),
  legacy('tanker','Tanker'),
  legacy('fishing','Fishing vessel'),
  legacy('passenger','Passenger ship'),
  legacy('other','Other civilian vessel'),
];

/** Class illustrations only. Normalized legacy assets have no verified physical scale or draft. */
export function frameStudioShip(scene: THREE.Group, ship: StudioShip): THREE.Group {
  const root = new THREE.Group();
  root.add(scene);
  let bounds = new THREE.Box3().setFromObject(root);
  let size = bounds.getSize(new THREE.Vector3());
  if (bounds.isEmpty() || ![size.x,size.y,size.z].every(Number.isFinite) || size.y<=0 || Math.max(size.x,size.z)<=0) throw Error('Invalid vessel geometry');
  if (ship.normalized) {
    scene.scale.multiplyScalar(ship.length/Math.max(size.x,size.z));
    root.updateMatrixWorld(true);
    bounds = new THREE.Box3().setFromObject(root);
    size = bounds.getSize(new THREE.Vector3());
  }
  const center = bounds.getCenter(new THREE.Vector3());
  const draft = ship.normalized ? size.y * .20 : (ship.depth ?? 0);
  root.position.set(-center.x,-bounds.min.y-draft,-center.z);
  root.updateMatrixWorld(true);
  return root;
}
