import type { BrowserProfileSetDefaultResult } from '../../../../shared/runtime-browser-contracts'
import { LOCAL_EXECUTION_HOST_ID, parseExecutionHostId } from '../../../../shared/execution-host'
import { BrowserError } from '../../../browser/browser-error'
import { browserSessionRegistry } from '../../../browser/sessions/browser-session-registry'
import { runtimeBrowserCommandsFactoryIsHeadless } from '../installation/runtime-browser-commands-factory'
import type { RuntimeBrowserCommandHost } from './browser-command-contracts'

/** Sets which of this desktop's profiles new pages from one execution host's workspaces use, as Settings does. */
export class RuntimeBrowserDefaultProfile {
  constructor(
    private readonly host: Pick<RuntimeBrowserCommandHost, 'getBrowserDefaultProfiles'>
  ) {}

  async browserProfileSetDefault(params: {
    profileId: string
    hostId?: string
  }): Promise<BrowserProfileSetDefaultResult> {
    const settings = this.host.getBrowserDefaultProfiles?.() ?? null
    if (!settings || runtimeBrowserCommandsFactoryIsHeadless()) {
      throw new BrowserError(
        'browser_error',
        'This host has no desktop browser settings; run the command on the desktop that renders the pages.'
      )
    }
    const host = parseExecutionHostId(params.hostId ?? LOCAL_EXECUTION_HOST_ID)
    if (host?.kind !== 'local' && host?.kind !== 'runtime') {
      throw new BrowserError(
        'invalid_argument',
        '--for-host must be local or runtime:<environmentId>'
      )
    }
    const profileId = params.profileId === 'default' ? null : params.profileId
    if (profileId !== null && !browserSessionRegistry.getProfile(profileId)) {
      throw new BrowserError('invalid_argument', `Browser profile ${profileId} was not found`)
    }
    // Why: the map is saved whole, so start from the saved one to keep every other host's pick.
    const { [host.id]: _replaced, ...otherHosts } = settings.read()
    settings.write(profileId ? { ...otherHosts, [host.id]: profileId } : otherHosts)
    return { hostId: host.id, profileId }
  }
}
