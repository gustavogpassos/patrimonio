import Image from '@tiptap/extension-image'
import { TextStyle } from '@tiptap/extension-text-style'
import { EditorContent, useEditor, type Editor as TiptapEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useRef } from 'react'
import { api } from '../lib/api'
import { canUpload } from '../screens/editorLogic'
import { SAVE_FIRST_TEXT, useToast } from './Toast'

export const FONT_SIZES = [12, 14, 16, 18, 24, 32]
const FS_CLASS = /(?:^|\s)fs-(12|14|16|18|24|32)(?:\s|$)/

// Font size as a class (spec section 5): the CSP forbids style attributes, so the stock
// FontSize extension (which writes `style`) is not used. TextStyle's own parse rule only
// matches spans that carry a style attribute, so it is replaced by one that reads `fs-N`.
const FontSizeTextStyle = TextStyle.extend({
  addOptions() {
    return { HTMLAttributes: {}, mergeNestedSpanStyles: false }
  },
  parseHTML() {
    return [{ tag: 'span', consuming: false, getAttrs: (el) => (FS_CLASS.test((el as HTMLElement).getAttribute('class') ?? '') ? {} : false) }]
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setFontSize: (size: string) => ({ chain }) => chain().setMark('textStyle', { fontSize: size }).run(),
      unsetFontSize: () => ({ chain }) => chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run(),
    }
  },
  addAttributes() {
    return {
      fontSize: {
        default: null,
        parseHTML: (el: HTMLElement) => FS_CLASS.exec(el.getAttribute('class') ?? '')?.[1] ?? null,
        renderHTML: (attrs: Record<string, unknown>) => (attrs.fontSize ? { class: `fs-${attrs.fontSize}` } : {}),
      },
    }
  },
})

const imageFiles = (list: FileList | undefined | null) => Array.from(list ?? []).filter((f) => f.type.startsWith('image/'))

type Options = {
  initialHtml: string
  pageId: string | null // null on a new page: no files yet
  onCreate: (html: string) => void // called once the editor has normalized the initial HTML
}

export function useWikiEditor({ initialHtml, pageId, onCreate }: Options): TiptapEditor {
  const toast = useToast()
  const pageIdRef = useRef(pageId)
  pageIdRef.current = pageId
  const editorRef = useRef<TiptapEditor | null>(null)

  // Uploads each pasted/dropped image and inserts it at `pos`. Never inserts blob: or data:.
  const insertImages = async (files: File[], pos: number | null) => {
    const id = pageIdRef.current
    if (!canUpload(id)) {
      toast.show(SAVE_FIRST_TEXT)
      return
    }
    for (const file of files) {
      try {
        const res = await api.uploadFile(id, 'image', file)
        const editor = editorRef.current
        if (!editor || editor.isDestroyed) return
        const chain = editor.chain().focus()
        if (pos !== null) chain.setTextSelection(Math.min(pos, editor.state.doc.content.size))
        chain.setImage({ src: `/wiki/api/files/${res.id}` }).run()
        pos = null
      } catch (err) {
        toast.showError(err)
      }
    }
  }

  const editor = useEditor({
    injectCSS: false, // the CSP blocks the <style> Tiptap would inject; editor CSS lives in index.css
    shouldRerenderOnTransaction: true,
    content: initialHtml,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        code: false,
        blockquote: false,
        strike: false,
        horizontalRule: false,
        underline: false,
        trailingNode: false, // its first transaction would append an empty <p> after the snapshot and fake a change
        heading: { levels: [2, 3] },
        link: { openOnClick: false },
      }),
      FontSizeTextStyle,
      Image.configure({ allowBase64: false }),
    ],
    editorProps: {
      attributes: { class: 'page-body editor-surface' },
      handlePaste: (_view, event) => {
        const files = imageFiles(event.clipboardData?.files)
        if (!files.length) return false
        event.preventDefault()
        void insertImages(files, null)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const dropped = event.dataTransfer?.files
        const files = imageFiles(dropped)
        if (!files.length) {
          if (dropped?.length) event.preventDefault() // a non-image file must not navigate the browser away
          return !!dropped?.length
        }
        event.preventDefault()
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null
        void insertImages(files, pos)
        return true
      },
    },
    onCreate: ({ editor }) => onCreate(editor.getHTML()),
  })
  editorRef.current = editor
  return editor
}

const btn = (active: boolean) =>
  `rounded border px-2 py-1 text-sm ${active ? 'border-stone-700 bg-stone-200' : 'border-stone-300 hover:bg-stone-100'}`

function Toolbar({ editor }: { editor: TiptapEditor }) {
  const size = (editor.getAttributes('textStyle').fontSize as string | null | undefined) ?? ''
  const link = () => {
    const href = window.prompt('Endereço do link', (editor.getAttributes('link').href as string | undefined) ?? 'https://')
    if (href === null) return
    if (href.trim() === '') editor.chain().focus().extendMarkRange('link').unsetLink().run()
    else editor.chain().focus().extendMarkRange('link').setLink({ href: href.trim() }).run()
  }
  const item = (label: string, active: boolean, run: () => void) => (
    <button type="button" className={btn(active)} aria-pressed={active} onClick={run}>
      {label}
    </button>
  )
  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-stone-300 p-2">
      {item('Negrito', editor.isActive('bold'), () => editor.chain().focus().toggleBold().run())}
      {item('Itálico', editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run())}
      {item('Lista', editor.isActive('bulletList'), () => editor.chain().focus().toggleBulletList().run())}
      {item('Lista numerada', editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run())}
      {item('Título de seção', editor.isActive('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run())}
      {item('Subtítulo', editor.isActive('heading', { level: 3 }), () => editor.chain().focus().toggleHeading({ level: 3 }).run())}
      {item('Link', editor.isActive('link'), link)}
      <select
        aria-label="Tamanho de fonte"
        className="rounded border border-stone-300 px-2 py-1 text-sm"
        value={size}
        onChange={(e) => (e.target.value ? editor.chain().focus().setFontSize(e.target.value).run() : editor.chain().focus().unsetFontSize().run())}
      >
        <option value="">padrão</option>
        {FONT_SIZES.map((n) => (
          <option key={n} value={String(n)}>
            {n} px
          </option>
        ))}
      </select>
    </div>
  )
}

export function Editor({ editor }: { editor: TiptapEditor }) {
  return (
    <div className="rounded border border-stone-300">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} className="p-3" />
    </div>
  )
}
