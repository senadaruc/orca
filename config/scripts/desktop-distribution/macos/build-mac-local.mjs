import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ORCAD_TEMPLATE_MANIFEST_FILENAME } from '../../../../src/shared/orcad-artifacts.ts'
import { COMPAT_SERVER_TARGETS } from '../../../../src/shared/node-runtime-pin.ts'

/**
 * Without a template the app never updates paired servers, so a local build requires one unless
 * ORCA_REQUIRE_ORCAD_TEMPLATE=0; packaging verifies only the targets the local template carries.
 */
export function localOrcadTemplateEnv(
  env = process.env,
  manifestPath = resolve('out', 'orcad-template', ORCAD_TEMPLATE_MANIFEST_FILENAME)
) {
  if (!existsSync(manifestPath)) {
    if (env.ORCA_REQUIRE_ORCAD_TEMPLATE === '0') {
      return {}
    }
    throw new Error(
      `${manifestPath} is missing, so this build could not update Orca servers on SSH hosts. ` +
        'Build the template first (build-orcad-template.mjs --targets linux-x64-glibc on a Linux ' +
        'host, then copy out/orcad-template here), or set ORCA_REQUIRE_ORCAD_TEMPLATE=0.'
    )
  }
  const targets = Object.keys(JSON.parse(readFileSync(manifestPath, 'utf8')).targets ?? {}).filter(
    (target) => !COMPAT_SERVER_TARGETS.includes(target)
  )
  if (targets.length === 0) {
    throw new Error(`${manifestPath} lists no server targets.`)
  }
  return {
    ORCA_REQUIRE_ORCAD_TEMPLATE: env.ORCA_REQUIRE_ORCAD_TEMPLATE ?? '1',
    ORCA_LOCAL_ORCAD_TEMPLATE_TARGETS: targets.join(',')
  }
}

export function createLocalBuildVersion(baseVersion, timestamp, commit) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(baseVersion)) {
    throw new Error(`Package version is not valid semver: ${baseVersion}`)
  }
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new Error('Local build timestamp is invalid.')
  }
  const sanitizedCommit = commit.replace(/[^0-9A-Za-z-]/g, '').slice(0, 12)
  if (!sanitizedCommit) {
    throw new Error('Git commit identity is empty.')
  }
  const suffix = `local.${timestamp}.${sanitizedCommit}`
  return baseVersion.includes('-') ? `${baseVersion}.${suffix}` : `${baseVersion}-${suffix}`
}

export function getLocalBuildIdentity() {
  const packageJson = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
  const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    encoding: 'utf8'
  }).trim()
  return {
    commit,
    version: createLocalBuildVersion(packageJson.version, Date.now(), commit)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const identity = getLocalBuildIdentity()
  const templateEnv = localOrcadTemplateEnv()
  console.log(`[build:mac] local update version ${identity.version}`)
  console.log(
    `[build:mac] orcad template targets: ${templateEnv.ORCA_LOCAL_ORCAD_TEMPLATE_TARGETS ?? 'none'}`
  )
  execFileSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    [
      'exec',
      'electron-builder',
      '--config',
      'config/electron-builder.config.cjs',
      '--mac',
      // Local-only: ORCA_LOCAL_HOST_ARCH=1 packages just the host slice.
      ...(process.env.ORCA_LOCAL_HOST_ARCH === '1'
        ? [process.arch === 'arm64' ? '--arm64' : '--x64']
        : [])
    ],
    {
      env: {
        ...process.env,
        ...templateEnv,
        ORCA_BUILD_COMMIT: identity.commit,
        ORCA_LOCAL_BUILD_VERSION: identity.version
      },
      stdio: 'inherit'
    }
  )
}
