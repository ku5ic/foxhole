// Removes characters that break markdown rendering when selectors appear in output.
// Backticks break inline code spans; angle brackets break tag detection in some renderers.
function sanitizeSelector(selector: string): string {
  return selector.replaceAll(/[<>`]/g, "").slice(0, 200);
}

const PLAIN_RULE_ID = /^[a-z0-9-]+$/;

// Rule ids come back from scripts running in the audited page, which can rewrite them.
function plainRuleId(id: string, fallback: string): string {
  return PLAIN_RULE_ID.test(id) ? id : fallback;
}

export { sanitizeSelector, plainRuleId };
