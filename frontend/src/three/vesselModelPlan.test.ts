import {describe,it,expect} from 'vitest';
import {modelPlan,validIMO,type ExactAsset} from './vesselModelPlan';
import type {VesselObservation} from '../types';
const base:VesselObservation={id:'vessel-a',category:'cargo',source:'fixture',synthetic:false,latitude:0,longitude:0,observedAt:'2026-01-01T00:00:00Z',imo:'9074729'};
const exact:ExactAsset={imo:'9074729',file:'exact/test.glb',source:'https://example.org/model',license:'CC0',verified:true};
describe('vessel model identity and dimensions',()=>{
 it('validates IMO checksum',()=>{expect(validIMO('9074729')).toBe(true);expect(validIMO('9074728')).toBe(false);expect(validIMO('0000000')).toBe(false)});
 it('requires exact validated identity and never trusts names or demo identity',()=>{expect(modelPlan(base,[exact]).exact).toEqual(exact);expect(modelPlan({...base,imo:'9074728'},[exact]).exact).toBeUndefined();expect(modelPlan({...base,synthetic:true},[exact]).exact).toBeUndefined()});
 it('rejects unsafe asset paths',()=>{expect(modelPlan(base,[{...exact,file:'../unsafe.glb'}]).exact).toBeUndefined()});
 it('uses supplied dimensions, keeps missing data estimated',()=>{const p=modelPlan({...base,lengthM:220,beamM:34});expect(p.kind).toBe('AIS-dimension reconstruction');expect(p.aspect).toBeCloseTo(34/220);expect(p.measured).toBe(2);expect(p.reportedDraught).toBeUndefined()});
 it('invalid dimensions never become reported facts',()=>{const p=modelPlan({...base,lengthM:Infinity,beamM:-1,draughtM:0});expect(p.measured).toBe(0);expect(p.kind).toBe('class estimate')});
 it('dimension changes invalidate the model but position updates do not',()=>{expect(modelPlan({...base,lengthM:90}).key).not.toBe(modelPlan({...base,lengthM:120}).key);expect(modelPlan({...base,latitude:10}).key).toBe(modelPlan(base).key)});
});

