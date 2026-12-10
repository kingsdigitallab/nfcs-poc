import type { IncomingMessage, ServerResponse } from 'http'

export type ConnectNext = () => void
export type ConnectMiddleware = (
  req: IncomingMessage,
  res: ServerResponse,
  next: ConnectNext,
) => void | Promise<void>

export interface ProxyEntry {
  prefix:   string
  target:   string
  rewrite:  (path: string) => string
  headers?: Record<string, string>
  /** Name of an env var whose value is sent as `Authorization: Bearer …`. */
  bearerEnv?: string
}

export declare const PROXY_TABLE: ProxyEntry[]
export declare function proxyHeaders(
  entry: ProxyEntry,
  env?: Record<string, string | undefined>,
): Record<string, string> | undefined
export declare function makeViteProxyConfig(): Record<string, import('vite').ProxyOptions>

export declare const lldsSearchMiddleware:         ConnectMiddleware
export declare const urlProxyMiddleware:           ConnectMiddleware
export declare const imageProxyMiddleware:         ConnectMiddleware

/** Subresource policy for the Puppeteer path (exported for tests). */
export declare function checkSubresource(
  target: string,
  dnsMemo?: Map<string, Promise<{ address: string }[] | null>>,
): Promise<{ ok: boolean; reason?: string }>
