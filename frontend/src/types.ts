export type Horizon = 24 | 48
export type Forecast = {
  id:number; date:string; model:string; age:number; risk:number; low:number; high:number; limited:boolean; recentFault:boolean; reasons:string[];
  contributions:{name:string;value:number}[]
}
export type Point = {time:string; volt:number; rotate:number; pressure:number; vibration:number}
export type EventRow = {time:string; kind:'error'|'reset'|'failure'; name:string}
export type Trace = {points:Point[]; events:EventRow[]; forecasts:Forecast[]}
export type Result = {name:string;recall:number;prauc:number;lead:number|null;brier:number;falseAlarms:number;detected:number;events:number;threshold:number}
export type Metrics = {
  models:Result[]; holdout:Result[]; version:string; holdoutIds:number[]; members:number;
  threshold:number

}
export type Fleet = {machines:Forecast[]; date:string; horizon:Horizon; metrics:Metrics; minDay:string; maxDay:string; hoursPerVisit:number; defaultHours:number}
export type Action = 'approve'|'override'|'defer'
export type Audit = {time:string; action:Action|'capacity'; id:number|null; hours:number; missed:number; cost:number; note:string}
export type Schedule = {ids:number[]; slots:number; duration:number; minimum:number; history:{events:number;missed:number;falseDaily:number}; hours:number; missed:number; cost:number; audit:Audit[]; decisions:Record<number,Action>}
export type Props = { fleet:Fleet; selected:number; select:(id:number)=>void; setHorizon:(h:Horizon)=>void; setDay:(date:string)=>void }
export async function api<T>(url:string, options?:RequestInit):Promise<T> {
  const res = await fetch('/api'+url,options)
  if(!res.ok) {
    const error = await res.json().catch(()=>null)
    throw new Error(typeof error?.detail==='string'?error.detail:'Request failed. Check the server and retry.')
  }
  return res.json()
}
