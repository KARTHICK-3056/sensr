import { useEffect, useRef } from 'react'

// Perspective layers of a travelling wave. Sampling stays in CSS pixels on HiDPI screens.
export function Field({paused}:{paused:boolean}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const clock = useRef(0)
  useEffect(()=>{
    const canvas = ref.current!
    const ctx = canvas.getContext('2d',{alpha:false})!
    let w = 0, h = 0, frame = 0, last = 0
    let mx=0, my=0, dx=0, dy=0
    const move = (e:PointerEvent)=>{
      mx=e.clientX / innerWidth - .5
      my=e.clientY / innerHeight - .5
    }
    const draw = (now:number)=>{
      if(!paused) frame=requestAnimationFrame(draw)
      if(last && now-last<33) return
      if(!paused && last) clock.current+=Math.min(now-last,65)*.00036
      last=now
      dx+=(mx-dx)*.065
      dy+=(my-dy)*.065
      const t=clock.current
      ctx.globalAlpha=1
      ctx.fillStyle='#050505'
      ctx.fillRect(0,0,w,h)
      const small=w<750
      const lines=small?88:136
      const steps=Math.ceil(Math.min(500,w/(small?3.65:4.6)))
      const width=w/steps
      const top=small?Math.max(h*.399,h*.18+Math.min(116,Math.max(79,w*.21))+145):0
      const height=small?h*.89-top:h
      const stretch=small?1.62:1
      const drift= Math.sin(t*.7)*.02+dx*.045
      const wave=(v:number)=>Math.exp(-v*v)
      for(let j=0;j<=lines;j++){
        const z=j/lines
        const phase=z*5.9+t*.77
        const crest=.735+drift+.095*z+.035*Math.sin(phase)
        const amp=.19+.27*wave((z-.33)/.33)+.031*Math.sin(phase*2)
        const shoulder=.55+.1*z-.043*Math.sin(z*7-t)
        const base=.606+z*.245+.02*Math.sin(phase*2)-dy*.05
        const pitch=.096+.037*Math.sin(phase+.3)+z*.027
        const light=.42+.42*wave((z-.25)/.15)+.26*Math.cos(phase*2+.4)
        const size=small?.92+z*.45:1.16+z*.62
        const highlight=j===Math.round(lines*.32)
        const opacity=Math.max(.1,light)*(.3+.7*Math.sin(Math.PI*Math.pow(z,.82)))
        ctx.fillStyle=highlight?'#78f3ff':'#eff2f3'
        for(let i=-3;i<=steps+3;i++){
          const px=(i+.45*Math.sin(phase+i*.026)+z*2.5-1.3)*width
          const x=(px/w-.5)/stretch+(small?.684:.5)
          const bead=wave((x-crest)/pitch)
          const a=wave((x-shoulder)/.105)
          const ripple=Math.sin(x*18+z*6.9+t)*.036+Math.sin(x*10-z*11-t*.7)*.026
          const tail=wave((x-1.09+.125*z)/.1)
          const y=base-amp*bead-.113*a-.25*tail+ripple + .06*Math.sin(x*11-z*4+t*.42)
            +.009*Math.sin(47*x+phase*2)*bead
          const fadeAt=small?.315:Math.max(.315,Math.min(.48,420/w))
          const gain=Math.max(.018, Math.min(1,(x-fadeAt)*4.2))
          const depth=Math.min(1,Math.max(.02,(.91-y)*5.5))
          const alpha=gain*depth*(highlight?.98:opacity*(.65+.43*bead+.16*Math.sin(x*14+z*4)))
          ctx.globalAlpha=Math.max(.01,Math.min(1,alpha))
          const r=highlight?size*1.5:size
          ctx.fillRect(px,top+y*height,r,r)
        }
      }
    }
    const resize=()=>{
      w=canvas.clientWidth
      h=canvas.clientHeight
      const scale=Math.min(2,Math.max(1.25,devicePixelRatio))
      canvas.width=Math.round(w*scale)
      canvas.height=Math.round(h*scale)
      ctx.setTransform(scale,0,0,scale,0,0)
      last=0
      cancelAnimationFrame(frame)
      draw(performance.now())
    }
    const observer=new ResizeObserver(resize)
    observer.observe(canvas)
    window.addEventListener('pointermove',move)
    return ()=>{
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('pointermove',move)
    }
  },[paused])
  return <canvas aria-hidden className="field" ref={ref}/>
}
