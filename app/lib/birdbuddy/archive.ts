import { createHash } from 'crypto'
import { mkdir, readFile, writeFile } from 'fs/promises'
import path from 'path'

export type BirdBuddyMedia = {
  id?: string
  contentUrl?: string
  thumbnailUrl?: string
  mediaType?: string
  createdAt?: string
}

export type BirdBuddyPostcardPayload = {
  postcard?: Record<string, unknown>
  sighting?: {
    id?: string
    species?: string | { commonName?: string; scientificName?: string }
    medias?: BirdBuddyMedia[]
    [key: string]: unknown
  }
  feeder?: { id?: string; name?: string }
  arrivedAt?: string
  event?: Record<string, unknown>
}

export type PoseBucket =
  | 'feeding_top_head'
  | 'left_profile'
  | 'right_profile'
  | 'front'
  | 'back'
  | 'partial'
  | 'unknown'

export type ArchivedMedia = {
  index: number
  sourceUrl: string
  filename: string
  sha256: string
  bytes: number
  mediaType: string
  pose: PoseBucket
}

export type VisitorDecision = {
  status: 'new_candidate' | 'seen_before' | 'unknown'
  visitorId?: string
  score?: number
  reason: string
}

export type BirdBuddyVisitManifest = {
  schemaVersion: 1
  postcardId: string
  sightingId: string
  feederId: string
  feederName?: string
  species: string
  arrivedAt: string
  archivedAt: string
  media: ArchivedMedia[]
  visitorDecision: VisitorDecision
  raw: BirdBuddyPostcardPayload
}

export type ArchiveOptions = {
  archiveRoot: string
  now?: Date
  downloader?: (url: string) => Promise<ArrayBuffer>
  knownVisitors?: KnownVisitorIndex
}

export type KnownVisitorIndex = Record<string, Array<{ visitorId: string; signature: string }>>

export function getSpeciesName(payload: BirdBuddyPostcardPayload): string {
  const species = payload.sighting?.species
  if (!species) return 'unknown_species'
  if (typeof species === 'string') return species
  return species.commonName ?? species.scientificName ?? 'unknown_species'
}

export function stableId(input: unknown, fallbackPrefix: string): string {
  const material = JSON.stringify(input ?? {})
  const digest = createHash('sha256').update(material).digest('hex').slice(0, 16)
  return `${fallbackPrefix}_${digest}`
}

export function sanitizePathSegment(segment: string): string {
  return segment.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown'
}

export function inferMediaExtension(media: BirdBuddyMedia, contentType?: string): string {
  const type = `${media.mediaType ?? ''} ${contentType ?? ''}`.toLowerCase()
  if (type.includes('video') || type.includes('mp4')) return 'mp4'
  if (type.includes('png')) return 'png'
  if (type.includes('webp')) return 'webp'
  return 'jpg'
}

export function classifyPoseFromFilename(filename: string): PoseBucket {
  const normalized = filename.toLowerCase()
  if (normalized.includes('feeding') || normalized.includes('top') || normalized.includes('head')) return 'feeding_top_head'
  if (normalized.includes('left')) return 'left_profile'
  if (normalized.includes('right')) return 'right_profile'
  if (normalized.includes('front')) return 'front'
  if (normalized.includes('back')) return 'back'
  if (normalized.includes('partial') || normalized.includes('blur')) return 'partial'
  return 'unknown'
}

export function computeMediaSignature(buffer: Buffer): string {
  // Intentionally simple v1 signature: deterministic content hash prefix. Replace with
  // wildlife embedding vectors once enough labeled Bird Buddy images exist.
  return createHash('sha256').update(buffer).digest('hex').slice(0, 24)
}

export function decideVisitor(species: string, signatures: string[], knownVisitors: KnownVisitorIndex = {}): VisitorDecision {
  const candidates = knownVisitors[species] ?? []
  for (const signature of signatures) {
    const exact = candidates.find((candidate) => candidate.signature === signature)
    if (exact) {
      return { status: 'seen_before', visitorId: exact.visitorId, score: 1, reason: 'Exact v1 media signature match for same species.' }
    }
  }
  if (signatures.length === 0) return { status: 'unknown', reason: 'No downloaded image signatures were available.' }
  return { status: 'new_candidate', reason: 'No matching visitor signature found for this species.' }
}

async function defaultDownloader(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Failed to download Bird Buddy media: ${response.status} ${response.statusText}`)
  return response.arrayBuffer()
}

export async function archiveBirdBuddyPostcard(payload: BirdBuddyPostcardPayload, options: ArchiveOptions): Promise<BirdBuddyVisitManifest> {
  const now = options.now ?? new Date()
  const arrivedAt = payload.arrivedAt ?? (payload.postcard?.createdAt as string | undefined) ?? now.toISOString()
  const postcardId = String(payload.postcard?.id ?? stableId(payload.postcard ?? payload, 'postcard'))
  const sightingId = String(payload.sighting?.id ?? stableId(payload.sighting ?? payload, 'sighting'))
  const feederId = String(payload.feeder?.id ?? payload.postcard?.feederId ?? 'unknown_feeder')
  const species = getSpeciesName(payload)
  const visitDir = path.join(
    options.archiveRoot,
    sanitizePathSegment(feederId),
    arrivedAt.slice(0, 10),
    sanitizePathSegment(postcardId),
  )
  await mkdir(visitDir, { recursive: true })
  await writeFile(path.join(visitDir, 'raw-postcard.json'), JSON.stringify(payload, null, 2))

  const downloader = options.downloader ?? defaultDownloader
  const medias = payload.sighting?.medias ?? []
  const archivedMedia: ArchivedMedia[] = []
  const signatures: string[] = []

  for (const [zeroIndex, media] of medias.entries()) {
    const sourceUrl = media.contentUrl ?? media.thumbnailUrl
    if (!sourceUrl) continue
    const arrayBuffer = await downloader(sourceUrl)
    const buffer = Buffer.from(arrayBuffer)
    const sha256 = createHash('sha256').update(buffer).digest('hex')
    const extension = inferMediaExtension(media)
    const index = zeroIndex + 1
    const filename = `media_${String(index).padStart(3, '0')}.${extension}`
    await writeFile(path.join(visitDir, filename), buffer)
    const signature = computeMediaSignature(buffer)
    signatures.push(signature)
    archivedMedia.push({
      index,
      sourceUrl,
      filename,
      sha256,
      bytes: buffer.byteLength,
      mediaType: media.mediaType ?? extension,
      pose: classifyPoseFromFilename(`${media.id ?? ''} ${filename}`),
    })
  }

  const manifest: BirdBuddyVisitManifest = {
    schemaVersion: 1,
    postcardId,
    sightingId,
    feederId,
    feederName: payload.feeder?.name,
    species,
    arrivedAt,
    archivedAt: now.toISOString(),
    media: archivedMedia,
    visitorDecision: decideVisitor(species, signatures, options.knownVisitors),
    raw: payload,
  }
  await writeFile(path.join(visitDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  return manifest
}

export async function loadKnownVisitors(indexPath?: string): Promise<KnownVisitorIndex> {
  if (!indexPath) return {}
  try {
    return JSON.parse(await readFile(indexPath, 'utf8')) as KnownVisitorIndex
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
}
