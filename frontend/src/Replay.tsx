import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Pause, Play, Upload } from 'lucide-react'
import { SensorChart } from './Planner'
import { api, type Forecast, type Props, type Trace } from './types'
import './replay.css'

const stamp = (iso: string) => iso.slice(0, 16).replace('T', ' ')
const machine = (id: number) => 'M-' + String(id).padStart(3, '0')
const percent = (value: number) => value > 0 && value < .0005 ? '<0.1%' : value < 1 && value > .9995 ? '>99.9%' : (value * 100).toFixed(1) + '%'
const toTime = (iso: string) => Date.parse(iso.slice(0, 19) + 'Z')
const hour = 3_600_000
const eventLabels = { reset: 'Maintenance reset', failure: 'Failure', error: 'Error' }

// This retrospective check never supplies inputs to a forecast or the scheduler.
function checkOutcome(trace: Trace, forecast: Forecast, horizon: number, threshold: number) {
  const start = toTime(forecast.date)
  const stop = start + horizon * hour
  const events = trace.events.filter(e => toTime(e.time) > start && toTime(e.time) <= stop)
  const failure = events.find(e => e.kind === 'failure')
  const alert = forecast.risk >= threshold
  if (failure) {
    return `${alert ? 'Correct alert' : 'Missed failure'} · ${failure.name.replace('comp','Part ')} failed at ${stamp(failure.time)}, ${(toTime(failure.time)-start)/hour} hours after this forecast.`
  }
  if (toTime(trace.points[trace.points.length - 1].time) + hour < stop) return 'The record ends too soon to check this prediction.'
  return `${alert ? 'False alarm' : 'Correct all-clear'} · No failure recorded within ${horizon} hours.`
}

function Horizon({ fleet, setHorizon }: Props) {
  return (
    <div className="rp-line">
      <span className="rp-muted">Look ahead</span>
      <div className="rp-toggle" role="group" aria-label="Look ahead">
        {([24, 48] as const).map(h =>
          <button key={h} aria-pressed={fleet.horizon === h} onClick={() => setHorizon(h)}>{h}h</button>
        )}
      </div>
    </div>
  )
}

