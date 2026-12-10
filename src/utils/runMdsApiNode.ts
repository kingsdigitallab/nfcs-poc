/**
 * Museum Data Service Object Search API runner (`mdsApiSearch`).
 *
 * GET /mds-api-proxy/api/v2/search — the proxy (server/proxies.mjs) adds the
 * Bearer key from MDS_API_KEY server-side, so this file never sees a key and
 * the node has no apiKey handle.
 *
 * Shape: from/size offset paging with `stats.total` — like NHM, a bespoke
 * runner over runnerHelpers.ts (not a searchRunnerFactory config). The first
 * page doubles as the total probe; pages are paced 250 ms apart and "Fetch
 * all" is capped: the API terms allow interactive search only, bulk
 * retrieval belongs to the separate Extract API.
 */
import type { Node, Edge } from '@xyflow/react'
import {
  adaptMdsApiResponse, buildMdsApiParams, describeMdsApiQuery,
  buildCollectionLookupParams, collectionCandidates, pickCollection,
  type MdsApiQuery, type MdsApiSearchResponse,
} from './mdsApiAdapter'
import type { MdsApiSearchNodeData } from '../nodes/MdsApiSearchNode'
import type { UnifiedRecord } from '../types/UnifiedRecord'
import { clearNodeResults } from '../store/resultsStore'
import { addCitation } from './citationUtils'
import { fetchWithTimeout } from './fetchWithTimeout'
import { resolveParamEdge, resolveLimit, finishRunnerSuccess, finishRunnerError } from './runnerHelpers'

export const MDS_API_SEARCH = '/mds-api-proxy/api/v2/search'
export const MDS_API_PAGE_SIZE = 100
/** Bound a "Fetch all" run: 10 pages × 100 (fair-use: interactive search, not harvesting). */
export const MDS_API_MAX_FETCH_ALL = 1_000
const PAGE_DELAY_MS = 250

export const MDS_API_KEY_MISSING =
  'MDS API key missing or rejected — set MDS_API_KEY in .env (server-side) and restart the server'

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Node data → the search description shared by every page of a run. */
export function mdsApiQueryFromData(d: Record<string, unknown>, query: string): MdsApiQuery {
  return {
    query,
    collection: str(d.collection),
    objectName: str(d.objectName),
    licence:    str(d.licence),
    imagesOnly: d.imagesOnly === true,
    sort:       str(d.sort) || 'relevance',
  }
}

/** One GET against the search endpoint; throws a readable Error on any failure. */
async function getMdsApi(params: string): Promise<MdsApiSearchResponse> {
  const url = `${MDS_API_SEARCH}?${params}`
  console.log('[MDS API] GET', url)
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } })
  if (res.status === 401 || res.status === 403) throw new Error(MDS_API_KEY_MISSING)
  let json: MdsApiSearchResponse | null = null
  try { json = await res.json() as MdsApiSearchResponse } catch { json = null }
  if (!res.ok) {
    const detail = json?.message ? ` — ${json.message}` : ''
    throw new Error(`HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}${detail}`)
  }
  // A search with no matches omits `data` entirely — `stats` is what marks a real reply.
  if (!json || (!Array.isArray(json.data) && typeof json.stats !== 'object')) {
    const detail = json?.errors?.[0]?.message ?? json?.message
    throw new Error(detail ? `MDS API: ${detail}` : 'Malformed response from the MDS API')
  }
  return json
}

const fetchMdsApiPage = (q: MdsApiQuery, from: number, size: number) =>
  getMdsApi(buildMdsApiParams(q, from, size))

/**
 * The `collection` filter is an exact, case-sensitive keyword, so resolve what
 * the user typed ("ashmolean", "Ashmolean museum") to the real name through the
 * API's case-insensitive autocomplete. Throws when it is ambiguous or unknown.
 */
async function resolveCollection(typed: string): Promise<string> {
  const pick = pickCollection(typed, collectionCandidates(await getMdsApi(buildCollectionLookupParams(typed))))
  if (!pick.ok) throw new Error(pick.message)
  return pick.name
}

export async function runMdsApiNode(
  nodeId: string,
  getNodes: () => Node[],
  edges: Edge[],
  updateNodeData: (id: string, data: Record<string, unknown>) => void,
): Promise<void> {
  const nodes = getNodes()
  const node  = nodes.find(n => n.id === nodeId)
  if (!node) return
  const d = node.data as MdsApiSearchNodeData

  clearNodeResults(nodeId)
  updateNodeData(nodeId, { status: 'loading', statusMessage: 'Loading…', count: 0, _capped: false, _total: 0 })

  try {
    const query    = (resolveParamEdge(nodeId, 'query', nodes, edges) ?? d.inlineQuery ?? '').trim()
    const limit    = resolveLimit(nodeId, nodes, edges, d.inlineLimit)
    const fetchAll = d.fetchAll ?? false
    const search   = mdsApiQueryFromData(d as Record<string, unknown>, query)

    // An unconstrained request would page through all ~8M records.
    if (!describeMdsApiQuery({ ...search, sort: 'relevance' })) {
      throw new Error('Enter a search term or set a filter')
    }

    if (search.collection?.trim()) {
      const exact = await resolveCollection(search.collection)
      // Show the user the name actually searched (and save it with the workflow).
      if (exact !== search.collection) updateNodeData(nodeId, { collection: exact })
      search.collection = exact
    }

    const citationBase = {
      service:    'Museum Data Service',
      serviceUrl: 'https://museumdata.uk',
      publisher:  'Museum Data Service',
      licence:    'Per record — set by the contributing museum (mds.licence / mds.licenceUrl)',
      query:      describeMdsApiQuery(search),
      accessDate: new Date().toISOString(),
    }

    const target = fetchAll ? MDS_API_MAX_FETCH_ALL : limit
    const all: UnifiedRecord[] = []
    let total = 0
    let from  = 0
    let page  = 0

    while (true) {
      const pageSize = Math.min(MDS_API_PAGE_SIZE, target - all.length)
      if (pageSize <= 0) break
      if (page > 0) {
        const pageCount = Math.ceil(Math.min(target, total) / MDS_API_PAGE_SIZE)
        updateNodeData(nodeId, { statusMessage: `Page ${page + 1}/${pageCount} (${all.length} fetched)…` })
      }
      const json = await fetchMdsApiPage(search, from, pageSize)
      total = typeof json.stats?.total === 'number' ? json.stats.total : 0
      const batch = adaptMdsApiResponse(json, all.length)
      all.push(...batch)
      page++
      // A page shorter than requested is not a stop signal (the API's maximum
      // `size` is undocumented) — advance by what was actually served.
      if (batch.length === 0 || all.length >= Math.min(target, total)) break
      from += batch.length
      await sleep(PAGE_DELAY_MS)
    }

    const cited = addCitation(all as Record<string, unknown>[], citationBase)
    finishRunnerSuccess(nodeId, cited, total, updateNodeData)

    const shortServed = all.length < Math.min(target, total)
    const capped      = shortServed || (fetchAll && total > all.length)
    const reason      = shortServed ? 'service returned fewer than requested' : 'ALL limit'
    updateNodeData(nodeId, capped
      ? { statusMessage: `⚠ capped at ${all.length.toLocaleString()} of ${total.toLocaleString()} (${reason})`, _capped: true, _total: total }
      : { statusMessage: `✓ ${all.length.toLocaleString()} of ${total.toLocaleString()}`, _capped: false, _total: total })
  } catch (err) {
    finishRunnerError(nodeId, err, updateNodeData, '[MDS API]')
  }
}
