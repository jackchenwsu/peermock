import { user } from '@/lib/auth'
import { calendarEvent, isId } from '@/lib/domain'
import { bookingDetail } from '@/lib/store'

export async function GET(request: Request, { params }: { params: Promise<{id: string}> }) {
  const [actor, { id }] = await Promise.all([user(), params])
  if (!actor || !isId(id)) return new Response(null, { status: 404 })
  const booking = await bookingDetail(actor.id, id)
  if (!booking) return new Response(null, { status: 404 })
  return new Response(calendarEvent(id, booking.kind, booking.starts_at, new URL(process.env.APP_URL ?? request.url).origin), {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="peermock.ics"', 'Cache-Control': 'private, no-store' },
  })
}
