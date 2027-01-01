import { user } from '@/lib/auth'
import { isId } from '@/lib/domain'
import { bookingDetail } from '@/lib/store'

// The member's own stored feedback, for a session page that comes back without having been loaded again.
export async function GET(_request: Request, { params }: { params: Promise<{id: string}> }) {
  const [actor, { id }] = await Promise.all([user(), params])
  const booking = actor && isId(id) && await bookingDetail(actor.id, id)
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!booking) return new Response(null, { status: 404, headers })
  return Response.json({ member: actor.id, outcome: booking.outcome ?? '', note: booking.note ?? '', version: booking.version ?? '0' }, { headers })
}
