import {describe,it,expect} from 'vitest';
import {studioMotion,approachMotion} from './studioMotion';
describe('local decorative motion',()=>{
 it('is deterministic and moves over time',()=>{
  expect(studioMotion(2,100,1)).toEqual(studioMotion(2,100,1));
  expect(studioMotion(2,100,1)).not.toEqual(studioMotion(3,100,1));
 });
 it('stays bounded with continuous small steps',()=>{
  for(let i=0;i<6000;i++){
   const a=studioMotion(i/60,262,1),b=studioMotion((i+1)/60,262,1);
   expect(Math.abs(a.heave)).toBeLessThanOrEqual(.18);
   expect(Math.abs(a.sway)).toBeLessThanOrEqual(.65);
   expect(Math.abs(a.roll)).toBeLessThanOrEqual(.012);
   expect(Math.abs(a.pitch)).toBeLessThanOrEqual(.004);
   expect(Math.abs(b.heave-a.heave)).toBeLessThan(.003);
   expect(Math.abs(b.sway-a.sway)).toBeLessThan(.005);
  }
 });
 it('settles at rest and resumes gradually',()=>{
  let a=1;for(let i=0;i<120;i++)a=approachMotion(a,false,1/60);
  expect(a).toBe(0);
  expect(Object.values(studioMotion(42,100,a)).every(v=>v===0)).toBe(true);
  a=approachMotion(a,true,1/60);expect(a).toBeGreaterThan(0);expect(a).toBeLessThan(.1);
  for(let i=0;i<120;i++)a=approachMotion(a,true,1/60);
  expect(a).toBe(1);
 });
 it('bounds large frame gaps',()=>expect(approachMotion(0,true,100)).toEqual(approachMotion(0,true,.05)));
 it('handles invalid motion inputs',()=>expect(Object.values(studioMotion(NaN,NaN,NaN)).every(v=>v===0)).toBe(true));
});
