import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Node, Edge } from '@xyflow/react'
import { runMdsApiNode, MDS_API_SEARCH, MDS_API_MAX_FETCH_ALL, MDS_API_KEY_MISSING } from '../utils/runMdsApiNode'
import { getNodeResults, setNodeResults, clearNodeResults } from '../store/resultsStore'
import { PROXY_TABLE, proxyHeaders } from '../../server/proxies.mjs'

const makeNode = (id: string, data: Record<string, unknown>, type = 'mdsApiSearch'): Node =>
  ({ id, type, position: { x: 0, y: 0 }, data })

const baseData = {
  inlineQuery: 'stonehenge', inlineLimit: '20', fetchAll: false, sort: 'relevance',
  collection: '', objectName: '', licence: '', imagesOnly: false,
}

/** Fake MDS API holding `total` records; `maxSize` models an undocumented server page cap. */
function mockMds(total: number, maxSize = 100, collections: string[] = ['Salisbury Museum']) {
  const calls: URLSearchParams[] = []
  const lookups: string[] = []
  const inits: (RequestInit | undefined)[] = []
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url), 'http://localhost')
    expect(u.pathname).toBe(MDS_API_SEARCH)
    const ac = u.searchParams.get('autocomplete')
    if (ac) {
      lookups.push(ac)
      const typed = ac.replace(/^collection:/, '').toLowerCase()
      const hits = collections.filter(c => c.toLowerCase().split(/\s+/).some(w => w.startsWith(typed)) || c.toLowerCase().startsWith(typed))
      // The live API omits `entries` when nothing matches.
      const agg = hits.length ? { name: 'collection', entries: hits.map(value => ({ value, count: 1 })) } : { name: 'collection' }
      return new Response(JSON.stringify({ data: [], stats: { total: 1 }, autocomplete: [agg] }), { status: 200 })
    }
    calls.push(u.searchParams)
    inits.push(init)
    const from = Number(u.searchParams.get('from'))
    const size = Math.min(Number(u.searchParams.get('size')), maxSize)
    const data = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => ({
      summary: { title: [`Object ${from + i + 1}`], pid: [`p${from + i + 1}`], data_use_licence: ['CC0'] },
    }))
    // The live API omits `data` altogether when nothing matches.
    const body = total === 0
      ? { stats: { total: 0, results: 0 }, found: false }
      : { data, stats: { total, results: data.length }, found: true }
    return new Response(JSON.stringify(body), { status: 200 })
  })
  return { fetchMock, calls, inits, lookups }
}

async function run(data: Record<string, unknown>, extraNodes: Node[] = [], edges: Edge[] = []) {
  const nodes = [makeNode('n1', data), ...extraNodes]
  const updates: Record<string, unknown>[] = []
  await runMdsApiNode('n1', () => nodes, edges, (_, d) => updates.push(d))
  const last = updates.reduce((acc, u) => ({ ...acc, ...u }), {} as Record<string, unknown>)
  return { updates, last }
}

