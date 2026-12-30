import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AnimatePresence, animate, motion, MotionConfig, useReducedMotion } from 'framer-motion'
import { ArrowRight, Menu, Pause, Play, RotateCcw, X } from 'lucide-react'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './style.css'
import { Field } from './Field'
import { api, type Horizon, type Fleet } from './types'
const Planner = lazy(()=>import('./Planner').then(m=>({default:m.Planner})))
const Replay = lazy(()=>import('./Replay').then(m=>({default:m.Replay})))
const Models = lazy(()=>import('./Replay').then(m=>({default:m.Models})))

const pages = ['Overview','Telemetry','Scheduler','Replay','Models'] as const
type Page = typeof pages[number]
const labels={Overview:'Overview',Telemetry:'Machines',Scheduler:'Inspections',Replay:'History',Models:'Results'}
const route=()=>pages.find(p=>'#'+p.toLowerCase()===location.hash) ?? 'Overview'

function Header({page,online}:{page:Page;online:boolean|null}) {
  const [menu,toggle]=useState(false)
  useEffect(()=>{
    const close=(event:KeyboardEvent)=>{ if(event.key==='Escape')toggle(false) }
    window.addEventListener('keydown',close)
    return ()=>window.removeEventListener('keydown',close)
  },[])
  return <header className="shell-head">
    <a className="brand" href="#overview" onClick={()=>toggle(false)} aria-label="SENSR overview">
      <img src="/mark.svg" width={36} height={32} alt=""/>SENSR
    </a>
    <nav aria-label="Main" id="primary" className={'page-nav '+(menu?'expanded':'')}>
      {pages.map(item=><a key={item} href={'#'+item.toLowerCase()} aria-current={page===item?'page':undefined} onClick={()=>toggle(false)}>{labels[item]}</a>)}
    </nav>
    <div className="flex items-center justify-end gap-5">
      <div className={'status '+(online?'on':'')} role="status" title="Based on recorded machine readings">
        <i/>{online===null?'Connecting':online?'Forecasts ready':'System offline'}
      </div>
      <button className="nav-toggle" aria-controls="primary" aria-expanded={menu} aria-label={menu?'Close menu':'Open menu'} onClick={()=>toggle(!menu)}>
        {menu?<X/>:<Menu/>}
      </button>
    </div>
  </header>
}

function Counter({value,digits=0}:{value:number;digits?:number}){
  const reduce=useReducedMotion()
  const [n,set]=useState(value)
  useEffect(()=>{
    if(reduce){set(value);return}
    const a=animate(0,value,{duration:.36,ease:[.19,1,.22,1],onUpdate:set})
    return ()=>a.stop()
  },[value,reduce])
  return <>{n.toFixed(digits)}</>
}

function Overview({fleet}:{fleet:Fleet}){
  const reduce=useReducedMotion()
  const [paused,pause]=useState(!!reduce)
  const alerts=fleet.machines.filter(m=>!m.recentFault && m.risk>=fleet.metrics.threshold).length
  const reveal=(delay:number)=>reduce?{}:{initial:{opacity:.2,y:14},animate:{opacity:1,y:0},transition:{duration:.7,delay,ease:[.18,1,.3,1] as const}}
  return <section className="intro">
    <Field paused={paused}/>
    <div className="hero-copy">
      <motion.h1 {...reveal(0)}>SENSR</motion.h1>
      <motion.p {...reveal(.07)}>See which machines may need attention.</motion.p>
      <motion.div className="hero-links" {...reveal(.14)}>
        <button className="open-link" onClick={()=>{location.hash='telemetry'}}>Check machines <ArrowRight size={18}/></button>
        <a href="#replay" className="replay-link"><Play size={15} strokeWidth={1.8}/>View history</a>
      </motion.div>
    </div>
    <motion.div className="lower" {...reveal(.18)}>
      <dl className="figures">
        <div><dt>Machines tracked</dt><dd><Counter value={fleet.machines.length}/></dd></div>
        <div><dt>Forecast window</dt><dd>{fleet.horizon}h</dd></div>
        <div title={'Above the alert level on '+fleet.date.slice(0,10)}><dt>Risk alerts</dt><dd><Counter value={alerts}/></dd></div>
      </dl>
      <button className="field-control" onClick={()=>pause(!paused)} aria-label={paused?'Play waveform':'Pause waveform'} title={paused?'Play waveform':'Pause waveform'}>
        <span className={'wave-bars '+(paused?'quiet':'')} aria-hidden>
          {[5,9,4,12,18,8,16,25,14,6,12,20,11,6,15,8,4,9,5].map((v,i)=><i key={i} style={{height:v,animationDelay:-.13*i+'s'}}/>)}
        </span>
        <span className="round">{paused?<Play size={14} fill="currentColor"/>:<Pause size={14} fill="currentColor"/>}</span>
      </button>
    </motion.div>
  </section>
}

