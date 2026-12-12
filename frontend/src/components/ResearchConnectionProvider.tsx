import {createContext,useContext,useEffect,useRef,useState,useCallback,type ReactNode} from 'react';
import {researchRequest,parseResearchHealth,type ResearchHealth} from '../data/researchConnection';
type Connection={state:'checking'|'online'|'offline'|'not-local';health:ResearchHealth|null;checking:boolean;retry:()=>void};
const initial:Connection={state:'checking',health:null,checking:true,retry:()=>{}};
const Context=createContext(initial);
export const useResearchConnection=()=>useContext(Context);
export default function ResearchConnectionProvider({children}:{children:ReactNode}){
 const local=location.origin==='http://127.0.0.1:4176';
 const [snapshot,setSnapshot]=useState<Omit<Connection,'retry'>>(()=>({...initial,state:local?'checking':'not-local',checking:local}));
 const pending=useRef<AbortController|null>(null);
 const alive=useRef(false);
 const retry=useCallback(()=>{
  if(!local||!alive.current||pending.current)return;
  const controller=new AbortController();pending.current=controller;
  setSnapshot(s=>({...s,checking:true}));
  void researchRequest<unknown>('/health',{signal:controller.signal},4000).then(parseResearchHealth).then(health=>{
   if(alive.current&&!controller.signal.aborted)setSnapshot({state:'online',health,checking:false});
  }).catch(()=>{
   if(alive.current&&!controller.signal.aborted)setSnapshot({state:'offline',health:null,checking:false});
  }).finally(()=>{if(pending.current===controller)pending.current=null;});
 },[local]);
 useEffect(()=>{
  alive.current=true;retry();
  if(!local)return()=>{alive.current=false;};
  const interval=setInterval(retry,15000);
  const onVisible=()=>{if(document.visibilityState==='visible')retry();};
  window.addEventListener('online',retry);
  document.addEventListener('visibilitychange',onVisible);
  return()=>{alive.current=false;clearInterval(interval);pending.current?.abort();pending.current=null;window.removeEventListener('online',retry);document.removeEventListener('visibilitychange',onVisible);};
 },[local,retry]);
 return <Context.Provider value={{...snapshot,retry}}>{children}</Context.Provider>;
}
