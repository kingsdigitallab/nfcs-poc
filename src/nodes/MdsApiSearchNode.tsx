/**
 * MDS Object Search node — the Museum Data Service's keyed JSON Object Search
 * API (v2), as an alternative to the HTML-scraper node (MDSSearchNode).
 * Thin config over BackboneSearchNode: handle ids/positions live in the shell
 * (query row 0, limit row 1, output `results`).
 *
 * There is deliberately NO apiKey row or handle: the key is server-side
 * (MDS_API_KEY, attached by /mds-api-proxy), so it never reaches node data,
 * saved workflows or the bundle.
 */
import type { NodeProps } from '@xyflow/react'
import { BackboneSearchNode, type BackboneSearchConfig } from './BackboneSearchNode'
import { NODE_IDENTITY, deriveBackboneTheme } from '../styles/theme'
import type { UnifiedRecord } from '../types/UnifiedRecord'
import { MDS_LICENCES } from '../utils/mdsApiAdapter'

export type MdsApiStatus = 'idle' | 'loading' | 'success' | 'error' | 'cached'

export interface MdsApiSearchNodeData {
  inlineQuery:   string
  inlineLimit:   string
  fetchAll:      boolean
  /** 'relevance' omits `sort`; otherwise an API sort expression ('collection:asc') */
  sort:          string
  // Filters panel — collection / licence / images are exact `filter=` matches
  // (the runner resolves a typed collection to its exact name first and writes
  // it back here); object name is a full-text `field=` query
  collection:    string
  objectName:    string
  licence:       string
  imagesOnly:    boolean
  useFixture?:   boolean
  status:        MdsApiStatus
  statusMessage: string
  results:       UnifiedRecord[] | undefined
  count:         number
  _capped?:      boolean
  _total?:       number
  [key: string]: unknown
}

export const MDS_API_CONFIG: BackboneSearchConfig = {
  nodeType: 'mdsApiSearch',
  title:    'MDS Object Search',
  theme: deriveBackboneTheme(NODE_IDENTITY.mdsApiSearch),
  queryPlaceholder: 'e.g. "roman coin" -vase',
  fetchAll: { label: 'Fetch all (up to 1,000)' },
  sort: {
    singleSelect: true,
    defaultValue: 'relevance',
    options: [
      { value: 'relevance',                   label: 'Relevance' },
      { value: 'title:asc',                   label: 'Title A→Z' },
      { value: 'collection:asc',              label: 'Collection A→Z' },
      { value: 'object_production_date:asc',  label: 'Production date ↑' },
      { value: 'object_production_date:desc', label: 'Production date ↓' },
    ],
  },
  filters: [
    { key: 'collection', label: 'Collection',  kind: 'text', placeholder: 'museum name, e.g. ashmolean' },
    { key: 'objectName', label: 'Object name', kind: 'text', placeholder: 'e.g. coin' },
    { key: 'licence',    label: 'Licence',     kind: 'select', options: ['', ...MDS_LICENCES] },
    { key: 'imagesOnly', label: 'Public images only', kind: 'checkbox' },
  ],
  footer: { caption: 'Museum Data Service — Object Search API' },
  cappedAmberStatus: true,
}

export function MdsApiSearchNode(props: NodeProps) {
  return <BackboneSearchNode {...props} config={MDS_API_CONFIG} />
}
