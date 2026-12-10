'use client'

import { useEffect, useState } from 'react'
import { kinds, localStart } from '@/lib/domain'
import { publishSlot } from './actions'

export function LocalTime({ iso }: {iso: string}) {
  const [zone, setZone] = useState('UTC')
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), [])
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: 'short', day: 'numeric',
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  }).format(new Date(iso))
  return <time dateTime={iso}>{label}</time>
}


export function PublishForm() {
  const [zone, setZone] = useState('')
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), [])
  return <form className="panel stack" action={async (form) => {
    form.set('startsAt', localStart(String(form.get('localStartsAt') ?? '')))
    await publishSlot(form)
  }}>
    <label>Interview type<select name="kind">{kinds.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
    <label>Start time{zone && ` (${zone})`}
      <input name="localStartsAt" type="datetime-local" required />
    </label>
    <label>Practice topic (optional)<input name="topic" maxLength={240} /></label>
    <label>Meeting link<span className="hint">Only shown to your partner after a booking is confirmed.</span><input name="meeting" type="url" maxLength={1200} placeholder="https://" required /></label>
    <button>Publish session</button>
  </form>
}
