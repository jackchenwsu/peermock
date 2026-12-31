'use client'

import { useEffect, useRef, useState } from 'react'
import { kinds, localStart, ownField } from '@/lib/domain'
import { publishSlot } from './actions'

const time = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' } as const
const date = { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' } as const

// Browsers join a date and a time differently: WebKit writes "at" where the server writes a comma.
// Format them separately so the text matches when the page hydrates.
function formatDateTime(at: Date, timeZone?: string) {
  const [day, clock] = [date, time].map((part) => new Intl.DateTimeFormat('en-US', { timeZone, ...part }).format(at))
  return `${day}, ${clock}`
}

export function LocalTime({ iso }: {iso: string}) {
  const [zone, setZone] = useState('UTC')
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), [])
  return <time dateTime={iso}>{formatDateTime(new Date(iso), zone)}</time>
}

function endPreview(value: string) {
  const iso = localStart(value)
  if (!iso) return ''
  const start = new Date(iso)
  const end = new Date(start.getTime() + 3600000)
  const sameDay = start.toDateString() === end.toDateString()
  return `Ends ${sameDay ? new Intl.DateTimeFormat('en-US', time).format(end) : formatDateTime(end)}`
}

export function PublishForm({ member }: {member: string}) {
  const [zone, setZone] = useState('')
  const [preview, setPreview] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    setZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
    // The browser may already hold a value typed before hydration or restored on reload.
    setPreview(endPreview(input.current?.value ?? ''))
  }, [])
  return <form className="panel stack" action={async (form) => {
    form.set('startsAt', localStart(String(form.get(ownField('localStartsAt', member)) ?? '')))
    await publishSlot(form)
  }}>
    <label>Interview type<select name={ownField('kind', member)}>{kinds.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
    <div>
      <label>Start time{zone && ` (${zone})`}
        <input ref={input} name={ownField('localStartsAt', member)} type="datetime-local" required onChange={(event) => setPreview(endPreview(event.target.value))} />
      </label>
      <p className="hint preview" role="status">{preview}</p>
    </div>
    <label>Practice topic (optional)<input name={ownField('topic', member)} maxLength={240} /></label>
    <label>Meeting link<span className="hint">Only shown to your partner after a booking is confirmed.</span><input name={ownField('meeting', member)} type="url" maxLength={1200} placeholder="https://" required /></label>
    <button>Publish session</button>
  </form>
}