export function Replay(props: Props) {
  const { fleet, selected, select } = props
  const [upload, setUpload] = useState<File | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [maintenance, setMaintenance] = useState<File|null>(null)
  const [errors, setErrors] = useState<File|null>(null)
  const [trace, setTrace] = useState<Trace>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [cursor, setCursor] = useState(0)
  const [playing, setPlaying] = useState(false)
  const loadedSource = useRef<number | File>(null)
  const ids = fleet.machines.map(m => m.id).sort((a,b) => a-b)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setPlaying(false)
    setError('')
    setTrace(undefined)
    const data = new FormData()
    if (upload) data.append('file', upload)
    if (maintenance) data.append('maintenance',maintenance)
    if (errors) data.append('errors',errors)
    const request = upload
      ? api<Trace>(`/upload?horizon=${fleet.horizon}`, { method: 'POST', body: data, signal })
      : api<Trace>(`/trace/${selected}?horizon=${fleet.horizon}`, { signal })
    request.then(result => {
      if (signal.aborted) return
      if (!result.points.length) throw new Error('No hourly readings found. Choose another trace.')
      const start = upload ? -1 : result.points.findIndex(p => toTime(p.time) + hour >= toTime(fleet.date))
      const source = upload ?? selected
      if (source !== loadedSource.current) setCursor(start === -1 ? result.points.length - 1 : start)
      loadedSource.current = source
      setTrace(result)
    }).catch(err => {
      if (!signal.aborted) setError(err.message || 'Could not load this trace. Try again.')
    })
    return () => controller.abort()
  }, [selected, upload, maintenance, errors, fleet.date, fleet.horizon, retry])

  const end = (trace?.points.length ?? 1) - 1
  const time = trace?.points[cursor]?.time
  const windowed = useMemo(() => {
    if (!trace || !time) return
    const points = trace.points.slice(Math.max(0, cursor - 119), cursor + 1)
    const events = trace.events.filter(e => e.time >= points[0].time && e.time <= time)
    // Each hourly sample starts its interval, while daily forecasts use an exclusive cutoff.
    const forecasts = trace.forecasts.filter(f => toTime(f.date) <= toTime(time) + hour)
    return { points, events, forecasts }
  }, [cursor, time, trace])
  const latest = windowed?.forecasts.at(-1)
  const forecast = latest && !latest.recentFault && time && toTime(time) + hour - toTime(latest.date) < 24 * hour &&
    !windowed?.events.some(e => e.kind !== 'error' && toTime(e.time) >= toTime(latest.date))
    ? latest : null

  useEffect(() => {
    if (!playing) return
    if (cursor >= end) {
      setPlaying(false)
      return
    }
    const timer = window.setTimeout(() => setCursor(c => Math.min(end, c + 24)), 850)
    return () => window.clearTimeout(timer)
  }, [playing, cursor, end])

  function seek(position: number) {
    setPlaying(false)
    setCursor(Math.max(0, Math.min(position, end)))
  }

  return (
    <div className="rp">
      <header className="rp-head">
        <div>
          <h1>Machine history</h1>
          <p className="rp-muted">Move through past readings to check what happened after each forecast.</p>
        </div>
        <Horizon {...props} />
      </header>
      <div className="rp-shell rp-split">
        <aside className="rp-rail">
          <h2>Choose a machine</h2>
          <div className="rp-field">
            <label htmlFor="rp-source" className="rp-muted">Saved machines</label>
            <select id="rp-source" value={upload ? '' : selected} onChange={e => {
              setUpload(null)
              select(Number(e.target.value))
            }}>
              {upload && <option value="" disabled>Uploaded file</option>}
              {ids.map(id => <option key={id} value={id}>{machine(id)}</option>)}
            </select>
            <a className="rp-download" href={`/api/sample/${selected}?day=${fleet.date.slice(0,10)}`} download>
              <Download size={14} /> Download {machine(selected)} sample
            </a>
          </div>
          <div className="rp-field">
            <input hidden type="file" ref={input} accept=".csv,text/csv" aria-label="Upload hourly CSV"
              onChange={e => {
                const file = e.target.files?.[0]
                if (file) { setMaintenance(null); setErrors(null); setUpload(file) }
                e.target.value = ''
              }} />
            <button className="rp-upload" onClick={() => input.current?.click()}>
              <Upload size={16} />{upload ? 'Replace CSV' : 'Upload CSV'}
            </button>
            {upload && <div className="rp-filename rp-data" title={upload.name}>{upload.name}</div>}
            <small>One machine, 24–10,000 hourly readings in order. Up to 2 MB per file.</small>
            <details>
              <summary>CSV columns</summary>
              <p className="rp-data">datetime, volt, rotate, pressure, vibration</p>
              <small>Optional fields are machineID, age and model. Without an age or model, the forecast assumes 5 years and an unknown model.</small>
            </details>
            {upload && <details key={upload.name} className="rp-logs">
              <summary>Add service or error records</summary>
              <label>Replacements (datetime, comp)<input type="file" accept=".csv" onChange={e=>setMaintenance(e.target.files?.[0]??null)}/></label>
              <label>Errors (datetime, errorID)<input type="file" accept=".csv" onChange={e=>setErrors(e.target.files?.[0]??null)}/></label>
              <small>Without these logs, part ages are unknown and error counts default to zero.</small>
            </details>}
          </div>
          {trace && <div className="rp-field">
            <label htmlFor="rp-event" className="rp-muted">Jump to recorded event</label>
            <select id="rp-event" value="" disabled={!trace.events.length} onChange={e => {
              const target = trace.events[Number(e.target.value)]
              const i = trace.points.findIndex(p => p.time >= target.time)
              seek(i < 0 ? end : i)
            }}>
              <option value="" disabled>{trace.events.length ? `${trace.events.length} recorded events` : 'No events recorded'}</option>
              {trace.events.map((e, i) =>
                <option key={i} value={i}>{stamp(e.time)} · {eventLabels[e.kind]} · {e.name.replace('comp','Part ').replace('error','Code ')}</option>
              )}
            </select>
            <small>Each forecast uses only readings available at that time.</small>
          </div>}
        </aside>
        <div className="rp-main">
          {error ? <div role="alert">
            <p className="rp-warning">{error}</p>
            <button className="rp-retry" onClick={() => upload ? setUpload(null) : setRetry(n => n + 1)}>
              {upload ? 'Return to archive' : 'Retry'}
            </button>
          </div> : trace && windowed && time ? <>
            <div className="rp-line">
              <div>
                <h2>{stamp(new Date(toTime(time) + hour).toISOString())}</h2>
                <p className="rp-data">{cursor + 1} / {trace.points.length} hourly readings</p>
              </div>
              <div className="rp-transport">
                <button aria-label="Back one day" title="Back one day" disabled={cursor === 0} onClick={() => seek(cursor - 24)}>
                  <ChevronLeft size={20} />
                </button>
                <button className="rp-play" aria-label={playing ? 'Pause replay' : 'Play one day at a time'}
                  onClick={() => { if (cursor === end) setCursor(0); setPlaying(!playing) }}>
                  {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                </button>
                <button aria-label="Forward one day" title="Forward one day" disabled={cursor === end} onClick={() => seek(cursor + 24)}>
                  <ChevronRight size={20} />
                </button>
              </div>
            </div>
            <input className="rp-slider" type="range" aria-label="Replay time" min={0} max={end} step={1}
              value={cursor} aria-valuetext={stamp(new Date(toTime(time) + hour).toISOString())} onChange={e => seek(Number(e.target.value))} />
            <div className="rp-line rp-data">
              <span>{trace.points[0].time.slice(0,10)}</span>
              <span>{trace.points[end].time.slice(0,10)}</span>
            </div>
            <div className="rp-line rp-section">
              {forecast ? <>
                <div>
                  <h2>{percent(forecast.risk)} failure risk</h2>
                  <small>{fleet.horizon}h forecast at {stamp(forecast.date)}</small>
                </div>
                <span className="rp-data">Model estimates {percent(forecast.low)} – {percent(forecast.high)}</span>
                {forecast.limited && <details className="rp-warning"><summary>{upload?'New machine · Limited history':'Less certain · Why?'}</summary>
                  {forecast.reasons.map(r=><p key={r}>{r}</p>)}
                  {upload && !errors && <p>No error log was supplied, so error counts default to zero.</p>}
                </details>}
              </> :
                <p className="rp-muted">No active forecast for this hour. Move the timeline to another day.</p>}
            </div>
            {forecast && !upload &&
              <details key={forecast.date} className="rp-outcome">
                <summary>See what happened</summary>
                <p>{checkOutcome(trace, forecast, fleet.horizon, fleet.metrics.threshold)}</p>
              </details>
            }
            {forecast && upload && <details className="rp-outcome">
              <summary>What affects this estimate?</summary>
              {forecast.contributions.map(c=><p key={c.name}>{c.name} · {c.value>0?'Raises risk':'Lowers risk'}</p>)}
            </details>}
            <div className="planner rp-plot"><SensorChart trace={windowed} horizon={fleet.horizon} /></div>
            <section className="rp-section">
              <h2>Repairs, errors and failures</h2>
              <div className="rp-events">
                {windowed.events.length === 0 && <p className="rp-muted">No events recorded in the displayed interval.</p>}
                {windowed.events.slice().reverse().map((e, i) =>
                  <div key={i} className="rp-event">
                    <time className="rp-data">{stamp(e.time)}</time>
                    <span className={e.kind !== 'reset' ? 'rp-warning' : ''}>{eventLabels[e.kind]} · {e.name.replace('comp','Part ').replace('error','Code ')}</span>
                  </div>
                )}
              </div>
            </section>
          </> : <p className="rp-muted" role="status">{upload ? 'Checking the CSV…' : 'Loading hourly readings…'}</p>}
        </div>
      </div>
    </div>
  )
}

