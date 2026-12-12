import {afterEach,describe,expect,it,vi} from 'vitest';
import {parseResearchHealth,researchRequest,ResearchRequestError} from './researchConnection';
const health={engine:'PyTorch CNN',torch:'2.5',device:'CPU',labels:['leaves','fruit'],max_images:128};
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe('research connection',()=>{
 it('validates the local service contract',()=>{expect(parseResearchHealth(health)).toEqual(health);for(const x of [null,{}, {...health,engine:'other'},{...health,device:'GPU'},{...health,labels:[1]},{...health,max_images:0}])expect(()=>parseResearchHealth(x)).toThrow();});
 it('uses same-origin JSON without redirects or cached health',async()=>{const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify(health),{headers:{'Content-Type':'application/json'}}));vi.stubGlobal('fetch',fetcher);expect(await researchRequest('/health')).toEqual(health);expect(fetcher).toHaveBeenCalledWith('/api/research/health',expect.objectContaining({redirect:'error',cache:'no-store',credentials:'same-origin'}));});
 it('rejects HTML fallback pages',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('<html/>',{headers:{'Content-Type':'text/html'}})));await expect(researchRequest('/health')).rejects.toThrow('Unexpected');});
 it('preserves HTTP error codes',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{"detail":"Job not found"}',{status:404})));await expect(researchRequest('/jobs/example')).rejects.toMatchObject({status:404,message:'Job not found'});});
 it('bounds hung requests',async()=>{vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn((_url,init)=>new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(Error('aborted'))))));const promise=researchRequest('/health',undefined,100);const check=expect(promise).rejects.toThrow('timed out');await vi.advanceTimersByTimeAsync(100);await check;});
 it('does not retry a failed POST',async()=>{const fetcher=vi.fn().mockRejectedValue(Error('network'));vi.stubGlobal('fetch',fetcher);await expect(researchRequest('/train',{method:'POST'})).rejects.toBeInstanceOf(ResearchRequestError);expect(fetcher).toHaveBeenCalledTimes(1);});
});
