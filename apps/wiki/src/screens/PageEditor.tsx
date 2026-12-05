// Placeholder: Task 10 replaces this with the editor.
// edit: page URL + `?editar=1`; new: cover URL (space or folder) + `?nova=1` and optional `&pasta=<folderId>`.
export type EditorTarget = { mode: 'edit'; pageId: string } | { mode: 'new'; spaceKey: string; folderId: string | null }

export function PageEditor(_props: EditorTarget) {
  return null
}
