import { defineFixture } from '../../component-fixtures/component-fixture'
import { LinkActionPopover } from './LinkActionPopover'
import type { LinkActionRequest } from './link-action-request'

const noop = (): void => {}

const mergeRequestLink: LinkActionRequest = {
  anchorX: 16,
  anchorY: 300,
  destination: 'https://gitlab.com/acme/app/-/merge_requests/2935',
  kind: 'url',
  primary: { orcaView: true, label: 'Open in Orca', run: noop },
  alternate: { external: true, label: 'System Browser', run: noop },
  secondaryActions: [
    { external: false, label: 'Orca Browser', run: noop },
    { label: 'Open in new tab', run: noop }
  ],
  restoreFocus: noop
}

export const withPluginSection = defineFixture({
  width: 420,
  render: () => (
    <div className="h-[320px] bg-background">
      <LinkActionPopover
        request={mergeRequestLink}
        onClose={noop}
        actionGroups={[
          {
            key: 'git-control',
            label: 'Git Control',
            actions: [
              { key: 'git-control/open', plugin: true, label: 'Open in Git Control', run: noop }
            ]
          }
        ]}
      />
    </div>
  )
})

export const pluginPrimary = defineFixture({
  width: 420,
  render: () => (
    <div className="h-[320px] bg-background">
      <LinkActionPopover
        request={{
          ...mergeRequestLink,
          primary: { plugin: true, label: 'Open in Git Control', run: noop }
        }}
        onClose={noop}
      />
    </div>
  )
})
