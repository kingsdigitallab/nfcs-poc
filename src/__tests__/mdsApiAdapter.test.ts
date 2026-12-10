import { describe, it, expect } from 'vitest'
import {
  adaptMdsApiRecord, adaptMdsApiResponse, buildMdsApiParams, buildMdsApiFieldParam,
  buildMdsApiFilterParam, pickCollection, collectionCandidates, buildCollectionLookupParams, describeMdsApiQuery, mdsApiUuid, values, type MdsApiBriefRecord,
} from '../utils/mdsApiAdapter'

const UUID = '0a1b2c3d-1111-2222-3333-444455556666'

const raw: MdsApiBriefRecord = {
  '@admin': {
    uid: UUID, uuid: 'ffffffff-0000-0000-0000-000000000000', id: 'EX:1902.7',
    data_source: { code: 'XYZ', name: 'Example Museum / Modes 01', organisation: 'Example Museum' },
  },
  summary: {
    title: ['Roman coin'],
    pid: [UUID],
    persistent_shareable_link: [`https://museumdata.uk/objects/${UUID}`],
    collection: ['Example Museum'],
    description: ['Silver denarius.', 'silver denarius.', 'Found 1902.'],
    object_name: ['coin', 'denarius'],
    object_production_person: ['Hadrian'],
    material: ['silver'],
    technique: ['struck'],
    associated_concept: ['coin', 'empire'],
    object_history_note: ['Bequest.'],
    inscription_content: ['HADRIANVS'],
    credit_line: ['Given by A. Donor'],
    data_use_licence: ['CC BY-NC'],
    licence_url: ['https://creativecommons.org/licenses/by-nc/4.0/'],
    images_potentially_available: ['public'],
  },
}

describe('values', () => {
  it('trims, drops blanks and duplicates, tolerates scalars and null', () => {
    expect(values([' a ', '', 'a', 'b'])).toEqual(['a', 'b'])
    expect(values('x')).toEqual(['x'])
    expect(values(undefined)).toEqual([])
    expect(values([1, null, {}])).toEqual(['1'])
  })
})

describe('mdsApiUuid', () => {
  it('takes the website UUID from the link, then pid, then @admin.uid — never @admin.uuid', () => {
    expect(mdsApiUuid(raw)).toBe(UUID)
    expect(mdsApiUuid({ summary: { pid: [UUID.toUpperCase()] } })).toBe(UUID)
    expect(mdsApiUuid({ '@admin': { uid: UUID } })).toBe(UUID)
    expect(mdsApiUuid({ '@admin': { uuid: 'abcdef00-0000-0000-0000-000000000000' } })).toBeUndefined()
    expect(mdsApiUuid({ summary: { persistent_shareable_link: ['https://example.org/x'] } })).toBeUndefined()
  })
})

describe('adaptMdsApiRecord', () => {
  const r = adaptMdsApiRecord(raw, 0)

  it('shares _source and the id scheme with the scraper node', () => {
    expect(r._source).toBe('mds')
    expect(r.id).toBe(`mds:${UUID}`)
    expect(r._sourceId).toBe('EX:1902.7')
    expect(r._sourceUrl).toBe(`https://museumdata.uk/objects/${UUID}`)
    expect(r._pid).toBe(r._sourceUrl)
  })

  it('maps the summary to cross-service fields', () => {
    expect(r.title).toBe('Roman coin')
    expect(r.description).toBe('Silver denarius.\n\nFound 1902.')
    expect(r.creator).toBe('Hadrian')
    expect(r.subject).toEqual(['coin', 'denarius', 'empire'])   // de-duplicated across name + concept
    expect(r.type).toBe('Museum object')
    expect(r.collection).toBe('Example Museum')
  })

  it('keeps licence, licence URL and the contributing museum on the record', () => {
    expect(r.mds).toMatchObject({
      uuid: UUID, pid: UUID, objectNumber: 'EX:1902.7',
      material: ['silver'], technique: ['struck'],
      objectHistory: 'Bequest.', inscriptionContent: 'HADRIANVS',
      creditLine: 'Given by A. Donor',
      licence: 'CC BY-NC', licenceUrl: 'https://creativecommons.org/licenses/by-nc/4.0/',
      imagesAvailable: 'public', dataSource: 'Example Museum',
    })
  })

  it('survives an empty record: indexed id, placeholder title, no undefined-array noise', () => {
    const e = adaptMdsApiRecord({}, 4)
    expect(e.id).toBe('mds:idx-4')
    expect(e.title).toBe('MDS Record 5')
    expect(e.creator).toBeUndefined()
    expect(e.subject).toBeUndefined()
    expect((e.mds as Record<string, unknown>).material).toBeUndefined()
  })

  it('falls back to the pid for the id when no UUID is present', () => {
    expect(adaptMdsApiRecord({ summary: { pid: ['p9'] } }, 0).id).toBe('mds:p9')
  })
})

