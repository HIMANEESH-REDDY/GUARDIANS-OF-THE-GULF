import type { VesselCategory } from '../types';
import * as THREE from 'three';

// New assets are illustrative demo class models, not identity matches.
export function demoDetailFile(category: VesselCategory, synthetic: boolean): string | undefined {
  if (!synthetic) return undefined;
  return category === 'cargo' ? 'container-panamax.glb' : category === 'other' ? 'offshore-supply.glb' : undefined;
}
export function orientDetailAsset(scene: THREE.Group, file: string): THREE.Group {
  if (file !== 'container-panamax.glb' && file !== 'offshore-supply.glb') return scene;
  // Source bow is +X; the renderer expects +Z. Preserve a clean outer transform.
  const wrapper = new THREE.Group();
  scene.rotation.y -= Math.PI / 2;
  wrapper.add(scene);
  wrapper.updateMatrixWorld(true);
  return wrapper;
}
