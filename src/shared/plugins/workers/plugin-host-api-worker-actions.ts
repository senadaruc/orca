import { PLUGIN_STATUS_BAR_API } from './plugin-host-api-status-bar'
import { PLUGIN_WORKSPACE_ACTIONS_API } from './plugin-host-api-workspace-methods'
import { PLUGIN_APPEARANCE_API } from './plugin-host-api-appearance'
import { PLUGIN_SESSION_METHODS_API } from './plugin-host-api-session-methods'
import { PLUGIN_SCREEN_SHARE_METHODS_API } from './plugin-host-api-screen-share-methods'
import { PLUGIN_WORKSPACE_GIT_API } from './plugin-host-api-workspace-git-methods'

/** Worker-only methods that act on Orca: its status bar, workspaces, terminals, agents, chats and screen shares.
 *  Spread into PLUGIN_HOST_API. */
export const PLUGIN_WORKER_ACTIONS_API = {
  ...PLUGIN_STATUS_BAR_API,
  ...PLUGIN_APPEARANCE_API,
  ...PLUGIN_WORKSPACE_ACTIONS_API,
  ...PLUGIN_WORKSPACE_GIT_API,
  ...PLUGIN_SESSION_METHODS_API,
  ...PLUGIN_SCREEN_SHARE_METHODS_API
}
