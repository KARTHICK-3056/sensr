import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, Search } from 'lucide-react'
import { CartesianGrid, LineChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, type Action, type Forecast, type Horizon, type Props, type Schedule, type Trace } from './types'
import './planner.css'

const machine = (id: number) => 'M-' + String(id).padStart(3, '0')
const pct = (n: number) => n>0 && n<.0005 ? '<0.1%' : n<1 && n>.9995 ? '>99.9%' : (n * 100).toFixed(1) + '%'
const date = (time: string) => new Date(time.replace(' ', 'T')).toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
const timestamp = (time: string) => Date.parse(time.replace(' ', 'T').replace(/Z$/, '') + 'Z')
const hour = 3600000
const sensors = [
  { key: 'vibration', label: 'Vibration', color: '#66e4ed' },
  { key: 'volt', label: 'Voltage', color: '#e3e3e3' },
  { key: 'rotate', label: 'Rotation', color: '#56e3ad' },
  { key: 'pressure', label: 'Pressure', color: '#ffbf68' },
] as const

function priority(m:Forecast,threshold:number){
  if(m.recentFault) return 'Recent failure'
  if(m.risk>=.6) return 'High risk'
  return m.risk>=threshold?'Watch closely':'Lower risk'
}

function Queue({fleet, selected, select}: Props) {
  const [query, search] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const matches = fleet.machines.filter(m => machine(m.id).includes(query.trim().toUpperCase()))
  const focusIndex = Math.max(0, matches.findIndex(m=>m.id===selected))
  useEffect(() => {
    const box=list.current
    const active=box?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if (!box || !active) return
    // Reveal selection inside the rail without moving the rest of the page.
    const reveal=()=>{
      const item=active.getBoundingClientRect()
      const rail=box.getBoundingClientRect()
      if(item.top<rail.top || item.bottom>rail.bottom)
        box.scrollTop+=item.top-rail.top
      if(item.left<rail.left || item.right>rail.right)
        box.scrollLeft+=item.left-rail.left
    }
    const observer=new ResizeObserver(reveal)
    observer.observe(box)
    reveal()
    return ()=>observer.disconnect()
  },[selected, query, fleet])
  return <aside className="pl-fleet">
    <div className="pl-section">
      <div className="pl-row"><h2>Machines by risk</h2><span className="pl-faint pl-mono">{matches.length} {matches.length===1?'machine':'machines'}</span></div>
      <label className="pl-inline pl-search">
        <Search size={16} aria-hidden />
        <input type="search" placeholder="Find a machine" aria-label="Find a machine" value={query} onChange={e => search(e.target.value)} />
      </label>
    </div>
    <div className="pl-list" role="group" ref={list} aria-label="Machines by failure risk. Use arrow keys to select.">
      {matches.map((m,i) => <button className="pl-item" key={m.id} aria-pressed={selected===m.id}
        tabIndex={i===focusIndex?0:-1} onClick={() => select(m.id)}
        onKeyDown={event=>{
          const next:Record<string,number>={ArrowUp:i-1, ArrowDown:i+1, ArrowLeft:i-1, ArrowRight:i+1, Home:0, End:matches.length-1}
          const target=next[event.key]
          if(target===undefined) return
          event.preventDefault()
          if(!matches[target]) return
          select(matches[target].id)
          list.current?.querySelectorAll<HTMLButtonElement>('.pl-item')[target]?.focus()
        }}>
        <span className="pl-row">
          <strong className="pl-mono">{machine(m.id)}</strong>
          <span className={'pl-risk'+(m.risk>=fleet.metrics.threshold && !m.recentFault ? ' hot':'')}>{m.recentFault?'Paused':pct(m.risk)}</span>
        </span>
        <span className="pl-row pl-faint"><span>{priority(m,fleet.metrics.threshold)}</span>{!m.recentFault && <span>{pct(m.low)} – {pct(m.high)}</span>}</span>
        {m.limited && !m.recentFault && <span className="pl-limit">{m.reasons.some(r=>r.includes('earlier failures'))?'No past failures':'Less certain'}</span>}
      </button>)}
      {!matches.length && <p className="pl-empty">No machines match this ID. Try a different number.</p>}
    </div>
  </aside>
}

