import { describe, expect, it } from 'vitest'
import { isPublicWebUrl } from './browser-public-url'

describe('isPublicWebUrl', () => {
  it.each([
    ['https://claude.ai/new', true],
    ['http://example.com:8080/x', true],
    ['https://8.8.8.8/', true],
    ['https://[2606:4700::1111]/', true],
    ['http://localhost:3000/', false],
    ['http://app.localhost/', false],
    ['http://127.0.0.1:5173/', false],
    ['http://0.0.0.0:8000/', false],
    ['http://[::1]:3000/', false],
    ['http://10.1.2.3/', false],
    ['http://172.20.0.1/', false],
    ['http://192.168.1.10/', false],
    ['http://169.254.169.254/', false],
    ['http://100.64.46.66:6768/', false],
    ['http://[fd7a:115c:a1e0::1]/', false],
    ['http://[fe80::1]/', false],
    ['http://[::ffff:127.0.0.1]/', false],
    ['http://[::]/', false],
    ['http://[64:ff9b::7f00:1]/', false],
    ['http://[2002:7f00:1::]/', false],
    ['http://[fd00::1]/', false],
    ['https://[2606:4700:4700::1111]/', true],
    ['http://devbox/', false],
    ['http://printer.local/', false],
    ['http://api.internal/', false],
    ['https://box.tail1234.ts.net/', false],
    ['file:///etc/hosts', false],
    ['not a url', false]
  ])('%s → %s', (url, expected) => {
    expect(isPublicWebUrl(url)).toBe(expected)
  })
})
