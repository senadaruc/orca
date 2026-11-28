const SCP_LIKE_REMOTE = /^[\w.-]+@[\w.-]+:[^?#@]+$/
const REMOTE_PROTOCOLS = new Set(['https:', 'http:', 'ssh:', 'git+ssh:', 'git:', 'file:'])
const SSH_PROTOCOLS = new Set(['ssh:', 'git+ssh:'])

/**
 * A git remote rebuilt from parts that never carry a credential: protocol, host and path, plus
 * the user of an ssh URL. Undefined when the remote is not one of those shapes.
 */
export function pluginGitRemoteUrl(remote: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(remote)
  } catch {
    // scp-like `git@host:owner/repo.git` names an ssh user, not a credential.
    return SCP_LIKE_REMOTE.test(remote) ? remote : undefined
  }
  if (!REMOTE_PROTOCOLS.has(parsed.protocol) || (!parsed.host && parsed.protocol !== 'file:')) {
    return undefined
  }
  const user = SSH_PROTOCOLS.has(parsed.protocol) && parsed.username ? `${parsed.username}@` : ''
  return `${parsed.protocol}//${user}${parsed.host}${parsed.pathname}`
}

// `scheme://userinfo@`: a token or password git may echo in an error.
const URL_USERINFO = /\b([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^\s/@]+)@/g

/**
 * Text with the userinfo of every URL in it removed; an ssh URL keeps a bare user name, which is
 * not a credential, and scp-like `git@host:path` is left as it is.
 */
export function withoutUrlCredentials(text: string): string {
  return text.replace(URL_USERINFO, (match, scheme: string, userinfo: string) =>
    /^(?:git\+)?ssh:\/\/$/i.test(scheme) && !userinfo.includes(':') ? match : scheme
  )
}
