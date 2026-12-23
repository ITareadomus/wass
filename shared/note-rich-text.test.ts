import { describe, expect, it } from "vitest";
import { noteRichTextHtml, sanitizeNoteHtml, stripNoteRichText } from "./note-rich-text";

describe("note rich text", () => {
  it("rende grassetto, sottolineatura e colore senza far passare HTML pericoloso", () => {
    const html = noteRichTextHtml('Ciao **mondo** e ==attenzione== e [[rosso]]urgente[[/rosso]] <script>');
    expect(html).toContain("<strong>mondo</strong>");
    expect(html).toContain("<u>attenzione</u>");
    expect(html).toContain('style="color:#dc2626"');
    expect(html).toContain("urgente");
    expect(html).not.toContain("[[rosso]]");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("tiene grassetto, corsivo e sottolineatura e toglie i tag non ammessi", () => {
    const html = sanitizeNoteHtml('<div>Ciao <b>mondo</b> <i>piano</i> <u>sotto</u> <span style="color:#dc2626">rosso</span> <img src=x onerror=alert(1)></div>');
    expect(html).toContain("<strong>mondo</strong>");
    expect(html).toContain("<em>piano</em>");
    expect(html).toContain("<u>sotto</u>");
    expect(html).toContain('style="color:#dc2626"');
    expect(sanitizeNoteHtml('<span style="color:#ca8a04">giallo</span>')).toContain('style="color:#ca8a04"');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("onerror");
  });

  it("toglie i segni e i tag quando si cerca nel testo", () => {
    expect(stripNoteRichText("**PREMIUM** ==foto== [[blu]]chat[[/blu]]")).toBe("PREMIUM foto chat");
    expect(stripNoteRichText("<div>Ciao <strong>mondo</strong> <em>e</em> <u>foto</u></div>")).toBe("Ciao mondo e foto");
  });
});
