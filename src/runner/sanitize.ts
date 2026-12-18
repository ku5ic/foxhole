// Removes characters that break markdown rendering when selectors appear in output.
// Backticks break inline code spans, angle brackets break tag detection in some renderers, and a
// line break ends the line the selector sits on.
function sanitizeSelector(selector: string): string {
  return selector
    .replaceAll(/\r\n?|\n/g, " ")
    .replaceAll(/[<>`]/g, "")
    .slice(0, 200);
}

// The longest axe rule id is 35 characters; the cap keeps a page from padding one to megabytes.
const PLAIN_RULE_ID = /^[a-z0-9-]{1,64}$/;

// Rule ids come back from scripts running in the audited page, which can rewrite them.
function plainRuleId(id: string, fallback: string): string {
  return PLAIN_RULE_ID.test(id) ? id : fallback;
}

export { sanitizeSelector, plainRuleId };
