import type { ScreenShareTargetName } from '@/lib/screen-share/screen-share-pane-targets'

/** Host wording, then the content-set title boxed as data so it never reads as Orca's words. */
export function ScreenShareTargetNameLabel({
  name
}: {
  name: ScreenShareTargetName
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="shrink-0">{name.kind}</span>
      {name.title ? (
        <span
          title={name.title}
          className="min-w-0 truncate rounded-sm border border-border px-1 font-mono text-2xs text-muted-foreground"
        >
          {name.title}
        </span>
      ) : null}
    </span>
  )
}
