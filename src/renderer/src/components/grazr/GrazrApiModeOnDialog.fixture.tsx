import { defineFixture } from '../../component-fixtures/component-fixture'
import { GrazrApiModeAttestDialog } from './GrazrApiModeAttestDialog'
import { GrazrApiModeOnDialog } from './GrazrApiModeOnDialog'

const noop = (): void => {}
const took = (): Promise<boolean> => Promise.resolve(true)

export const turnOn = defineFixture({
  width: 672,
  render: () => (
    <GrazrApiModeOnDialog
      hostLabel="This Mac"
      skippedLabels={['side']}
      busy={false}
      onTurnOn={took}
      onClose={noop}
    />
  )
})

export const attest = defineFixture({
  width: 672,
  render: () => (
    <GrazrApiModeAttestDialog
      label="side"
      busy={false}
      onConfirm={took}
      onOpenBilling={noop}
      onClose={noop}
    />
  )
})