export function Models(props: Props) {
  const { metrics, horizon } = props.fleet
  const [holdout, setHoldout] = useState(false)
  const [technical, setTechnical] = useState(false)
  const results = holdout ? metrics.holdout : metrics.models
  const best = results[0]
  const rows = results.map(m => ({
    name: m.name,
    values: [
      `${m.detected} / ${m.events}`, percent(m.recall),
      m.lead == null ? '—' : m.lead.toFixed(0) + 'h', m.falseAlarms.toFixed(2),
      ...(technical?[m.prauc.toFixed(3),m.brier.toFixed(4)]:[]),
    ],
  }))
  const labels = ['Failures flagged', 'Share found', 'Typical warning', 'False alerts/day', ...(technical?['PR-AUC','Brier score']:[])]
  const caption = `Failure prediction at ${horizon} hours`
  return (
    <div className="rp">
      <header className="rp-head">
        <div>
          <h1>Forecast results</h1>
          <p className="rp-muted">The current forecast flagged {best.detected} of {best.events} failures in advance. It also raised {best.falseAlarms.toFixed(2)} false alerts per day on average.</p>
        </div>
        <Horizon {...props} />
      </header>
      <div className="rp-line rp-view">
        <div className="rp-toggle" aria-label="Test group" role="group">
          <button aria-pressed={!holdout} onClick={()=>setHoldout(false)}>Later dates</button>
          <button aria-pressed={holdout} onClick={()=>setHoldout(true)}>Unseen machines</button>
        </div>
        <button onClick={()=>setTechnical(!technical)} aria-pressed={technical}>{technical?'Hide technical scores':'Show technical scores'}</button>
      </div>
      <div className="rp-shell rp-table" tabIndex={0} role="region" aria-label="Model comparison results">
        <table aria-label={caption} className="rp-wide">
          <thead>
            <tr>
              <th scope="col">Model</th>
              {labels.map(label => <th scope="col" key={label}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(m =>
              <tr key={m.name} className={m.name === 'XGBoost' ? 'rp-current' : ''}>
                <th scope="row">{m.name}</th>
                {m.values.map((value,i) => <td key={labels[i]}>{value}</td>)}
              </tr>
            )}
          </tbody>
        </table>
        <table aria-label={caption} className="rp-narrow">
          <thead>
            <tr>
              <th scope="col">Metric</th>
              {rows.map(m => <th key={m.name} scope="col" className={m.name === 'XGBoost' ? 'rp-current' : ''}>{m.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, i) =>
              <tr key={label}>
                <th scope="row">{label}</th>
                {rows.map(m =>
                  <td key={m.name} className={m.name === 'XGBoost' ? 'rp-current' : ''}>{m.values[i]}</td>
                )}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <section className="rp-method">
        <h2>What was tested?</h2>
        <div>
          <p>{holdout
            ? 'The team set aside six machines for a separate check. The models never trained on these machines. This table covers their available records throughout 2015.'
            : 'The models learned from readings before September 2015. September and October helped set the alert level. This table uses November and December records from the same group of machines.'}</p>
          <p>The highlighted method, XGBoost, combines {metrics.members} forecasts. It raises an alert when the estimated chance of failure in the next {horizon} hours reaches {percent(metrics.threshold)}.</p>
        </div>
      </section>
      <section className="rp-method">
        <h2>How to read the results</h2>
        <div>
          <p><strong>Typical warning</strong> is the median time from the first alert to a recorded failure. A false alert means no failure followed within {horizon} hours. The daily average covers all machines in the group.</p>
          <p>The age and usage method looks at machine age and service history. Logistic regression also uses sensors and errors. XGBoost can pick up combinations of these signals.</p>
          <p>These figures count every alert. The inspection plan may cover fewer machines when time is limited.</p>
          {technical && <p><strong>PR-AUC</strong> measures how well the model ranks failures above routine readings. Higher is better. The <strong>Brier score</strong> measures how closely estimated chances match outcomes. Lower is better.</p>}
        </div>
      </section>
    </div>
  )
}
