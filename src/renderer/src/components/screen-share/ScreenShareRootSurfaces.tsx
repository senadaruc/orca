import { ScreenShareActivePill } from './ScreenShareActivePill'
import { ScreenShareLocalPreview } from './ScreenShareLocalPreview'
import { ScreenSharePickerDialog } from './ScreenSharePickerDialog'

export function ScreenShareRootSurfaces(): React.JSX.Element {
  return (
    <>
      <ScreenSharePickerDialog />
      <ScreenShareActivePill />
      {/* No transport exists yet; dev builds check the pipeline against a local preview. */}
      {import.meta.env.DEV ? <ScreenShareLocalPreview /> : null}
    </>
  )
}
