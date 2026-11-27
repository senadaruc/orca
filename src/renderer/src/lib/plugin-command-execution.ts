import { toast } from 'sonner'
import type { ActivePluginCommand } from '@/store/plugin-panels'
import { translate } from '@/i18n/i18n'
import { dispatchAppCommand, type AppCommandSource } from './app-command-dispatch'
import { readIpcErrorMessage } from './ipc-error'

/** Resolves with whatever a worker handler returned; built-in actions return nothing and ignore
 *  `args`, which a worker handler receives as its first parameter. */
export async function executePluginCommand(
  command: ActivePluginCommand,
  source: AppCommandSource,
  args?: unknown
): Promise<unknown> {
  if (command.handler.type === 'built-in') {
    if (!dispatchAppCommand(command.handler.action, source)) {
      throw new Error('built-in action is unavailable in the current context')
    }
    return undefined
  }
  return window.api.plugins.invokeCommand({
    pluginKey: command.pluginKey,
    commandId: command.id,
    ...(args === undefined ? {} : { args })
  })
}

/** A command run from a click or key with no other surface: the handler's own error says why. */
export function toastPluginCommandFailure(error: unknown): void {
  toast.error(translate('auto.App.pluginCommandFailed', 'Could not run the plugin command.'), {
    description: readIpcErrorMessage(error)
  })
}