describe('adaptMdsApiResponse', () => {
  it('maps data[] and offsets the fallback index; tolerates a missing array', () => {
    const out = adaptMdsApiResponse({ data: [{}, {}] }, 100)
    expect(out.map(r => r.id)).toEqual(['mds:idx-100', 'mds:idx-101'])
    expect(adaptMdsApiResponse({})).toEqual([])
  })
})

describe('collection name resolution', () => {
  it('reads candidates from the autocomplete aggregation; a no-match reply has no entries', () => {
    expect(collectionCandidates({ autocomplete: [{ name: 'collection', entries: [{ value: 'Ashmolean Museum', count: 9 }] }] }))
      .toEqual(['Ashmolean Museum'])
    expect(collectionCandidates({ autocomplete: [{ name: 'collection' }] })).toEqual([])
    expect(collectionCandidates({})).toEqual([])
  })
  it('exact (any case) wins, then a sole candidate; otherwise a named error', () => {
    const royal = ['Royal Navy Museums', 'Royal Armouries', 'The Royal Mint Museum']
    expect(pickCollection('royal armouries', royal)).toEqual({ ok: true, name: 'Royal Armouries' })
    expect(pickCollection('ashm', ['Ashmolean Museum'])).toEqual({ ok: true, name: 'Ashmolean Museum' })
    expect(pickCollection('royal', royal)).toMatchObject({ ok: false, message: expect.stringContaining('matches 3 collections — Royal Navy Museums; Royal Armouries') })
    expect(pickCollection(' zzz ', [])).toEqual({ ok: false, message: 'No MDS collection matches "zzz"' })
    const many = Array.from({ length: 8 }, (_, i) => `Museum ${i}`)
    expect(pickCollection('museum', many)).toMatchObject({ ok: false, message: expect.stringContaining('+3 more') })
  })
  it('builds the lookup request', () => {
    expect(Object.fromEntries(new URLSearchParams(buildCollectionLookupParams(' Ashmolean;  museum '))))
      .toEqual({ autocomplete: 'collection:Ashmolean museum', size: '1' })
  })
})

describe('request building', () => {
  it('sends only q/from/size for a plain query', () => {
    const p = new URLSearchParams(buildMdsApiParams({ query: ' "roman coin" -vase ', sort: 'relevance' }, 0, 20))
    expect(Object.fromEntries(p)).toEqual({ q: '"roman coin" -vase', from: '0', size: '20' })
  })

  it('builds field clauses, the image filter and sort', () => {
    const q = { query: 'coin', collection: ' British  Museum ', objectName: 'coin', licence: 'CC 0', imagesOnly: true, sort: 'collection:asc' }
    const p = new URLSearchParams(buildMdsApiParams(q, 200, 100))
    expect(p.get('field')).toBe('object_name:coin')
    expect(p.get('filter')).toBe('collection:((British Museum));data_use_licence:((CC 0));images_potentially_available:((public))')
    expect(p.get('sort')).toBe('collection:asc')
    expect(p.get('from')).toBe('200')
    expect(p.get('size')).toBe('100')
  })

  it('a semicolon in a value cannot start a new field clause', () => {
    expect(buildMdsApiFieldParam({ objectName: 'coin; title:secret' })).toBe('object_name:coin title:secret')
    expect(buildMdsApiFilterParam({ collection: 'A; licence:((x))' })).toBe('collection:((A licence:((x))))')
    expect(buildMdsApiFilterParam({ collection: 'Dorset Museum & Art Gallery' })).toBe('collection:((Dorset Museum & Art Gallery))')
    expect(buildMdsApiFieldParam({ objectName: '  ' })).toBeUndefined()
    expect(buildMdsApiFilterParam({ collection: '  ', licence: '' })).toBeUndefined()
  })

  it('describes the search for the citation', () => {
    expect(describeMdsApiQuery({ query: 'coin', collection: 'Ashmolean Museum', objectName: 'coin', licence: 'CC 0', imagesOnly: true, sort: 'collection:asc' }))
      .toBe('q:coin, collection:Ashmolean Museum, object_name:coin, licence:CC 0, public images only, sort:collection:asc')
    expect(describeMdsApiQuery({ query: '', sort: 'relevance' })).toBe('')
  })
})
