import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { translate } from '@/i18n/i18n'
import { ScreenShareCaptureError } from '@/lib/screen-share/screen-share-capture'
import {
  listScreenSharePanes,
  type ScreenSharePaneOption
} from '@/lib/screen-share/screen-share-pane-targets'
import { toast } from 'sonner'
import { ScreenShareAttributedText, ScreenShareTargetNameLabel } from './ScreenShareTargetNameLabel'
import {
  closeScreenSharePicker,
  startScreenShare,
  useScreenShareSessionStore,
  type ScreenSharePluginRequestView
} from '@/lib/screen-share/screen-share-session'
import {
  cancelPluginScreenShareRequest,
  ScreenSharePublishError,
  startPluginScreenShare
} from '@/lib/screen-share/plugin-screen-share-requests'
import type { ScreenShareTarget } from '../../../../shared/screen-share/screen-share-capture-types'
import type { ScreenShareTargetName } from '@/lib/screen-share/screen-share-pane-targets'

type Choice = 'window' | 'pane'

function describeStartError(error: unknown): string {
  if (error instanceof ScreenShareCaptureError) {
    switch (error.code) {
      case 'unsupported':
        return translate('screenShare.picker.error.unsupported', 'Sharing needs the desktop app.')
      case 'pane-missing':
        return translate(
          'screenShare.picker.error.paneMissing',
          'That pane is no longer on screen.'
        )
      case 'pane-not-isolated':
        return translate(
          'screenShare.picker.error.paneNotIsolated',
          'Orca could not limit sharing to that pane, so nothing is shared.'
        )
      case 'refused':
        break
    }
  }
  return translate('screenShare.picker.error.failed', 'Sharing did not start. Try again.')
}

function dismissPicker(request: ScreenSharePluginRequestView | null): void {
  if (request) {
    cancelPluginScreenShareRequest(request.requestId)
  }
  closeScreenSharePicker()
}

/** Who asked and where the share goes, both as the plugin's own words. */
function PluginRequestRows({
  request
}: {
  request: ScreenSharePluginRequestView
}): React.JSX.Element {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-sm">
      <dt className="text-muted-foreground">
        {translate('screenShare.picker.requestedBy', 'Requested by')}
      </dt>
      <dd className="flex min-w-0">
        <ScreenShareAttributedText text={request.pluginName} />
      </dd>
      <dt className="text-muted-foreground">
        {translate('screenShare.picker.destination', 'Shared to')}
      </dt>
      <dd className="flex min-w-0">
        <ScreenShareAttributedText text={request.title} />
      </dd>
    </dl>
  )
}

function ScreenSharePickerDialogBody(): React.JSX.Element {
  const pluginRequest = useScreenShareSessionStore((state) => state.pluginRequest)
  const [panes, setPanes] = useState<ScreenSharePaneOption[]>([])
  const [choice, setChoice] = useState<Choice>('window')
  const [paneId, setPaneId] = useState('')
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const windowLabel = translate('screenShare.picker.window', 'This Orca window')

  // Read after a frame: the view that opened the picker (Settings) may still cover the panes.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const listed = listScreenSharePanes()
      setPanes(listed)
      setPaneId(listed[0]?.paneId ?? '')
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  async function begin(target: ScreenShareTarget, name: ScreenShareTargetName): Promise<void> {
    await (pluginRequest
      ? startPluginScreenShare(pluginRequest.requestId, target, name)
      : startScreenShare(target, name))
  }

  async function start(): Promise<void> {
    setStarting(true)
    setError(null)
    try {
      if (choice === 'pane') {
        const pane = panes.find((option) => option.paneId === paneId)
        if (!pane) {
          return
        }
        await begin({ target: 'pane', paneId: pane.paneId }, pane.name)
      } else {
        await begin(
          { target: 'window' },
          { kind: translate('screenShare.label.window', 'this window'), title: null }
        )
      }
      closeScreenSharePicker()
    } catch (startError) {
      console.warn('[screen-share] Capture did not start:', startError)
      if (startError instanceof ScreenSharePublishError) {
        // The plugin was answered; the picker has nothing left to decide.
        closeScreenSharePicker()
        toast.error(
          translate(
            'screenShare.picker.error.publish',
            'The share could not reach its destination.'
          )
        )
        return
      }
      setError(describeStartError(startError))
    } finally {
      setStarting(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !starting && dismissPicker(pluginRequest)}>
      <DialogContent surface="security" className="sm:max-w-md" data-screen-share-picker="">
        <DialogHeader>
          <DialogTitle>{translate('screenShare.picker.title', 'Share your screen')}</DialogTitle>
          <DialogDescription>
            {translate('screenShare.picker.description', 'Choose what others will see.')}
          </DialogDescription>
        </DialogHeader>
        {pluginRequest ? <PluginRequestRows request={pluginRequest} /> : null}
        <RadioGroup
          value={choice}
          onValueChange={(value) => {
            if (value === 'window' || value === 'pane') {
              setChoice(value)
            }
          }}
          aria-label={translate('screenShare.picker.title', 'Share your screen')}
        >
          <label className="flex items-center gap-2 text-sm">
            <RadioGroupItem value="window" />
            {windowLabel}
          </label>
          <div className="grid gap-2">
            <label className="flex items-center gap-2 text-sm has-disabled:text-muted-foreground">
              <RadioGroupItem value="pane" disabled={panes.length === 0} />
              {translate('screenShare.picker.pane', 'One pane')}
            </label>
            {panes.length === 0 ? (
              <p className="pl-6 text-xs text-muted-foreground">
                {translate('screenShare.picker.noPanes', 'No pane is on screen.')}
              </p>
            ) : choice === 'pane' ? (
              <div className="pl-6">
                <Select value={paneId} onValueChange={setPaneId}>
                  <SelectTrigger
                    size="sm"
                    className="w-full"
                    aria-label={translate('screenShare.picker.paneChooser', 'Pane to share')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {panes.map((pane) => (
                      <SelectItem key={pane.paneId} value={pane.paneId}>
                        <ScreenShareTargetNameLabel name={pane.name} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <RadioGroupItem value="other" disabled />
            {translate('screenShare.picker.otherSurface', 'Another window or screen')}
            <span className="text-xs">
              {translate('screenShare.picker.comingLater', 'Coming later')}
            </span>
          </label>
        </RadioGroup>
        <p className="text-xs text-status-warning-text">
          {translate(
            'screenShare.picker.warning',
            'Viewers see everything you share, secrets on screen included.'
          )}
        </p>
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={starting}
            onClick={() => dismissPicker(pluginRequest)}
          >
            {translate('screenShare.picker.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={starting || (choice === 'pane' && !paneId)}
            onClick={() => void start()}
          >
            {starting ? <Loader2 className="size-4 animate-spin" /> : null}
            {translate('screenShare.picker.start', 'Start sharing')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Shown every time a share starts: nothing is captured until the user picks and confirms. */
export function ScreenSharePickerDialog(): React.JSX.Element | null {
  const open = useScreenShareSessionStore((state) => state.pickerOpen)
  return open ? <ScreenSharePickerDialogBody /> : null
}
