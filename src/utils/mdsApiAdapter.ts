/**
 * Museum Data Service — Object Search API (v2) adapter.
 *
 * Shapes follow the published OpenAPI document (https://api.museumdata.uk/api/spec,
 * "Rosetta" 3.0.0): `GET /api/v2/search` returns `{ data: BriefRecord[], stats,
 * errors, … }`, and every `summary.*` value is an ARRAY of strings.
 *
 * Verified against the live API (Nov 2026) — the spec is silent on all of these:
 *  - `size` is silently clamped to 100 (default 10); deep `from` offsets work.
 *  - `summary.pid` IS the UUID in the website's /objects/{uuid} link (and equals
 *    `@admin.uid`). `@admin.uuid` is a DIFFERENT identifier — never use it as the id.
 *  - `@admin.id` is the museum's own object number ("DZSWS:2022.7007.1", "O133262").
 *  - `collection` and `data_use_licence` are exact, CASE-SENSITIVE keywords: a
 *    `field=collection:ashmolean` query matches nothing, so both go through
 *    `filter=` with the full value. `object_name` is full text and uses `field=`.
 *  - Filter values are wrapped in their own parentheses (`collection:((A, B & C))`)
 *    so commas inside a name are not read as value separators.
 *  - Search results carry no image URL — only the `images_potentially_available` flag.
 *  - A search with NO matches omits `data` altogether (`{stats:{total:0}, found:false}`).
 *  - `autocomplete=collection:<text>` matches collection names case-insensitively by
 *    word prefix; the runner uses it to turn what the user typed into the exact name
 *    (`pickCollection`). With no match the aggregation has no `entries` key.
 *
 * Records deliberately share `_source: 'mds'` and the `mds.*` namespace with the
 * HTML-scraper node (mdsAdapter.ts), reusing its key names where the meaning is
 * the same (`material`, `licence`, `objectHistory`, `inscriptionContent`, `uuid`)
 * so both MDS nodes look identical to downstream nodes. Licence, licence URL and
 * the contributing museum are kept on every record — the API terms forbid
 * dropping them.
 *
 * Pure: no fetch, no store. The runner is runMdsApiNode.ts.
 */
import type { UnifiedRecord } from '../types/UnifiedRecord'

// ── Raw API types ────────────────────────────────────────────────────────────

export interface MdsApiSummary {
  title?:                        string[]
  pid?:                          string[]
  persistent_shareable_link?:    string[]
  collection?:                   string[]
  description?:                  string[]
  object_name?:                  string[]
  object_production_person?:     string[]
  material?:                     string[]
  associated_concept?:           string[]
  text?:                         string[]
  object_history_note?:          string[]
  inscription_content?:          string[]
  technique?:                    string[]
  credit_line?:                  string[]
  data_use_licence?:             string[]
  licence_url?:                  string[]
  /** 'none' | 'public' | 'internal' */
  images_potentially_available?: string[]
  [key: string]: unknown
}

export interface MdsApiAdmin {
  /** Record UUID — same value as summary.pid and the /objects/{uuid} link */
  uid?:  string
  /** A different internal identifier — NOT the website UUID */
  uuid?: string
  /** The contributing museum's object number */
  id?:   string
  data_source?: { code?: string; name?: string; organisation?: string; group?: string }
  [key: string]: unknown
}

export interface MdsApiBriefRecord {
  '@admin'?: MdsApiAdmin
  summary?:  MdsApiSummary
  [key: string]: unknown
}

export interface MdsApiSearchResponse {
  data?:   MdsApiBriefRecord[]
  errors?: { message?: string; cause?: string }[]
  stats?:  { total?: number; results?: number; errors?: number; latency?: number }
  found?:  boolean
  autocomplete?: { name?: string; entries?: { value?: string; count?: number }[] }[]
  /** Error envelope (ErrorResponse) — present instead of `data` on failure */
  message?:     string
  status_code?: number
}

// ── Small helpers ────────────────────────────────────────────────────────────

/** Trimmed, non-empty, de-duplicated strings from a summary value (array or stray scalar). */
export function values(v: unknown): string[] {
  const arr = Array.isArray(v) ? v : v == null ? [] : [v]
  const out: string[] = []
  for (const x of arr) {
    const s = typeof x === 'string' ? x.trim() : typeof x === 'number' ? String(x) : ''
    if (s && !out.includes(s)) out.push(s)
  }
  return out
}

