const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

// Outside XML 1.0's Char production: other control characters, lone surrogates, U+FFFE and
// U+FFFF. One of them in page text makes the whole file unparsable.
const NOT_XML_CHAR = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

// Escapes text for an XML attribute value or element content.
function escapeXml(text: string): string {
  return text
    .replaceAll(NOT_XML_CHAR, "")
    .replaceAll(/[&<>"']/g, (char) => XML_ENTITIES[char] ?? char);
}

export { escapeXml };
