import { mkdtemp, readFile, rm } from 'fs/promises'
import os from 'os'
import path from 'path'
import {
  archiveBirdBuddyPostcard,
  classifyPoseFromFilename,
  decideVisitor,
  sanitizePathSegment,
  type BirdBuddyPostcardPayload,
} from '@/app/lib/birdbuddy/archive'

describe('Bird Buddy archiver', () => {
  it('sanitizes archive path segments deterministically', () => {
    expect(sanitizePathSegment("Anna's Hummingbird / Feeder #1")).toBe('anna-s-hummingbird-feeder-1')
  })

  it('classifies first-pass pose buckets from labels', () => {
    expect(classifyPoseFromFilename('bird-left-profile.jpg')).toBe('left_profile')
    expect(classifyPoseFromFilename('feeding-top-head.jpg')).toBe('feeding_top_head')
    expect(classifyPoseFromFilename('motion-blur.jpg')).toBe('partial')
  })

  it('marks exact same-species signature matches as seen before', () => {
    const decision = decideVisitor('Anna\'s Hummingbird', ['abc123'], {
      "Anna's Hummingbird": [{ visitorId: 'anna-001', signature: 'abc123' }],
    })
    expect(decision).toMatchObject({ status: 'seen_before', visitorId: 'anna-001', score: 1 })
  })

  it('archives postcard media and writes a visit manifest', async () => {
    const archiveRoot = await mkdtemp(path.join(os.tmpdir(), 'birdbuddy-archive-'))
    const payload: BirdBuddyPostcardPayload = {
      arrivedAt: '2026-06-19T12:00:00.000Z',
      feeder: { id: 'Patio Feeder', name: 'Patio' },
      postcard: { id: 'postcard-1', createdAt: '2026-06-19T12:00:00.000Z' },
      sighting: {
        id: 'sighting-1',
        species: { commonName: "Anna's Hummingbird" },
        medias: [
          { id: 'left-profile', contentUrl: 'https://example.test/1.jpg', mediaType: 'image/jpeg' },
          { id: 'feeding-top', contentUrl: 'https://example.test/2.jpg', mediaType: 'image/jpeg' },
        ],
      },
    }

    try {
      const manifest = await archiveBirdBuddyPostcard(payload, {
        archiveRoot,
        now: new Date('2026-06-19T12:01:00.000Z'),
        downloader: async (url) => new TextEncoder().encode(`image:${url}`).buffer,
      })

      expect(manifest).toMatchObject({
        postcardId: 'postcard-1',
        sightingId: 'sighting-1',
        feederId: 'Patio Feeder',
        species: "Anna's Hummingbird",
        visitorDecision: { status: 'new_candidate' },
      })
      expect(manifest.media).toHaveLength(2)
      expect(manifest.media[0].pose).toBe('left_profile')
      expect(manifest.media[1].pose).toBe('feeding_top_head')

      const manifestPath = path.join(archiveRoot, 'patio-feeder', '2026-06-19', 'postcard-1', 'manifest.json')
      const manifestOnDisk = JSON.parse(await readFile(manifestPath, 'utf8'))
      expect(manifestOnDisk.media[0].filename).toBe('media_001.jpg')
    } finally {
      await rm(archiveRoot, { recursive: true, force: true })
    }
  })
})