beforeEach(() => {
  clearNodeResults('n1')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('runMdsApiNode', () => {
  it('limit 20 → one GET through the proxy, no key sent by the client; records adapted + cited', async () => {
    const { fetchMock, calls, inits } = mockMds(142)
    vi.stubGlobal('fetch', fetchMock)
    const { last } = await run(baseData)
    expect(calls).toHaveLength(1)
    expect(Object.fromEntries(calls[0])).toEqual({ q: 'stonehenge', from: '0', size: '20' })
    expect(JSON.stringify(inits[0]?.headers ?? {})).not.toMatch(/authorization/i)
    const recs = getNodeResults('n1') as Record<string, unknown>[]
    expect(recs).toHaveLength(20)
    expect(recs[0]).toMatchObject({ id: 'mds:p1', _source: 'mds', title: 'Object 1' })
    expect(recs[0]._citation).toMatchObject({ service: 'Museum Data Service', query: 'q:stonehenge' })
    expect((recs[0].mds as Record<string, unknown>).licence).toBe('CC0')
    expect(last).toMatchObject({ status: 'success', count: 142, _capped: false, _total: 142, statusMessage: '✓ 20 of 142' })
  })

  it('pages with from/size and stops at the limit', async () => {
    vi.useFakeTimers()
    const { fetchMock, calls } = mockMds(5000)
    vi.stubGlobal('fetch', fetchMock)
    const p = run({ ...baseData, inlineLimit: '250' })
    await vi.runAllTimersAsync()
    const { last } = await p
    expect(calls.map(c => [c.get('from'), c.get('size')])).toEqual([['0', '100'], ['100', '100'], ['200', '50']])
    expect(getNodeResults('n1')).toHaveLength(250)
    expect(last).toMatchObject({ status: 'success', _capped: false })
  })

  it('Fetch all is capped and says so in amber', async () => {
    vi.useFakeTimers()
    const { fetchMock, calls } = mockMds(5000)
    vi.stubGlobal('fetch', fetchMock)
    const p = run({ ...baseData, fetchAll: true })
    await vi.runAllTimersAsync()
    const { last } = await p
    expect(calls).toHaveLength(MDS_API_MAX_FETCH_ALL / 100)
    expect(getNodeResults('n1')).toHaveLength(MDS_API_MAX_FETCH_ALL)
    expect(last).toMatchObject({ status: 'success', _capped: true, _total: 5000 })
    expect(String(last.statusMessage)).toContain('capped at 1,000 of 5,000')
  })

  it('a server page cap smaller than requested loses no records', async () => {
    vi.useFakeTimers()
    const { fetchMock, calls } = mockMds(90, 40)
    vi.stubGlobal('fetch', fetchMock)
    const p = run({ ...baseData, inlineLimit: '90' })
    await vi.runAllTimersAsync()
    await p
    expect(calls.map(c => c.get('from'))).toEqual(['0', '40', '80'])
    const ids = (getNodeResults('n1') as { id: string }[]).map(r => r.id)
    expect(new Set(ids).size).toBe(90)
  })

  it('filters, sort and wired params reach the request', async () => {
    const { fetchMock, calls } = mockMds(3)
    vi.stubGlobal('fetch', fetchMock)
    const params = [makeNode('q', { value: 'axe' }, 'param'), makeNode('l', { value: '2' }, 'param')]
    const edges = [
      { id: 'e1', source: 'q', target: 'n1', targetHandle: 'query' },
      { id: 'e2', source: 'l', target: 'n1', targetHandle: 'limit' },
    ] as Edge[]
    await run({ ...baseData, collection: 'Salisbury Museum', imagesOnly: true, sort: 'collection:asc' }, params, edges)
    expect(Object.fromEntries(calls[0])).toEqual({
      q: 'axe', filter: 'collection:((Salisbury Museum));images_potentially_available:((public))',
      sort: 'collection:asc', from: '0', size: '2',
    })
  })

  it('a filter alone is a valid search; nothing at all is refused without a request', async () => {
    const { fetchMock, calls } = mockMds(3)
    vi.stubGlobal('fetch', fetchMock)
    await run({ ...baseData, inlineQuery: '', objectName: 'coin' })
    expect(calls).toHaveLength(1)
    const { last } = await run({ ...baseData, inlineQuery: '  ' })
    expect(calls).toHaveLength(1)
    expect(last).toMatchObject({ status: 'error', statusMessage: '✗ Enter a search term or set a filter' })
  })

  it('401 names the missing server-side key and clears earlier results', async () => {
    setNodeResults('n1', [{ id: 'stale' }])
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })))
    const { last } = await run(baseData)
    expect(last).toMatchObject({ status: 'error', statusMessage: `✗ ${MDS_API_KEY_MISSING}` })
    expect(getNodeResults('n1') ?? []).toHaveLength(0)
  })

  it('HTTP errors surface the API message; malformed bodies and network failures never throw', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ status_code: 400, message: 'Unknown field: foo' }), { status: 400 })))
    expect((await run(baseData)).last.statusMessage).toBe('✗ HTTP 400 — Unknown field: foo')

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })))
    expect((await run(baseData)).last).toMatchObject({ status: 'error' })

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
    expect((await run(baseData)).last).toMatchObject({ status: 'error', statusMessage: '✗ network down' })
  })

  it('resolves a loosely typed collection to its exact name before searching, and writes it back', async () => {
    const { fetchMock, calls, lookups } = mockMds(3, 100, ['Ashmolean Museum', 'Fitzwilliam Museum'])
    vi.stubGlobal('fetch', fetchMock)
    const { updates, last } = await run({ ...baseData, inlineQuery: 'statue', collection: 'Ashmolean museum' })
    expect(lookups).toEqual(['collection:Ashmolean museum'])
    expect(calls[0].get('filter')).toBe('collection:((Ashmolean Museum))')
    expect(updates).toContainEqual({ collection: 'Ashmolean Museum' })
    expect(last.status).toBe('success')
    expect((getNodeResults('n1') as Record<string, { query?: string }>[])[0]._citation.query).toContain('collection:Ashmolean Museum')
  })

  it('an ambiguous or unknown collection is an error naming the candidates, with no search sent', async () => {
    const { fetchMock, calls } = mockMds(3, 100, ['Ashmolean Museum', 'Fitzwilliam Museum'])
    vi.stubGlobal('fetch', fetchMock)
    const amb = await run({ ...baseData, collection: 'museum' })
    expect(amb.last.status).toBe('error')
    expect(String(amb.last.statusMessage)).toContain('matches 2 collections — Ashmolean Museum; Fitzwilliam Museum')
    const none = await run({ ...baseData, collection: 'zzz' })
    expect(none.last.statusMessage).toBe('✗ No MDS collection matches "zzz"')
    expect(calls).toHaveLength(0)
  })

  it('no matches → success with zero records', async () => {
    const { fetchMock } = mockMds(0)
    vi.stubGlobal('fetch', fetchMock)
    const { last } = await run(baseData)
    expect(last).toMatchObject({ status: 'success', count: 0, _capped: false, statusMessage: '✓ 0 of 0' })
  })
})

describe('/mds-api-proxy key injection (server/proxies.mjs)', () => {
  const entry = PROXY_TABLE.find(e => e.prefix === '/mds-api-proxy')!

  it('targets the API host and strips the prefix', () => {
    expect(entry.target).toBe('https://api.museumdata.uk')
    expect(entry.rewrite('/mds-api-proxy/api/v2/search?q=x')).toBe('/api/v2/search?q=x')
    expect(entry.bearerEnv).toBe('MDS_API_KEY')
  })

  it('adds the Bearer header only when the env var is set, read at call time', () => {
    expect(proxyHeaders(entry, {})).toEqual({ Accept: 'application/json' })
    expect(proxyHeaders(entry, { MDS_API_KEY: '   ' })).toEqual({ Accept: 'application/json' })
    expect(proxyHeaders(entry, { MDS_API_KEY: ' abc123 ' }))
      .toEqual({ Accept: 'application/json', Authorization: 'Bearer abc123' })
  })

  it('leaves every other proxy without an Authorization header', () => {
    for (const e of PROXY_TABLE.filter(x => x !== entry)) {
      expect(e.bearerEnv).toBeUndefined()
      expect(proxyHeaders(e, { MDS_API_KEY: 'abc123' })?.Authorization).toBeUndefined()
    }
  })
})
