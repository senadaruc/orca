import { describe, expect, it } from 'vitest'
import {
  hostRpc,
  pluginServerWorkspaceId,
  routePluginSession,
  routePluginWorkspace,
  type PluginPairedServers
} from './plugin-host-server-routing'

const server = { kind: 'server', environmentId: 'env-1', hostId: 'runtime:env-1' }

describe('plugin host routing', () => {
  it('sends a server workspace id to that server as its own selector', () => {
    expect(pluginServerWorkspaceId('env-1', 'repo-1::/srv/app')).toBe(
      'identity:runtime:env-1|repo-1::/srv/app'
    )
    expect(routePluginWorkspace('identity:runtime:env-1|repo-1::/srv/app')).toEqual({
      route: server,
      selector: 'id:repo-1::/srv/app'
    })
  })

  it('keeps this machine’s ids, legacy SSH ones included, on the local runtime', () => {
    expect(routePluginWorkspace('identity:local|repo-1::/Users/me/app')).toEqual({
      route: { kind: 'local' },
      selector: 'identity:local|repo-1::/Users/me/app'
    })
    expect(routePluginWorkspace('identity:ssh:box|repo-1::/srv/app').route).toEqual({
      kind: 'local'
    })
    expect(routePluginWorkspace('repo-1::/Users/me/app')).toEqual({
      route: { kind: 'local' },
      selector: 'id:repo-1::/Users/me/app'
    })
  })

  it('routes a server chat id to the server under its own id', () => {
    expect(routePluginSession('runtime:env-1|claude:1234')).toEqual({
      route: server,
      sessionId: 'claude:1234'
    })
    expect(routePluginSession('claude:1234')).toEqual({
      route: { kind: 'local' },
      sessionId: 'claude:1234'
    })
  })

  it('says a server without the method needs updating', async () => {
    const pairedServers: PluginPairedServers = {
      list: () => [{ id: 'env-1', name: 'cloud-dev', reachable: true }],
      call: async () => ({
        id: '1',
        ok: false,
        error: { code: 'method_not_found', message: 'Unknown method: git.runSteps' }
      })
    }
    await expect(
      hostRpc(
        { pairedServers },
        { kind: 'server', environmentId: 'env-1', hostId: 'runtime:env-1' }
      )('git.runSteps', {})
    ).rejects.toThrow(/^host_update_required: /)
  })
})
