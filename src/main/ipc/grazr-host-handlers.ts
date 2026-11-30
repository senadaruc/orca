import { ipcMain } from 'electron'
import { z } from 'zod'
import type { GrazrApi } from '../../shared/grazr-api-types'
import { GrazrHostRefSchema } from '../../shared/grazr-host'

// The per-host engine verbs the Claude Accounts dialog runs.

export const HostArgs = z.object({ host: GrazrHostRefSchema }).strict()
const SwapArgs = HostArgs.extend({ name: z.string().min(1).optional() }).strict()
const SetEnabledArgs = HostArgs.extend({ enabled: z.boolean() }).strict()
const InstallArgs = HostArgs.extend({ force: z.boolean() }).strict()
const SetAccountsArgs = HostArgs.extend({ names: z.array(z.string().min(1)) }).strict()
const RemoveAccountArgs = HostArgs.extend({ name: z.string().min(1) }).strict()

export function registerGrazrHandlers(grazr: GrazrApi): void {
  ipcMain.handle('grazr:status', (_event, args: unknown) => grazr.status(HostArgs.parse(args).host))
  ipcMain.handle('grazr:refresh', (_event, args: unknown) =>
    grazr.refresh(HostArgs.parse(args).host)
  )
  ipcMain.handle('grazr:swap', (_event, args: unknown) => {
    const parsed = SwapArgs.parse(args)
    return grazr.swap(parsed.host, parsed.name)
  })
  ipcMain.handle('grazr:setEnabled', (_event, args: unknown) => {
    const parsed = SetEnabledArgs.parse(args)
    return grazr.setEnabled(parsed.host, parsed.enabled)
  })
  ipcMain.handle('grazr:setAccounts', (_event, args: unknown) => {
    const parsed = SetAccountsArgs.parse(args)
    return grazr.setAccounts(parsed.host, parsed.names)
  })
  ipcMain.handle('grazr:removeAccount', (_event, args: unknown) => {
    const parsed = RemoveAccountArgs.parse(args)
    return grazr.removeAccount(parsed.host, parsed.name)
  })
  ipcMain.handle('grazr:install', (_event, args: unknown) => {
    const parsed = InstallArgs.parse(args)
    return grazr.install(parsed.host, parsed.force)
  })
  ipcMain.handle('grazr:uninstall', (_event, args: unknown) =>
    grazr.uninstall(HostArgs.parse(args).host)
  )
  ipcMain.handle('grazr:deploy', (_event, args: unknown) => grazr.deploy(HostArgs.parse(args).host))
  ipcMain.handle('grazr:enrolCommand', (_event, args: unknown) =>
    grazr.enrolCommand(HostArgs.parse(args).host)
  )
  ipcMain.handle('grazr:drainNotices', (_event, args: unknown) =>
    grazr.drainNotices(HostArgs.parse(args).host)
  )
}
