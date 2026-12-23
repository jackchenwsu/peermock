'use client'

import { useEffect, useRef, useState } from 'react'
import { kinds, localStart } from '@/lib/domain'
import { publishSlot } from './actions'

const time = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' } as const
const dateTime = { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', ...time } as const

export function LocalTime({ iso }: {iso: string}) {
  const [zone, setZone] = useState('UTC')
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), [])
  const label = new Intl.DateTimeFormat('en-US', { timeZone: zone, ...dateTime }).format(new Date(iso))
  return <time dateTime={iso}>{label}</time>
}

function endPreview(value: string) {
  const iso = localStart(value)
  if (!iso) return ''
  const start = new Date(iso)
  const end = new Date(start.getTime() + 3600000)
  const sameDay = start.toDateString() === end.toDateString()
  return `Ends ${new Intl.DateTimeFormat('en-US', sameDay ? time : dateTime).format(end)}`
}

export function PublishForm() {
  const [zone, setZone] = useState('')
  const [preview, setPreview] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    setZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
    // The browser may already hold a value typed before hydration or restored on reload.
    setPreview(endPreview(input.current?.value ?? ''))
  }, [])
  return <form className="panel stack" action={async (form) => {
    form.set('startsAt', localStart(String(form.get('localStartsAt') ?? '')))
    await publishSlot(form)
  }}>
    <label>Interview type<select name="kind">{kinds.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
    <div>
      <label>Start time{zone && ` (${zone})`}
        <input ref={input} name="localStartsAt" type="datetime-local" required onChange={(event) => setPreview(endPreview(event.target.value))} />
      </label>
      <p className="hint preview" role="status">{preview}</p>
    </div>
    <label>Practice topic (optional)<input name="topic" maxLength={240} /></label>
    <label>Meeting link<span className="hint">Only shown to your partner after a booking is confirmed.</span><input name="meeting" type="url" maxLength={1200} placeholder="https://" required /></label>
    <button>Publish session</button>
  </form>
}
