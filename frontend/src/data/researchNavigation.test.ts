import { describe, it, expect } from 'vitest';
import { isResearchView, researchViews, researchHref } from './researchNavigation';
describe('offline research navigation',()=>{
  it('has one link per existing research view',()=>{
    expect(researchViews.map(v=>v.id).sort()).toEqual(['archive','datasets','evidence','historical','intake','overview','presentation','torch']);
    expect(new Set(researchViews.map(v=>v.id)).size).toBe(8);
  });
  it('round trips every route',()=>{
    for(const v of researchViews){
      const id=new URLSearchParams(researchHref(v.id)).get('view');
      expect(id).toBe(v.id);
      expect(isResearchView(id)).toBe(true);
    }
  });
  it('does not intercept unrelated or unknown views',()=>{
    for(const v of [null,'ships','dashboard','invalid','']) expect(isResearchView(v)).toBe(false);
  });
});