const one  = (v: unknown): string | undefined => values(v)[0]
const many = (v: unknown): string[] | undefined => { const a = values(v); return a.length ? a : undefined }
const oneOrMany = (a: string[]): string | string[] | undefined =>
  a.length === 0 ? undefined : a.length === 1 ? a[0] : a

/** As `values`, but also collapsing entries that differ only by letter case (seen in descriptions). */
function distinct(v: unknown): string[] {
  const seen = new Set<string>()
  return values(v).filter(s => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true })
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** The record UUID the website uses in /objects/{uuid} — from the link, then pid, then @admin.uid. */
export function mdsApiUuid(raw: MdsApiBriefRecord): string | undefined {
  const fromLink = one(raw.summary?.persistent_shareable_link)?.match(UUID_RE)?.[0]
  if (fromLink) return fromLink.toLowerCase()
  const other = one(raw.summary?.pid)?.match(UUID_RE)?.[0] ?? raw['@admin']?.uid?.match?.(UUID_RE)?.[0]
  return other ? other.toLowerCase() : undefined
}

// ── Adapter ──────────────────────────────────────────────────────────────────

export function adaptMdsApiRecord(raw: MdsApiBriefRecord, index: number): UnifiedRecord {
  const s     = raw.summary ?? {}
  const admin = raw['@admin'] ?? {}
  const uuid  = mdsApiUuid(raw)
  const pid   = one(s.pid)
  const link  = one(s.persistent_shareable_link)
  const descriptions = distinct(s.description)
  const subjects     = [...values(s.object_name), ...values(s.associated_concept)]
    .filter((v, i, a) => a.indexOf(v) === i)
  const ds = admin.data_source
  const objectNumber = typeof admin.id === 'string' && admin.id.trim() ? admin.id.trim() : undefined

  return {
    // Same id scheme as the scraper node when the UUID is known, so
    // Deduplicate collapses a record fetched by both.
    id:         `mds:${uuid ?? pid ?? `idx-${index}`}`,
    _source:    'mds',
    _sourceId:  objectNumber ?? pid ?? uuid,
    _sourceUrl: link,
    _pid:       link,
    title:       one(s.title) ?? `MDS Record ${index + 1}`,
    description: descriptions.length ? descriptions.join('\n\n') : undefined,
    creator:     oneOrMany(values(s.object_production_person)),
    subject:     oneOrMany(subjects),
    type:        'Museum object',
    // Top-level so it appears in table column detection (as the scraper does)
    collection:  one(s.collection),
    mds: {
      uuid,
      pid,
      objectNumber,
      objectName:         many(s.object_name),
      material:           many(s.material),
      technique:          many(s.technique),
      associatedConcept:  many(s.associated_concept),
      objectHistory:      one(s.object_history_note),
      inscriptionContent: one(s.inscription_content),
      text:               many(s.text),
      creditLine:         one(s.credit_line),
      licence:            one(s.data_use_licence),
      licenceUrl:         one(s.licence_url),
      imagesAvailable:    one(s.images_potentially_available),
      dataSource:         ds?.organisation ?? ds?.name ?? ds?.code,
    },
  } satisfies UnifiedRecord
}

export function adaptMdsApiResponse(json: MdsApiSearchResponse, startIndex = 0): UnifiedRecord[] {
  return (json.data ?? []).map((r, i) => adaptMdsApiRecord(r, startIndex + i))
}

// ── Collection name resolution ───────────────────────────────────────────────

/** Collection names offered by an `autocomplete=collection:…` response. */
export function collectionCandidates(json: MdsApiSearchResponse): string[] {
  const agg = (json.autocomplete ?? []).find(a => a.name === 'collection') ?? json.autocomplete?.[0]
  return values((agg?.entries ?? []).map(e => e.value))
}

export type CollectionPick =
  | { ok: true; name: string }
  | { ok: false; message: string }

/**
 * Choose the exact collection name for what the user typed: a case-insensitive
 * exact match wins, then a sole candidate; several candidates or none is an
 * error that names them, so the user can finish the name.
 */
