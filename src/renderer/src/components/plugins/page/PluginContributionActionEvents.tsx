import { Zap } from 'lucide-react'
import type { PluginHostListEntry } from '../../../../../preload/api-types'
import type { PluginEventName } from '../../../../../shared/plugins/contributions/plugin-event-contribution'
import { translate } from '@/i18n/i18n'
import { DetailRow } from './PluginDetailSections'
import { useInstalledPluginManifest } from '../state/use-plugin-contribution-source'

/** Events a worker plugin subscribed to; the host entry doesn't carry them, so read its manifest. */
export function usePluginWorkerEvents(plugin: PluginHostListEntry | null): PluginEventName[] {
  const manifest = useInstalledPluginManifest(plugin?.hasWorker ? plugin : null)
  // Why dedupe: one row per event name, even if a manifest lists the same event twice.
  return [...new Set(manifest?.contributes.events.map((event) => event.on) ?? [])]
}

function eventTitle(event: PluginEventName): string {
  switch (event) {
    case 'workspace.created':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.worktreeCreated',
        'When a workspace is created'
      )
    case 'workspace.removed':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.worktreeRemoved',
        'When a workspace is removed'
      )
    case 'agent.status.changed':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.agentStatusChanged',
        'When an agent’s status changes'
      )
    case 'workspace.changed':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.workspaceChanged',
        'When you switch workspace or its terminals change'
      )
    case 'agent.session.changed':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.agentSessionChanged',
        'When an agent chat changes'
      )
    case 'screen.share.state':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.screenShareState',
        'When its screen share goes live or reconnects'
      )
    case 'screen.share.ended':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.screenShareEnded',
        'When its screen share stops'
      )
    case 'screen.view.ended':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.screenViewEnded',
        'When the screen share viewer it opened stops'
      )
    case 'screen.share.media_needed':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.screenShareMediaNeeded',
        'When its screen share needs a media server token'
      )
    case 'screen.view.media_needed':
      return translate(
        'auto.components.settings.PluginContributionActionEvents.screenViewMediaNeeded',
        'When the screen share viewer it opened needs a media server token'
      )
  }
}

/** One event subscription, in plain words; nothing to click, Orca delivers it on its own. */
export function PluginContributionEventRow({
  event
}: {
  event: PluginEventName
}): React.JSX.Element {
  return (
    <DetailRow
      icon={<Zap />}
      title={eventTitle(event)}
      detail={`${translate(
        'auto.components.settings.PluginContributionActionEvents.detail',
        'Background code runs'
      )} · ${event}`}
    />
  )
}
