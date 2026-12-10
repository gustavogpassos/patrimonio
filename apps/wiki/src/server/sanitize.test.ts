import { expect, test } from "bun:test";
import { BodyTooLargeError, sanitizePageHtml } from "./sanitize";

const U = "11111111-1111-4111-8111-111111111111";
const clean = (s: string) => sanitizePageHtml(s).html;

test("entrada mista da spec", () => {
  const input =
    `<script>alert(1)</script><p onclick="x">Oi</p><a href="javascript:alert(1)">a</a>` +
    `<img src="https://evil.test/a.png"><img src="/wiki/api/files/${U}">` +
    `<span class="fs-16">t</span><span class="fs-99">z</span>` +
    `<span style="font-size: 16px">s</span><span class="fs-16 x">w</span>`;
  const { html, imageIds } = sanitizePageHtml(input);
  expect(html).not.toContain("script");
  expect(html).not.toContain("alert");
  expect(html).not.toContain("onclick");
  expect(html).not.toContain("javascript:");
  expect(html).not.toContain("evil.test");
  expect(html).toContain(`<img src="/wiki/api/files/${U}" />`);
  expect(html).toContain(`<span class="fs-16">t</span>`);
  expect(html).not.toContain("fs-99");
  expect(html).not.toContain("style");
  expect(html).not.toMatch(/class="[^"]*x/);
  expect(html).toContain("<span>w</span>");
  expect(html).toContain("<span>z</span>");
  expect(imageIds).toEqual([U]);
});

test("vazio e sem tag viram <p></p>", () => {
  expect(clean("")).toBe("<p></p>");
  expect(clean("   ")).toBe("<p></p>");
  expect(clean("<script>x</script>")).toBe("<p></p>");
  expect(clean("texto solto")).toBe("<p></p>");
});

test("limite de 200000 caracteres depois de limpar", () => {
  const ok = "<p>" + "a".repeat(200000 - 7) + "</p>";
  expect(clean(ok).length).toBe(200000);
  const big = "<p>" + "a".repeat(200000 - 6) + "</p>";
  try {
    sanitizePageHtml(big);
    throw new Error("deveria lançar");
  } catch (e) {
    expect(e).toBeInstanceOf(BodyTooLargeError);
    expect((e as BodyTooLargeError).code).toBe("corpo-grande");
  }
});

test("limite conta o texto depois de limpar, não a entrada", () => {
  const input = "<script>" + "a".repeat(300000) + "</script><p>ok</p>";
  expect(clean(input)).toBe("<p>ok</p>");
});

test("href permitido", () => {
  expect(clean(`<a href="https://a.test/x">l</a>`)).toContain(`href="https://a.test/x"`);
  expect(clean(`<a href="http://a.test">l</a>`)).toContain(`href="http://a.test"`);
  expect(clean(`<a href="/wiki/home">l</a>`)).toContain(`href="/wiki/home"`);
});

test("href recusado mantém o texto sem href", () => {
  for (const h of [
    "//evil.test",
    "/wiki//evil",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,x",
    "blob:https://a.test/1",
    "mailto:a@b.c",
    "relativo/x",
    "/outro",
    "/wiki/",
  ]) {
    const out = clean(`<a href="${h}">link</a>`);
    expect(out).toBe("<a>link</a>");
  }
});

test("img src: uuid maiúsculo e outros caminhos descartam o elemento", () => {
  const up = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
  expect(clean(`<img src="/wiki/api/files/${up}">`)).toBe("<p></p>");
  expect(clean(`<img src="/wiki/api/files/${U}/x">`)).toBe("<p></p>");
  expect(clean(`<img src="/wiki/api/files/abc">`)).toBe("<p></p>");
  expect(clean(`<img src="data:image/png;base64,AA">`)).toBe("<p></p>");
  expect(clean(`<img>`)).toBe("<p></p>");
});

test("img mantém src e perde onerror, srcset e style", () => {
  const out = clean(`<img src="/wiki/api/files/${U}" onerror="x" srcset="a 1x" style="x:y" alt="a">`);
  expect(out).toBe(`<img src="/wiki/api/files/${U}" />`);
});

test("imageIds únicos, na ordem de aparição", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const { imageIds } = sanitizePageHtml(
    `<p><img src="/wiki/api/files/${U}"><img src="/wiki/api/files/${A}"><img src="/wiki/api/files/${U}"></p>`,
  );
  expect(imageIds).toEqual([U, A]);
});

test("svg, math, iframe, style, textarea, comentário e link/meta somem com conteúdo", () => {
  expect(clean(`<svg onload="x"><text>vaza</text></svg><p>a</p>`)).toBe("<p>a</p>");
  expect(clean(`<math><mi>vaza</mi></math><p>a</p>`)).toBe("<p>a</p>");
  expect(clean(`<iframe src="https://a.test">vaza</iframe><p>a</p>`)).toBe("<p>a</p>");
  expect(clean(`<style>p{}</style><textarea>vaza</textarea><noscript>vaza</noscript><p>a</p>`)).toBe("<p>a</p>");
  expect(clean(`<!-- vaza --><p>a</p>`)).toBe("<p>a</p>");
  expect(clean(`<link rel="x" href="https://a.test"><meta charset="x"><p>a</p>`)).toBe("<p>a</p>");
});

test("tags fora da allowlist perdem a tag e mantêm o texto", () => {
  expect(clean(`<div><p>a</p><b>b</b><h1>c</h1></div>`)).toBe("<p>a</p>bc");
});

test("class do span: só valor exato da lista", () => {
  expect(clean(`<span class="fs-16 x">t</span>`)).toBe("<span>t</span>");
  expect(clean(`<span class=" fs-24 ">t</span>`)).toBe(`<span class="fs-24">t</span>`);
  expect(clean(`<span class="x">t</span>`)).toBe("<span>t</span>");
  for (const c of ["fs-12", "fs-14", "fs-16", "fs-18", "fs-24", "fs-32"]) {
    expect(clean(`<span class="${c}">t</span>`)).toBe(`<span class="${c}">t</span>`);
  }
  expect(clean(`<p class="fs-16" id="a" style="x:y">t</p>`)).toBe("<p>t</p>");
});

test("href: tabela de aceitos e rejeitados", () => {
  const cases: [string, boolean][] = [
    ["HTTP://x", false],
    ["/WIKI/x", false],
    ["/wiki/\\x", false],
    ["/wiki/ok", true],
    ["https://x", true],
    ["http://x/a?b=1#c", true],
    ["/wiki/a/b", true],
    ["&#106;avascript:alert(1)", false],
    ["java\tscript:alert(1)", false],
    ["javascript:alert(1)", false],
    ["//evil.test", false],
    ["https://x\\@evil.test", false],
  ];
  for (const [href, ok] of cases) {
    expect(clean(`<a href="${href}">t</a>`)).toBe(ok ? `<a href="${href}">t</a>` : "<a>t</a>");
  }
});
