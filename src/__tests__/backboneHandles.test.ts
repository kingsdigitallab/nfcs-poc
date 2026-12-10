/**
 * Handle-contract regression net for every node on the BackboneSearchNode
 * shell. Edges in saved .nfcs.json workflows reference handle ids AND the
 * top offsets are load-bearing (CLAUDE.md gotcha 16 class): query row 0 at
 * top 51, limit row 1 at top 78, output 'results'. These tests pin the
 * layout maths and each migrated config's serialised data keys — if either
 * moves, saved workflows break silently.
 */
import { describe, it, expect, vi } from 'vitest'

// The shell imports the full nodeRunners registry (heavy transitive imports);
// the configs under test don't need it.
vi.mock('../utils/nodeRunners', () => ({ nodeRunners: {} }))

import { handleTop, filterValueKeys, type BackboneSearchConfig } from '../nodes/BackboneSearchNode'
import { ARIADNE_CONFIG } from '../nodes/ARIADNESearchNode'
import { HSDS_CONFIG } from '../nodes/HSDSSearchNode'
import { MDS_CONFIG } from '../nodes/MDSSearchNode'
import { LLDS_CONFIG } from '../nodes/LLDSSearchNode'
import { VA_CONFIG } from '../nodes/VASearchNode'
import { SMG_CONFIG } from '../nodes/SMGSearchNode'
import { BODLEIAN_CONFIG } from '../nodes/BodleianSearchNode'
import { NHM_CONFIG } from '../nodes/NHMSearchNode'
import { MDS_API_CONFIG } from '../nodes/MdsApiSearchNode'

describe('backbone handle contract', () => {
  it('wirable-row offsets are byte-identical to the pre-shell components', () => {
    expect(handleTop(0)).toBe(51)   // query
    expect(handleTop(1)).toBe(78)   // limit
  })

  it('range filters write ${key}From / ${key}To', () => {
    expect(filterValueKeys({ key: 'year', label: 'Year', kind: 'range' })).toEqual(['yearFrom', 'yearTo'])
    expect(filterValueKeys({ key: 'country', label: 'Country', kind: 'select' })).toEqual(['country'])
  })
})

/** The serialised data keys a config writes — must never change per node. */
function serialisedFilterKeys(config: BackboneSearchConfig): string[] {
  return (config.filters ?? []).flatMap(filterValueKeys)
}

describe('ARIADNE config (post-generalisation parity)', () => {
  it('keeps the exact pre-shell filter data keys, in order', () => {
    expect(serialisedFilterKeys(ARIADNE_CONFIG)).toEqual([
      'ariadneSubject', 'derivedSubject', 'nativeSubject',
      'country', 'dataType', 'temporal', 'contributor',
    ])
  })

  it('keeps dual-select sort and the fetch-all checkbox', () => {
    expect(ARIADNE_CONFIG.sort?.options.map(o => o.value)).toEqual(['_score', 'title', 'issued'])
    expect(ARIADNE_CONFIG.sort?.singleSelect).toBeUndefined()
    expect(ARIADNE_CONFIG.fetchAll).toBe(true)
    expect(ARIADNE_CONFIG.nodeType).toBe('ariadneSearch')
    expect(ARIADNE_CONFIG.queryDataKey ?? 'inlineQuery').toBe('inlineQuery')
  })
})

describe('MDS config (task-SN.2 parity)', () => {
  it('keeps the pre-shell surface: q label, inlineQuery key, no sort/filters/fetchAll', () => {
    expect(MDS_CONFIG.nodeType).toBe('mdsSearch')
    expect(MDS_CONFIG.queryLabel).toBe('q')
    expect(MDS_CONFIG.queryDataKey ?? 'inlineQuery').toBe('inlineQuery')
    expect(MDS_CONFIG.sort).toBeUndefined()
    expect(MDS_CONFIG.fetchAll).toBeUndefined()
    expect(serialisedFilterKeys(MDS_CONFIG)).toEqual([])
    expect(MDS_CONFIG.cappedAmberStatus).toBe(true)
    expect(MDS_CONFIG.footer?.caption).toContain('museumdata.uk')
  })
})

describe('LLDS config (task-SN.2 parity)', () => {
  it('keeps the pre-shell surface: useCache toggle, amber cached status, no sort/filters', () => {
    expect(LLDS_CONFIG.nodeType).toBe('lldsSearch')
    expect(LLDS_CONFIG.queryDataKey ?? 'inlineQuery').toBe('inlineQuery')
    expect(LLDS_CONFIG.sort).toBeUndefined()
    expect(LLDS_CONFIG.fetchAll).toBeUndefined()
    expect(serialisedFilterKeys(LLDS_CONFIG)).toEqual([])
    expect(LLDS_CONFIG.footer?.extraToggle?.key).toBe('useCache')
    expect(LLDS_CONFIG.footer?.extraToggle?.cachedLabel).toBe('📦 cached')
    expect(LLDS_CONFIG.statusColours?.cached).toBe('#b3862f')
  })
})

