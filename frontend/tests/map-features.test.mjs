import {test} from 'node:test';
import assert from 'node:assert/strict';
import {vesselFeatures} from '../src/components/mapFeatures.ts';
const obs={id:'fixture-1',name:'Demo vessel',synthetic:true,observedAt:'2026-01-01T00:00:00Z'};
const v={obs,longitude:76,latitude:8,interpolated:false};
test('GeoJSON preserves longitude, latitude, provenance and selection',()=>{const f=vesselFeatures([v],obs.id).features[0];assert.deepEqual(f.geometry.coordinates,[76,8]);assert.equal(f.properties.synthetic,true);assert.equal(f.properties.observedAt,obs.observedAt);assert.equal(f.properties.selected,true);});
test('out-of-range and nonfinite coordinates are excluded',()=>assert.equal(vesselFeatures([{...v,longitude:181},{...v,latitude:89},{...v,latitude:NaN},{...v,longitude:Infinity}],null).features.length,0));
test('no vessel observations means no markers',()=>assert.deepEqual(vesselFeatures([],null).features,[]));
test('selection does not mutate source observations',()=>{const frozen=Object.freeze({...v,obs:Object.freeze({...obs})});assert.equal(vesselFeatures([frozen],null).features[0].properties.selected,false);assert.equal(frozen.obs.id,obs.id);});