function App(){
  const [page, setPage]=useState<Page>(route)
  const [fleet, setFleet]=useState<Fleet>()
  const [selected, select]=useState(0)
  const [horizon,setHorizon]=useState<Horizon>(48)
  const [day,setDay]=useState('2015-12-15')
  const [error,fail]=useState('')
  const [attempt,retry]=useState(0)
  const [online,status]=useState<boolean|null>(null)
  useEffect(()=>{
    const onRoute=()=>{setPage(route()); window.scrollTo(0,0)}
    window.addEventListener('hashchange',onRoute)
    return ()=>window.removeEventListener('hashchange',onRoute)
  },[])
  useEffect(()=>{
    document.title=labels[page]+' · SENSR'
  },[page])
  useEffect(()=>{
    let active=true
    async function load(initial:boolean){
      try{
        const result=await api<Fleet>('/fleet?horizon='+horizon+'&day='+day)
        if(!active)return
        setFleet(current=>initial || current?.horizon!==result.horizon ? result : current)
        status(true)
        fail('')
      }catch(e){
        if(active){status(false);fail(e instanceof Error?e.message:'Unable to fetch forecasts.')}
      }
    }
    load(true)
    const timer=setInterval(()=>load(false),30000)
    return ()=>{active=false;clearInterval(timer)}
  },[horizon,day,attempt])
  const props=fleet?{fleet,selected:selected||fleet.machines[0].id,select,setDay:(next:string)=>{if(next>=fleet.minDay && next<=fleet.maxDay){select(0);setDay(next)}},setHorizon:(h:Horizon)=>{
    if(h===48 && day>'2015-12-30')setDay('2015-12-30')
    setHorizon(h)
  }}:null
  return <MotionConfig reducedMotion="user">
    <Header page={page} online={online}/>
    {error?<main className="setup">
      <h1>Forecasts unavailable</h1>
      <p>{error}</p>
      <p>The server may still be starting. Wait a moment and try again.</p>
      <pre>{'.\\start.ps1 -Rebuild'}</pre>
      <button className="open-link" onClick={()=>{fail('');retry(n=>n+1)}}><RotateCcw size={16}/> Retry connection</button>
    </main>:!props?<main className="setup" role="status">Loading machines…</main>:

    <AnimatePresence mode='wait'>
      <motion.main key={page} className={page==='Overview'?'':'workspace'} initial={{opacity:.3,y:5}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-3}} transition={{duration:.19}}>
        <Suspense fallback={<p role="status">Loading {labels[page].toLowerCase()}…</p>}>
          {page==='Overview'?<Overview fleet={props.fleet}/>:page==='Replay'?<Replay {...props}/>:page==='Models'?<Models {...props}/>:<Planner page={page} {...props}/>}
        </Suspense>
      </motion.main>
    </AnimatePresence>
    }
  </MotionConfig>
}

createRoot(document.getElementById('root')!).render(<App/>)
