import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildShipModel } from './shipModels';
import type { VesselCategory } from '../types';
const categories: VesselCategory[] = ['cargo','tanker','passenger','fishing','other','unknown'];
describe('representative ship rendering assets', () => {
  for (const category of categories) {
    it(category + ' has finite, shared, nonempty geometry and independent radar animation', () => {
      const a=buildShipModel(category), b=buildShipModel(category);
      const meshes=a.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh);
      const copies=b.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh);
      expect(meshes.length).toBeGreaterThan(3);
      expect(meshes.length).toBeLessThan(48);
      meshes.forEach((m,i) => {
        const pos=m.geometry.getAttribute('position');
        expect(pos.count).toBeGreaterThan(0);
        expect(Array.from(pos.array).every(Number.isFinite)).toBe(true);
        expect(m.geometry).toBe(copies[i].geometry);
        expect(m.geometry.userData.shared).toBe(true);
      });
      expect(a.userData.spinners.length).toBeGreaterThan(0);
      expect(a.userData.spinners[0]).not.toBe(b.userData.spinners[0]);
    });
  }
});
