import { describe, expect, it } from "vitest";
import { noteRichTextFromPaste, noteRichTextHtml, sanitizeNoteHtml, stripNoteRichText } from "./note-rich-text";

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

  it("tiene gli spazi e non mostra i codici &nbsp; in coda", () => {
    expect(noteRichTextHtml("Ciao&nbsp;")).toBe("Ciao ");
    expect(noteRichTextHtml("Ciao&nbsp;mondo")).toBe("Ciao mondo");
    expect(noteRichTextHtml("Ciao&amp;nbsp;")).toBe("Ciao ");
    expect(noteRichTextHtml("Ciao&amp;amp;nbsp;")).toBe("Ciao ");
    expect(stripNoteRichText("Ciao&nbsp;mondo")).toBe("Ciao mondo");
    expect(sanitizeNoteHtml("Ciao&nbsp;mondo<br>")).toBe("Ciao mondo<br>");
  });

  it("incolla un testo su una riga sola e tiene gli a capo veri", () => {
    expect(noteRichTextFromPaste("<p>Ciao mondo</p>", "Ciao mondo")).toBe("Ciao mondo");
    expect(noteRichTextFromPaste("<div>Ciao<br></div><div><br></div>", "Ciao\n")).toBe("Ciao");
    expect(noteRichTextFromPaste("<p>riga1</p><p>riga2</p>", "riga1\nriga2")).toBe("riga1<br>riga2");
    expect(noteRichTextFromPaste("", "Ciao mondo")).toBe("Ciao mondo");
    expect(noteRichTextFromPaste("", "riga1\nriga2")).toBe("riga1<br>riga2");
  });
});
