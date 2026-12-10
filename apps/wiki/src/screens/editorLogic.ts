import type { Space } from '../lib/api'

export type EditSnapshot = { title: string; pageType: string; html: string }

export const discardNeedsConfirm = (initial: EditSnapshot, current: EditSnapshot) =>
  initial.title !== current.title || initial.pageType !== current.pageType || initial.html !== current.html

export const moveNeedsConfirm = (fromSpaceId: string, toSpaceId: string) => fromSpaceId !== toSpaceId

export const moveDestinations = (spaces: Space[]) => spaces.filter((s) => s.canEdit)

// A new page has no id yet, so it cannot own files (spec section 5).
export const canUpload = (pageId: string | null): pageId is string => pageId !== null
