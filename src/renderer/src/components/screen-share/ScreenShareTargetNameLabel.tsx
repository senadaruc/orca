import type { ScreenShareTargetName } from '@/lib/screen-share/screen-share-pane-targets'

/** Text Orca did not write (a page or terminal title, a plugin's name or label), boxed as data. */
export function ScreenShareAttributedText({ text }: { text: string }): React.JSX.Element {
  return (
    <span
      title={text}
      className="min-w-0 truncate rounded-sm border border-border px-1 font-mono text-2xs text-muted-foreground"
    >
      {text}
    </span>
  )
}

/** Host wording, then the content-set title boxed as data so it never reads as Orca's words. */
export function ScreenShareTargetNameLabel({
  name
}: {
  name: ScreenShareTargetName
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="shrink-0">{name.kind}</span>
      {name.title ? <ScreenShareAttributedText text={name.title} /> : null}
    </span>
  )
}
