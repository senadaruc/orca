import { useEffect } from 'react'
import { installPluginScreenShareRequests } from '@/lib/screen-share/plugin-screen-share-requests'
import { installScreenShareTransport } from '@/lib/screen-share/screen-share-transport-routing'
import { ScreenShareActivePill } from './ScreenShareActivePill'
import { ScreenShareLocalPreview } from './ScreenShareLocalPreview'
import { ScreenSharePickerDialog } from './ScreenSharePickerDialog'

function usePluginScreenShareRequests(): void {
  useEffect(() => {
    const api = window.api.screenShare
    if (api) {
      installScreenShareTransport({ send: api.sendLoopbackSignal, onSignal: api.onLoopbackSignal })
    }
    return installPluginScreenShareRequests()
  }, [])
}

export function ScreenShareRootSurfaces(): React.JSX.Element {
  usePluginScreenShareRequests()
  return (
    <>
      <ScreenSharePickerDialog />
      <ScreenShareActivePill />
      {import.meta.env.DEV ? <ScreenShareLocalPreview /> : null}
    </>
  )
}
