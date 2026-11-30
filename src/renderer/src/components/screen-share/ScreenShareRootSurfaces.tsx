import { useEffect } from 'react'
import { createLoopbackScreenShareTransport } from '@/lib/screen-share/loopback-screen-share-transport'
import { installPluginScreenShareRequests } from '@/lib/screen-share/plugin-screen-share-requests'
import { registerScreenShareTransport } from '@/lib/screen-share/screen-share-transport-registry'
import { ScreenShareActivePill } from './ScreenShareActivePill'
import { ScreenShareLocalPreview } from './ScreenShareLocalPreview'
import { ScreenSharePickerDialog } from './ScreenSharePickerDialog'

function usePluginScreenShareRequests(): void {
  useEffect(() => {
    const api = window.api.screenShare
    // No media server transport ships yet; dev builds publish to a same-machine loopback.
    if (import.meta.env.DEV && api) {
      registerScreenShareTransport(
        createLoopbackScreenShareTransport({
          send: api.sendLoopbackSignal,
          onSignal: api.onLoopbackSignal
        })
      )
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
