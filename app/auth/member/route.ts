import { currentUser } from '@/lib/auth'

// Tells an open page who is signed in now. 503 means that this could not be checked, which is not the same as nobody.
export async function GET() {
  const { user, failed } = await currentUser()
  return Response.json({ member: user?.id ?? null }, { status: failed ? 503 : 200, headers: { 'Cache-Control': 'private, no-store' } })
}
