import { isEligibleLocalCertificateHost, isWildcardBindHost } from './browser-url'

const IPV4_PATTERN =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/

// Names that only resolve inside a private network; `.ts.net` is Tailscale MagicDNS.
const PRIVATE_NAME_SUFFIXES = ['.local', '.internal', '.lan', '.home.arpa', '.ts.net']

/** Loopback, unspecified, RFC 1918, link-local and CGNAT (incl. Tailscale) IPv4 addresses. */
export function isPrivateIpv4Host(host: string): boolean {
  if (!IPV4_PATTERN.test(host)) {
    return false
  }
  const [first = 0, second = 0] = host.split('.').map(Number)
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) || // CGNAT, incl. Tailscale
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 169 && second === 254) ||
    (first === 192 && second === 168)
  )
}

function isPrivateIpv6Host(host: string): boolean {
  const mappedIpv4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host)?.[1]
  if (mappedIpv4) {
    return isPrivateIpv4Host(mappedIpv4)
  }
  // Unique-local fc00::/7 and link-local fe80::/10.
  return /^f[cd][0-9a-f]{0,2}:/.test(host) || /^fe[89ab][0-9a-f]?:/.test(host)
}

/** An http(s) URL whose host anyone on the internet reaches the same way: not loopback, a private
 *  or link-local address, or a single-label or private-network name. */
export function isPublicWebUrl(rawUrl: string): boolean {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false
  }
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
  if (!host || isEligibleLocalCertificateHost(host) || isWildcardBindHost(host)) {
    return false
  }
  if (host.includes(':')) {
    return !isPrivateIpv6Host(host)
  }
  if (IPV4_PATTERN.test(host)) {
    return !isPrivateIpv4Host(host)
  }
  return host.includes('.') && !PRIVATE_NAME_SUFFIXES.some((suffix) => host.endsWith(suffix))
}