export function pickCollection(typed: string, candidates: string[]): CollectionPick {
  const want = typed.trim().toLowerCase()
  const exact = candidates.find(c => c.toLowerCase() === want)
  if (exact) return { ok: true, name: exact }
  if (candidates.length === 1) return { ok: true, name: candidates[0] }
  if (candidates.length === 0) return { ok: false, message: `No MDS collection matches "${typed.trim()}"` }
  const shown = candidates.slice(0, 5).join('; ')
  const more  = candidates.length > 5 ? `; +${candidates.length - 5} more` : ''
  return { ok: false, message: `"${typed.trim()}" matches ${candidates.length} collections — ${shown}${more}. Type more of the name` }
}

/** Query string for the collection-name lookup (no records needed, so size=1). */
export function buildCollectionLookupParams(typed: string): string {
  const p = new URLSearchParams()
  p.set('autocomplete', `collection:${clause(typed)}`)
  p.set('size', '1')
  return p.toString()
}

// ── Request building ─────────────────────────────────────────────────────────

export interface MdsApiQuery {
  query?:      string
  /** Exact, case-sensitive collection name → `filter=collection:((…))` */
  collection?: string
  /** Full-text query on the object name → `field=object_name:…` */
  objectName?: string
  /** Exact licence label (MDS_LICENCES) → `filter=data_use_licence:((…))` */
  licence?:    string
  /** → `filter=images_potentially_available:(public)` */
  imagesOnly?: boolean
  /** 'relevance' (omitted) or an API sort expression such as 'collection:asc' */
  sort?:       string
}

/** `;` separates field clauses in the API's syntax, so it cannot appear inside one. */
function clause(v: string | undefined): string { return (v ?? '').replace(/;/g, ' ').replace(/\s+/g, ' ').trim() }

/** The `field` parameter value, or undefined when no per-field query is set. */
export function buildMdsApiFieldParam(q: MdsApiQuery): string | undefined {
  const parts: string[] = []
  const add = (field: string, v: string | undefined) => { const c = clause(v); if (c) parts.push(`${field}:${c}`) }
  add('object_name', q.objectName)
  return parts.length ? parts.join(';') : undefined
}

/** The `filter` parameter value (exact matches, AND across fields), or undefined. */
export function buildMdsApiFilterParam(q: MdsApiQuery): string | undefined {
  const parts: string[] = []
  const add = (field: string, v: string | undefined) => { const c = clause(v); if (c) parts.push(`${field}:((${c}))`) }
  add('collection',       q.collection)
  add('data_use_licence', q.licence)
  if (q.imagesOnly) parts.push('images_potentially_available:((public))')
  return parts.length ? parts.join(';') : undefined
}

/** Every licence label in the dataset (aggregation over all 8.09M records, Nov 2026). */
export const MDS_LICENCES = [
  'CC 0', 'CC BY', 'CC BY-SA', 'CC BY-NC', 'Open Government Licence', 'Royal Armouries Non-commercial Licence',
] as const

/** Query string (no leading `?`) for GET /api/v2/search. */
export function buildMdsApiParams(q: MdsApiQuery, from: number, size: number): string {
  const p = new URLSearchParams()
  const text = (q.query ?? '').trim()
  if (text) p.set('q', text)
  const field = buildMdsApiFieldParam(q)
  if (field) p.set('field', field)
  const filter = buildMdsApiFilterParam(q)
  if (filter) p.set('filter', filter)
  if (q.sort && q.sort !== 'relevance') p.set('sort', q.sort)
  p.set('from', String(from))
  p.set('size', String(size))
  return p.toString()
}

/** Human-readable description of the search, for `_citation.query`. */
export function describeMdsApiQuery(q: MdsApiQuery): string {
  return [
    (q.query ?? '').trim() ? `q:${(q.query ?? '').trim()}` : '',
    clause(q.collection) ? `collection:${clause(q.collection)}` : '',
    buildMdsApiFieldParam(q) ?? '',
    clause(q.licence) ? `licence:${clause(q.licence)}` : '',
    q.imagesOnly ? 'public images only' : '',
    q.sort && q.sort !== 'relevance' ? `sort:${q.sort}` : '',
  ].filter(Boolean).join(', ')
}