export function SensorChart({trace, horizon}: {trace: Trace; horizon: Horizon}) {
  const [hidden, setHidden] = useState<string[]>([])
  const [days, setDays] = useState(7)
  const [smooth, setSmooth] = useState(true)
  // Hourly telemetry is timestamped at the start of the sample.
  const end = timestamp(trace.points[trace.points.length - 1].time) + hour
  const points = trace.points.filter(p => timestamp(p.time) >= end-days*24*hour)
  const start = timestamp(points[0].time)
  const future = end + horizon * hour
  const shown = sensors.filter(s => !hidden.includes(s.key))
  const resets = trace.events.filter(e => e.kind==='reset' && timestamp(e.time) >= start && timestamp(e.time) <= end)
  const resetTimes = new Set(trace.events.filter(e=>e.kind==='reset').map(e=>timestamp(e.time)))
  const series = shown.map(({key}) => {
    // The trailing average restarts after service. Tooltips retain raw readings.
    let from = 0
    const values=trace.points.map((point,i)=>{
      if(!smooth) return point[key]
      if(resetTimes.has(timestamp(point.time))) from=i
      const window=trace.points.slice(Math.max(from,i-5),i+1)
      return window.reduce((sum,p)=>sum+p[key],0)/window.length
    }).slice(-points.length)
    const mean = values.reduce((a,v) => a+v,0)/values.length
    const sd = Math.sqrt(values.reduce((a,v) => a+(v-mean)**2,0)/values.length)
    return values.map(v => shown.length === 1 ? v : (v-mean)/(sd||1))
  })
  const data = points.map((point,i) => ({
    t:timestamp(point.time), point, ...Object.fromEntries(shown.map((s,j) => [s.key,series[j][i]]))
  }))
  const divisions = Math.min(4,Math.floor(points.length/24))
  const ticks = divisions ? Array.from({length: divisions+1}, (_,i) => start+(end-start)*i/divisions) : [start]
  return <div className="pl-section pl-divider">
    <div className="pl-row">
      <div className="pl-inline"><h3>Sensor readings</h3>
        <div className="pl-toggle pl-resolution">
          <button aria-pressed={!smooth} onClick={()=>setSmooth(false)}>Hourly</button>
          <button aria-pressed={smooth} onClick={()=>setSmooth(true)}>6h average</button>
        </div>
      </div>
      {trace.points.length>120 && <div className="pl-toggle">{[3,7,14].map(n => <button key={n} aria-pressed={days===n} onClick={() => setDays(n)}>{n}d</button>)}</div>}
    </div>
    <div className="pl-inline pl-series">
      {sensors.map(s => <button key={s.key} aria-pressed={!hidden.includes(s.key)}
        onClick={() => setHidden(hidden.includes(s.key) ? hidden.filter(k => k!==s.key) : shown.length===1 ? [] : [...hidden,s.key])}>
        <i style={{background:s.color}}/>{s.label}
      </button>)}
    </div>
    <div className="pl-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{top:12,bottom:0,left:0,right:8}}>
          <CartesianGrid vertical={false} stroke="#222"/>
          <XAxis type="number" stroke="#a7a9ab" domain={[start,future]} dataKey="t" ticks={ticks} tickFormatter={t => new Date(t).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'})} tickLine={false} minTickGap={16} axisLine={false} tickMargin={10} />
          <YAxis width={36} stroke="#a7a9ab" domain={['auto','auto']} tickLine={false} axisLine={false} />
          <ReferenceArea x1={end} x2={future} fill="#66e4ed" fillOpacity={.075} />
          <ReferenceLine x={end} stroke="#66e4ed" strokeOpacity={.65}/>
          {resets.map((event,i) => <ReferenceLine key={i} x={timestamp(event.time)} stroke="#ffbf68" strokeDasharray="4 4"/>)}
          <Tooltip isAnimationActive={false} cursor={{stroke:'#888',strokeDasharray:'2 2'}} content={({payload}) => {
            const p=payload?.[0]?.payload?.point
            return p && <div className="pl-tip pl-mono">
              <strong>Raw · {date(p.time)} {p.time.slice(11,16)}</strong>
              {shown.map(s => <div className="pl-row" key={s.key}><span style={{color:s.color}}>{s.label}</span>{p[s.key].toFixed(2)}</div>)}
            </div>
          }} />
          {shown.map(s => <Line type="linear" dataKey={s.key} key={s.key} stroke={s.color} strokeWidth={1.35} strokeOpacity={.9} dot={false} isAnimationActive={false} activeDot={{r:3,strokeWidth:0}} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
    <div className="pl-inline pl-legend pl-faint">
      <span>{shown.length>1?'Change from average':'Sensor units'}</span>
      <span className="pl-swatch">Next {horizon}h</span>
      <span className="pl-dashed">Part replaced</span>
    </div>
    {shown.length>1 && <p className="pl-faint pl-sub">Zero is each sensor’s average for this period. Select one sensor to see its original units.</p>}
    {resets.length>0 && <p className="pl-faint pl-resets">{resets.map(e => e.name.replace('comp','Part ')+' · '+date(e.time)).join(' / ')}</p>}
  </div>
}

function Detail({m,horizon}:{m:Forecast; horizon:Horizon}) {
  const [trace, setTrace] = useState<Trace>()
  const [error, setError] = useState('')
  const [retry, refresh] = useState(0)
  useEffect(() => {
    const ctl = new AbortController()
    setError('')
    api<Trace>(`/trace/${m.id}?horizon=${horizon}&planner=true&day=${m.date.slice(0,10)}`,{signal:ctl.signal}).then(setTrace)
      .catch(e => { if (!ctl.signal.aborted) setError(e.message) })
    return () => ctl.abort()
  }, [m.id,horizon,retry])
  const top = m.contributions.slice(0,5)
  const maximum = Math.max(...top.map(c=>Math.abs(c.value)),0.00001)
  return <>
    {error ? <div className="pl-alert" role="alert">{error} <button onClick={()=>refresh(retry+1)}>Retry</button></div>
      : trace?.points.length ? <SensorChart trace={trace} horizon={horizon}/>
      : <p className="pl-empty" role="status">{trace?'No sensor readings available.':'Loading sensor history…'}</p>}
    {!m.recentFault && <div className="pl-section pl-divider">
      <div className="pl-row"><h3>What affects this estimate?</h3></div>
      <p className="pl-faint pl-sub">Longer bars mean a stronger effect on the forecast.</p>
      {top.map(({name,value}) => <div className="pl-driver" key={name}>
        <span title={name}>{name.replaceAll('_',' ')}</span>
        <div><motion.div initial={false} animate={{width:Math.abs(value)/maximum*100+'%'}} style={{background:value>0?'#ffbf68':'#66e4ed'}}/></div>
        <span title={'Model contribution: '+value.toFixed(3)+' log odds'}>{value>0?'Raises risk':'Lowers risk'}</span>
      </div>)}
      {!top.length && <p className="pl-empty">No explanation available.</p>}
    </div>}
  </>
}

function Inspections({schedule, selected, select, fleet, compact=false}: Props & {schedule:Schedule;compact?:boolean}) {
  const [expanded, expand] = useState(false)
  const ids = compact && !expanded ? schedule.ids.slice(0,4) : schedule.ids
  return <div className="pl-divider pl-section">
    <div className="pl-row"><h3>Inspection plan</h3><span className="pl-faint">{schedule.ids.length} scheduled</span></div>
    <div className="pl-queue">
      {ids.map((id,i) => {
        const m = fleet.machines.find(f=>f.id===id)!
        const state = schedule.decisions[id]
        return <button key={id} className="pl-link pl-row" aria-pressed={id===selected} onClick={()=>select(id)}>
          <span className="pl-inline"><span className="pl-faint pl-mono">{String(i+1).padStart(2,'0')}</span>{machine(id)}</span>
          {!compact && <span className="pl-faint">{schedule.duration}h visit</span>}
          <span className="pl-state">{state==='approve'?'Approved':state==='override'?'Prioritized':m.limited?'Less certain':compact?'':'Proposed'}</span>
          <span className="pl-mono">{pct(m.risk)}</span>
        </button>
      })}
    </div>
    {!ids.length && <p className="pl-empty">No inspections scheduled. Add hours or review the machines you skipped.</p>}
    {compact && schedule.ids.length>4 && <button className="pl-text" onClick={()=>expand(!expanded)}>{expanded?'Show fewer':'Show all '+schedule.ids.length+' inspections'}</button>}
  </div>
}

function AuditLog({schedule,compact=false}:{schedule:Schedule;compact?:boolean}) {
  const [all,show] = useState(!compact)
  return <div className="pl-section pl-divider">
    <div className="pl-row"><h3>Decision history</h3>
      {compact && schedule.audit.length>0 && <button className="pl-text" aria-expanded={all} onClick={()=>show(!all)}>{all?'Hide':'View history'}</button>}
    </div>
    {!schedule.audit.length && <p className="pl-faint pl-sub">Changes to your plan will appear here.</p>}
    {all && <div className="pl-audit">
      {schedule.audit.map((a,i)=><div key={i}>
        <div className="pl-inline">
          <span>{a.id?machine(a.id)+' · ':''}{a.action==='capacity'?a.hours+'h capacity':a.action==='approve'?'Approved':a.action==='defer'?'Skipped':'Put first'}</span>
          <time className="pl-faint">{new Date(a.time).toLocaleString()}</time>
        </div>
        {a.note && <p>{a.note}</p>}
        <p className="pl-faint">{a.missed.toFixed(2)} expected failures outside the plan · {a.cost.toFixed(1)} cost units</p>
      </div>)}
    </div>}
  </div>
}

function Workspace(props: Props & {page:'Telemetry'|'Scheduler'}) {
  const {fleet,selected,page} = props
  const {horizon}=fleet
  const m = fleet.machines.find(f=>f.id===selected) ?? fleet.machines[0]
  const [schedule,setSchedule] = useState<Schedule>()
  const [hours,setHours] = useState(0)
  const [duration,setDuration] = useState(fleet.hoursPerVisit)
  const [minimum,setMinimum] = useState(10)
  const day = fleet.date.slice(0,10)
  function receive(s:Schedule){
    setSchedule(s); setHours(s.hours); setDuration(s.duration); setMinimum(s.minimum)
  }
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [retry,refresh] = useState(0)
  const noteInput = useRef<HTMLInputElement>(null)
  const [status,setStatus] = useState('')
  const telemetry = page==='Telemetry'
  useEffect(() => {
    const ctl=new AbortController()
    setError('')
    api<Schedule>('/schedule?horizon='+horizon+'&day='+day,{signal:ctl.signal})
      .then(receive)
      .catch(e=>{if(!ctl.signal.aborted)setError(e.message)})
    return ()=>ctl.abort()
  },[horizon,day,retry])
  useEffect(()=>{setStatus('')},[selected])
  const updating = schedule && (schedule.hours !== hours || schedule.duration !== duration || schedule.minimum !== minimum)
  const included = schedule?.ids.includes(m.id)
  const decision = schedule?.decisions[m.id]
  useEffect(()=>{
    if(!updating || busy) return
    const timer=window.setTimeout(()=>{
      setBusy(true)
      setError('')
      setStatus('')
      api<Schedule>('/schedule',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({day,duration,minimum,horizon,hours})})
        .then(setSchedule)
        .catch(e=>{setError(e.message);receive(schedule)})
        .finally(()=>setBusy(false))
    },140)
    return ()=>clearTimeout(timer)
  },[updating,hours,horizon,day,duration,minimum,schedule,busy])
  async function decide(action:Action) {
    const field = noteInput.current
    const note = field?.value.trim() ?? ''
    setBusy(true)
    setError('')
    setStatus('')
    try {
      setSchedule(await api<Schedule>('/schedule',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({day,duration,minimum,horizon,hours,id:m.id,action,note})}))
      if(field && field === noteInput.current) {
        setStatus(machine(m.id)+' · '+(action==='approve'?'Approved':action==='override'?'Moved to the front':'Skipped'))
        if(field.value.trim()===note) field.value=''
      }
    } catch(e) { setError((e as Error).message) }
    finally {setBusy(false)}
  }
  return <div className="pl-grid">
    <Queue {...props} />
    <div className="pl-core">
      <div className="pl-section">
        <div className="pl-row">
          <div><h2 className="pl-id">{machine(m.id)}</h2><p className="pl-faint pl-sub">{m.model.replace(/^model/i,'Model ')} · {m.age} {m.age===1?'year':'years'} old</p></div>
          <div className="pl-numeric">
            <span className="pl-score">{m.recentFault?'Paused':pct(m.risk)}</span>
            <p className="pl-faint">{m.recentFault?'Recent failure':'Failure risk in '+horizon+'h'}</p>
          </div>
        </div>
        {m.recentFault?<p className="pl-limit">A failure was recorded in the past day. Forecasts resume after 24 hours.</p>:<>
          <p className="pl-sub">{m.risk>=fleet.metrics.threshold?'Review this machine for inspection.':'Below the alert level of '+pct(fleet.metrics.threshold)+'.'}</p>
          <p className="pl-faint pl-sub">The {fleet.metrics.members} models estimated risks from {pct(m.low)} to {pct(m.high)}.</p>
          {m.limited && <details className="pl-notes"><summary>Less certain · Why?</summary>{m.reasons.map(r=><p key={r}>{r}</p>)}</details>}
        </>}
      </div>
      {telemetry ? <Detail key={m.id} m={m} horizon={horizon}/> : schedule && <>
        <Inspections {...props} schedule={schedule}/>
        <AuditLog schedule={schedule}/>
      </>}
    </div>
    <aside className="pl-tools">
      <div className="pl-section">
        <h2>Plan the shift</h2>
        {error && <div role="alert" className="pl-alert">{error} {!schedule && <button onClick={()=>refresh(retry+1)}>Retry</button>}</div>}
        {!schedule && !error && <p className="pl-empty" role="status">Loading capacity…</p>}
        {schedule && <>
          <label className="pl-row pl-capacity" htmlFor="tech-capacity">Hours available <output className="pl-mono">{hours}h/day</output></label>
          <div className="pl-slider">
            <motion.div animate={{width:hours/24*100+'%'}} initial={false} transition={{type:'spring',stiffness:380,damping:34}}/>
            <input id="tech-capacity" type="range" min="0" max="24" value={hours} aria-valuetext={hours+' hours per day'} onChange={e=>setHours(+e.target.value)}/>
          </div>
          <div className="pl-row pl-faint"><span>0h</span><span>{duration}h per inspection</span><span>24h</span></div>
          <div className="pl-cost" aria-live="polite" aria-busy={updating}>
            <div className="pl-row"><span>Inspections planned</span><span className="pl-mono">{schedule.ids.length} of {schedule.slots} {schedule.slots===1?'slot':'slots'}</span></div>
            <p className="pl-faint">With these settings, the automatic plan missed {schedule.history.missed} of {schedule.history.events} failures in the full fleet’s Nov–Dec 2015 replay.</p>
            <details className="pl-options"><summary>Plan settings and costs</summary>
              <label>Hours per visit<select value={duration} onChange={e=>setDuration(+e.target.value)}>{[1,2,3,4,5,6,7,8].map(h=><option key={h} value={h}>{h}h</option>)}</select></label>
              <label>Minimum risk<select value={minimum} onChange={e=>setMinimum(+e.target.value)}>{[0,10,25,50].map(n=><option key={n} value={n}>{n?n+'%':'Any'}</option>)}</select></label>
              <p className="pl-faint">For this date, machines outside the plan add up to {schedule.missed.toFixed(2)} expected failures. At 100 example units each, that’s {schedule.cost.toFixed(1)} units.</p>
            </details>
          </div>
        </>}
      </div>
      {schedule && <>
        {!telemetry && <div className="pl-section pl-divider pl-faint">Confirmed visits come first. If you reduce hours, the latest decisions keep their slots.</div>}
        {!m.recentFault && <div className="pl-section pl-divider">
          <div className="pl-row"><h3>{machine(m.id)}</h3><span className="pl-faint">{included?(decision==='approve'?'Approved':decision==='override'?'Prioritized':'Scheduled'):decision==='defer'?'Skipped':'Not scheduled'}</span></div>
          <input key={m.id} ref={noteInput} className="pl-note" type="text" aria-label="Decision note" placeholder="Decision note (optional)" maxLength={200} />
          <div className="pl-actions">
            <button disabled={busy || updating || !included || decision==='approve'} onClick={()=>decide('approve')}><Check size={14}/>Approve</button>
            <button disabled={busy || updating || hours<duration || (decision==='override' && schedule.ids[0]===m.id)} onClick={()=>decide('override')} title="Move this machine to the front of the queue">Put first</button>
            <button disabled={busy || updating || decision==='defer'} onClick={()=>decide('defer')}>Skip</button>
          </div>
          <p className="pl-faint pl-sub" role="status">{busy||updating?'Updating schedule…':status || (hours<duration?'Add enough hours for one visit.':'Put first reserves the next slot. Skip removes this machine from the plan.')}</p>
        </div>}
        {telemetry && <><Inspections {...props} schedule={schedule} compact/><AuditLog schedule={schedule} compact/></>}
      </>}
    </aside>
  </div>
}

export function Planner(props:Props & {page:'Telemetry'|'Scheduler'}) {
  const {fleet,page,setHorizon}=props
  return <div className={'planner '+(page==='Scheduler'?'pl-schedule':'')}>
    <div className="pl-row pl-title">
      <div>
        <h1>{page==='Telemetry'?'Machine health':'Inspection schedule'}</h1>
        <label className="pl-date pl-faint">Recorded on <input type="date" min={fleet.minDay} max={fleet.maxDay} value={fleet.date.slice(0,10)} onChange={e=>props.setDay(e.target.value)} /> at 06:00</label>
      </div>
      <div className="pl-inline"><span className="pl-faint">Look ahead</span>
        <div className="pl-toggle">{([24,48] as const).map(h=><button key={h} aria-pressed={fleet.horizon===h} onClick={()=>setHorizon(h)}>{h}h</button>)}</div>
      </div>
    </div>
    <Workspace key={fleet.date+fleet.horizon} {...props}/>
  </div>
}
