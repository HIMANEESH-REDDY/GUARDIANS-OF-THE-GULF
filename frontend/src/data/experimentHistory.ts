import type {Metrics} from './datasetLab';
export type Experiment={id:string;createdAt:string;epochs:number;loss:number[];metrics:Metrics;counts:{label:string;train:number;test:number}[];engine:'Compact CNN / CPU'};
const KEY='research-lab.completed.v1';
const allowed=new Set(['forest','grassland','bare-soil','snow','flowers','fruit','leaves']);
export function validExperiment(x:unknown):x is Experiment{
 if(!x||typeof x!=='object')return false;
 const e=x as Experiment,m=e.metrics;
 return typeof e.id==='string'&&e.id.length<=128&&typeof e.createdAt==='string'&&Number.isFinite(Date.parse(e.createdAt))&&e.engine==='Compact CNN / CPU'&&Number.isInteger(e.epochs)&&e.epochs>=1&&e.epochs<=30&&Array.isArray(e.loss)&&e.loss.length===e.epochs&&e.loss.every(v=>Number.isFinite(v)&&v>=0)&&!!m&&Array.isArray(m.labels)&&m.labels.length>=2&&m.labels.length<=7&&m.labels.every(l=>allowed.has(l))&&Number.isInteger(m.count)&&m.count>0&&m.count<=128&&[m.accuracy,m.precision,m.recall,m.f1].every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&Array.isArray(m.matrix)&&m.matrix.length===m.labels.length&&m.matrix.every(r=>Array.isArray(r)&&r.length===m.labels.length&&r.every(n=>Number.isInteger(n)&&n>=0&&n<=128))&&m.matrix.flat().reduce((a,b)=>a+b,0)===m.count&&Array.isArray(e.counts)&&e.counts.length===m.labels.length&&e.counts.every(c=>allowed.has(c.label)&&Number.isInteger(c.train)&&c.train>=2&&c.train<=128&&Number.isInteger(c.test)&&c.test>=1&&c.test<=128);
}
export function loadHistory(storage:Pick<Storage,'getItem'>):Experiment[]{
 try{const raw=storage.getItem(KEY);if(!raw||raw.length>500000)return [];const data:unknown=JSON.parse(raw);return Array.isArray(data)?data.filter(validExperiment).slice(0,20):[];}catch{return [];}
}
export function saveExperiment(storage:Pick<Storage,'getItem'|'setItem'>,e:Experiment){
 if(!validExperiment(e))throw Error('Invalid experiment results; not saved.');
 const items=[e,...loadHistory(storage).filter(x=>x.id!==e.id)].slice(0,20);
 storage.setItem(KEY,JSON.stringify(items));return items;
}
export function clearHistory(storage:Pick<Storage,'removeItem'>){storage.removeItem(KEY);}