describe('V&A config (task-SN.3 parity)', () => {
  it('keeps the pre-shell serialised keys: imagesOnly, objectType, yearFrom/yearTo', () => {
    expect(VA_CONFIG.nodeType).toBe('vaSearch')
    expect(serialisedFilterKeys(VA_CONFIG)).toEqual(['imagesOnly', 'objectType', 'yearFrom', 'yearTo'])
    expect(VA_CONFIG.fetchAll).toBe(true)
    expect(VA_CONFIG.sort).toBeUndefined()
  })
})

describe('SMG config (task-SN.3 parity)', () => {
  it('keeps the pre-shell serialised keys: searchType row, museum, dateFrom/dateTo', () => {
    expect(SMG_CONFIG.nodeType).toBe('smgSearch')
    expect(SMG_CONFIG.extraBodyRow?.key).toBe('searchType')
    expect(SMG_CONFIG.extraBodyRow?.options[0]?.value).toBe('objects')  // runner default endpoint
    expect(serialisedFilterKeys(SMG_CONFIG)).toEqual(['museum', 'dateFrom', 'dateTo'])
    expect(SMG_CONFIG.fetchAll).toBe(true)
    expect(SMG_CONFIG.sort).toBeUndefined()
  })
})

describe('Bodleian config (task-SN.4 parity)', () => {
  it('keeps the pre-shell serialised fq* keys and single-select sort', () => {
    expect(BODLEIAN_CONFIG.nodeType).toBe('bodleianSearch')
    expect(serialisedFilterKeys(BODLEIAN_CONFIG)).toEqual([
      'fqCompleteness', 'fqOrigins', 'fqLanguages', 'fqMusicalNotation',
      'fqDateFrom', 'fqDateTo',
    ])
    expect(BODLEIAN_CONFIG.sort?.singleSelect).toBe(true)
    expect(BODLEIAN_CONFIG.sort?.defaultValue).toBe('relevance')
    expect(BODLEIAN_CONFIG.fetchAll).toEqual({ label: 'Fetch all (up to 500)' })
    expect(BODLEIAN_CONFIG.statusColours?.cached).toBe('#0e7490')
  })
})

describe('HSDS config (post-generalisation parity)', () => {
  it('keeps the exact pre-shell filter data keys, in order', () => {
    expect(serialisedFilterKeys(HSDS_CONFIG)).toEqual([
      'ariadneSubject', 'derivedSubject', 'nativeSubject',
      'country', 'dataType', 'temporal', 'contributor',
    ])
  })

  it('keeps dual-select sort and the fetch-all checkbox', () => {
    expect(HSDS_CONFIG.sort?.options.map(o => o.value)).toEqual(['_score', 'title', 'issued', 'modified'])
    expect(HSDS_CONFIG.fetchAll).toBe(true)
    expect(HSDS_CONFIG.nodeType).toBe('hsdsSearch')
  })
})

describe('NHM config (new node — pins its serialised surface)', () => {
  it('writes exactly the agreed filter keys, in order', () => {
    expect(NHM_CONFIG.nodeType).toBe('nhmSearch')
    expect(serialisedFilterKeys(NHM_CONFIG)).toEqual([
      'collectionCode', 'country', 'year', 'typeStatus', 'basisOfRecord',
    ])
  })
  it('resource row, single-select relevance sort, capped fetch-all, amber cap status', () => {
    expect(NHM_CONFIG.queryDataKey ?? 'inlineQuery').toBe('inlineQuery')
    expect(NHM_CONFIG.extraBodyRow?.key).toBe('resource')
    expect(NHM_CONFIG.extraBodyRow?.options.map(o => o.value)).toEqual(['specimens', 'indexlots'])
    expect(NHM_CONFIG.sort?.singleSelect).toBe(true)
    expect(NHM_CONFIG.sort?.defaultValue).toBe('relevance')
    expect(NHM_CONFIG.sort?.options.map(o => o.value)).toEqual(['relevance', 'year asc', 'year desc'])
    expect(NHM_CONFIG.fetchAll).toEqual({ label: 'Fetch all (up to 2,000)' })
    expect(NHM_CONFIG.cappedAmberStatus).toBe(true)
  })
})

describe('MDS Object Search config (API node — pins its serialised surface)', () => {
  it('writes exactly the agreed filter keys, in order, and has no apiKey row', () => {
    expect(MDS_API_CONFIG.nodeType).toBe('mdsApiSearch')
    expect(serialisedFilterKeys(MDS_API_CONFIG)).toEqual(['collection', 'objectName', 'licence', 'imagesOnly'])
    expect(MDS_API_CONFIG.extraBodyRow).toBeUndefined()
  })
  it('single-select relevance sort, capped fetch-all, amber cap status', () => {
    expect(MDS_API_CONFIG.queryDataKey ?? 'inlineQuery').toBe('inlineQuery')
    expect(MDS_API_CONFIG.sort?.singleSelect).toBe(true)
    expect(MDS_API_CONFIG.sort?.defaultValue).toBe('relevance')
    expect(MDS_API_CONFIG.sort?.options.map(o => o.value)).toEqual([
      'relevance', 'title:asc', 'collection:asc', 'object_production_date:asc', 'object_production_date:desc',
    ])
    expect(MDS_API_CONFIG.fetchAll).toEqual({ label: 'Fetch all (up to 1,000)' })
    expect(MDS_API_CONFIG.cappedAmberStatus).toBe(true)
  })
})
