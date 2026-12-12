import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {demoDetailFile,orientDetailAsset} from './demoDetailAssets';
describe('demo map detail assets',()=>{
 it('uses detailed cargo and supply models for synthetic fixtures only',()=>{
  expect(demoDetailFile('cargo',true)).toBe('container-panamax.glb');
  expect(demoDetailFile('other',true)).toBe('offshore-supply.glb');
  for(const category of ['cargo','other','unknown','fishing','tanker','passenger'] as const)expect(demoDetailFile(category,false)).toBeUndefined();
  expect(demoDetailFile('unknown',true)).toBeUndefined();
 });
 it('normalizes the positive-X bow to positive-Z for both new GLBs',()=>{
  for(const file of ['container-panamax.glb','offshore-supply.glb']){
   const scene=new THREE.Group();
   const bow=new THREE.Object3D();bow.position.x=10;scene.add(bow);
   const root=orientDetailAsset(scene,file);root.updateMatrixWorld(true);
   const p=bow.getWorldPosition(new THREE.Vector3());
   expect(p.x).toBeCloseTo(0);expect(p.z).toBeCloseTo(10);expect(root.rotation.y).toBe(0);
  }
 });
 it('preserves old asset orientation',()=>{const g=new THREE.Group();expect(orientDetailAsset(g,'cargo.glb')).toBe(g);});
});
