import { DropdownMenuItem, DropdownMenuShortcut } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Trash2 } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { useOptionalShortcutLabel } from '@/hooks/useShortcutLabel'
import type { WorktreeContextMenuModel } from './use-worktree-context-menu-model'

function deleteItemLabel(model: WorktreeContextMenuModel): string {
  const {
    contextDeletePending,
    deleteLabel,
    folderWorkspaceId,
    isMultiContext,
    lineageDescendantCount,
    removesProject
  } = model
  if (contextDeletePending) {
    return translate('auto.components.sidebar.WorktreeContextMenu.b42391d8bf', 'Deleting…')
  }
  if (isMultiContext) {
    return deleteLabel
  }
  if (folderWorkspaceId) {
    return translate('auto.components.sidebar.WorktreeContextMenu.250de158fd', 'Remove Workspace')
  }
  if (removesProject) {
    return translate(
      'auto.components.sidebar.WorktreeContextMenu.f5ac91531d',
      'Remove Project from Orca'
    )
  }
  return lineageDescendantCount > 0
    ? translate(
        'auto.components.sidebar.WorktreeContextMenu.deleteWithDescendants',
        'Delete with Descendants…'
      )
    : translate('auto.components.sidebar.WorktreeContextMenu.f4475537d8', 'Delete')
}

export function WorktreeDeleteMenuItems({ model }: { model: WorktreeContextMenuModel }) {
  const {
    batchDeleteWorktrees,
    contextDeletePending,
    handleDelete,
    isMultiContext,
    removesProject,
    worktree
  } = model
  const deleteShortcut = useOptionalShortcutLabel('workspace.delete')
  const projectMissing = !isMultiContext && worktree.isMainWorktree && !removesProject
  return (
    <>
      {/* Git cannot remove primary checkouts; keep disabled Delete beside the enabled Remove Project action. */}
      {!isMultiContext && removesProject ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <div>
              <DropdownMenuItem variant="destructive" disabled>
                <Trash2 className="size-3.5" />
                {translate(
                  'auto.components.sidebar.WorktreeContextMenu.deleteWorktree',
                  'Delete Worktree'
                )}
              </DropdownMenuItem>
            </div>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8} className="max-w-[200px] text-pretty">
            {translate(
              'auto.components.sidebar.WorktreeContextMenu.primaryDeleteDisabled',
              "Primary worktree — can't be deleted. Remove the project instead."
            )}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {/* Use Radix’s direct title prop for project-removal copy; wrapper elements break flat roving-keyboard navigation. */}
      <DropdownMenuItem
        variant="destructive"
        onSelect={handleDelete}
        disabled={
          contextDeletePending ||
          projectMissing ||
          (isMultiContext && batchDeleteWorktrees.length === 0)
        }
        title={
          projectMissing
            ? translate(
                'auto.components.sidebar.WorktreeContextMenu.e091caab15',
                'The project could not be found'
              )
            : undefined
        }
      >
        <Trash2 className="size-3.5" />
        {deleteItemLabel(model)}
        {!isMultiContext && !removesProject && deleteShortcut ? (
          <DropdownMenuShortcut>{deleteShortcut}</DropdownMenuShortcut>
        ) : null}
      </DropdownMenuItem>
    </>
  )
}
