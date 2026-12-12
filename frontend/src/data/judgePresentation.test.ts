import { describe,it,expect } from 'vitest';
import { buildHistoricalReport,presentationReports,contradictionExample } from './judgePresentation';
import { curatedArchive } from './curatedArchive';
describe('historical presentation report',()=>{
 it('preserves original snapshot failures and separate alternatives',()=>{const r=presentationReports[0];expect(r.captured).toBe(3);expect(r.sources).toHaveLength(5);expect(r.additional).toHaveLength(3);});
 it('preserves the contrasting archive and contradiction',()=>{const r=presentationReports[1];expect(r.recordCount).toBe(5);expect(r.groups.some(g=>g.state==='Contradicted in supplied records')).toBe(true);expect(r.additional).toHaveLength(0);});
 it('labels synthetic conflicts separately',()=>{expect(contradictionExample.scope).toContain('Synthetic');expect(contradictionExample.groups[0].state).toBe('Conflicting records');expect(contradictionExample.sources).toHaveLength(0);});
 it('does not grant imported records curated status',()=>{const r=buildHistoricalReport(JSON.parse(JSON.stringify(curatedArchive)));expect(r.scope).toContain('Unverified');expect(r.sources).toHaveLength(0);});
 it('retains all source record IDs',()=>expect(presentationReports.flatMap(r=>r.groups.flatMap(g=>g.records)).map(r=>r.id)).toHaveLength(13));
});
