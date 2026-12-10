import sanitizeHtml from "sanitize-html";

const MAX_LENGTH = 200_000;
const HREF_RE = /^(?:https?:\/\/[^\s\\]+|\/wiki\/[^/\s\\][^\s\\]*)$/;
const IMG_SRC_RE = /^\/wiki\/api\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const SPAN_CLASSES = new Set(["fs-12", "fs-14", "fs-16", "fs-18", "fs-24", "fs-32"]);

export class BodyTooLargeError extends Error {
  code = "corpo-grande";
  constructor() {
    super("corpo-grande");
    this.name = "BodyTooLargeError";
  }
}

const options: sanitizeHtml.IOptions = {
  allowedTags: ["p", "br", "strong", "em", "ul", "ol", "li", "h2", "h3", "a", "img", "span"],
  allowedAttributes: { a: ["href"], img: ["src"], span: ["class"] },
  allowedSchemes: ["http", "https"],
  allowedSchemesAppliedToAttributes: ["href", "src"],
  allowProtocolRelative: false,
  nonTextTags: ["script", "style", "textarea", "noscript", "iframe", "svg", "math", "option"],
  disallowedTagsMode: "discard",
  transformTags: {
    a: (tag, attribs) => {
      const href = attribs.href;
      const out: sanitizeHtml.Attributes = {};
      if (href !== undefined && HREF_RE.test(href)) out.href = href;
      return { tagName: tag, attribs: out };
    },
    span: (tag, attribs) => {
      const cls = attribs.class?.trim();
      const out: sanitizeHtml.Attributes = {};
      if (cls && SPAN_CLASSES.has(cls)) out.class = cls;
      return { tagName: tag, attribs: out };
    },
    img: (tag, attribs) => {
      const out: sanitizeHtml.Attributes = {};
      if (attribs.src !== undefined && IMG_SRC_RE.test(attribs.src)) out.src = attribs.src;
      return { tagName: tag, attribs: out };
    },
  },
  // img without a valid src is dropped entirely
  exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src,
};

export function sanitizePageHtml(input: string): { html: string; imageIds: string[] } {
  let html = sanitizeHtml(input, options);
  // ponytail: a body with no tag at all (empty, whitespace, bare text) becomes <p></p>
  if (!html.includes("<")) html = "<p></p>";
  if (html.length > MAX_LENGTH) throw new BodyTooLargeError();
  const ids = new Set<string>();
  for (const m of html.matchAll(/<img src="([^"]*)"/g)) {
    const id = IMG_SRC_RE.exec(m[1]!)?.[1];
    if (id) ids.add(id);
  }
  return { html, imageIds: [...ids] };
}
