import { NextRequest, NextResponse } from 'next/server'
import { archiveBirdBuddyPostcard, loadKnownVisitors, type BirdBuddyPostcardPayload } from '@/app/lib/birdbuddy/archive'

export const runtime = 'nodejs'

type HomeAssistantEventEnvelope = {
  event_type?: string
  event?: { data?: unknown }
  data?: unknown
  postcard?: unknown
  sighting?: unknown
}

function extractPayload(body: HomeAssistantEventEnvelope): BirdBuddyPostcardPayload {
  if (body.event?.data && typeof body.event.data === 'object') return body.event.data as BirdBuddyPostcardPayload
  if (body.data && typeof body.data === 'object') return body.data as BirdBuddyPostcardPayload
  return body as BirdBuddyPostcardPayload
}

function isAuthorized(request: NextRequest): boolean {
  const expected = process.env.BIRDBUDDY_WEBHOOK_SECRET
  if (!expected) return true
  const provided = request.headers.get('x-birdbuddy-secret') ?? request.nextUrl.searchParams.get('secret')
  return provided === expected
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const archiveRoot = process.env.BIRDBUDDY_ARCHIVE_DIR
  if (!archiveRoot) {
    return NextResponse.json({ error: 'BIRDBUDDY_ARCHIVE_DIR is not configured' }, { status: 500 })
  }

  const body = (await request.json()) as HomeAssistantEventEnvelope
  const payload = extractPayload(body)
  const knownVisitors = await loadKnownVisitors(process.env.BIRDBUDDY_KNOWN_VISITORS_PATH)
  const manifest = await archiveBirdBuddyPostcard(payload, { archiveRoot, knownVisitors })

  return NextResponse.json({ ok: true, manifest })
}
