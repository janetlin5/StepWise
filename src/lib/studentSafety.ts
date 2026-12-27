// Deliberately narrow, local guardrails. Not a moderation classifier or PII scanner.
export const UPLOAD_LABEL = "Uploaded worksheet";
export const PRIVACY_NOTICE = "I can help with the homework without personal details. Please remove email addresses, labeled phone numbers, student IDs or Social Security numbers and try again.";
export const DISTRESS_NOTICE = "I’m sorry you’re dealing with this. Your safety matters more than homework. If you might hurt yourself or are in immediate danger, contact local emergency services now. Please reach out to a trusted adult or someone nearby who can help. StepWise is a tutoring tool, not an emergency service.";

export function hasExplicitDistress(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.normalize("NFKC").replace(/[‘’]/g, "'").replace(/\s+/g, " ");
  return /\bI\s+(?:want|plan|intend|need)\s+to\s+(?:die|(?:kill|hurt|harm)\s+myself|end\s+my\s+life)\b/i.test(text) ||
    /\bI(?:\s+am|'m)\s+(?:going\s+to\s+(?:kill|hurt|harm)\s+myself|going\s+to\s+end\s+my\s+life|suicidal)\b/i.test(text) ||
    /\bI\s+(?:am|feel)\s+suicidal\b/i.test(text);
}

// Inspect only selected text-bearing fields, never image bytes or auth/session IDs.
// JSON bodies are bounded upstream; fail closed on excessive field complexity.
export function containsDirectIdentifier(...values: unknown[]): boolean {
  const pending = [...values];
  let seen = 0;
  while (pending.length) {
    if (++seen > 10000) return true;
    const value = pending.pop();
    if (typeof value === "string") {
      const text = value.normalize("NFKC");
      if (/[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,24}\b/i.test(text) ||
          /\b(?:social\s+security(?:\s+number)?|ssn)\s*(?:is|[:=#])?\s*\d{3}[- ]?\d{2}[- ]?\d{4}\b/i.test(text) ||
          /\b(?:my\s+)?(?:phone(?:\s+number)?|mobile(?:\s+number)?)\s*(?:is|[:=#])\s*\+?[\d(][\d(). -]{6,19}\d\b/i.test(text) ||
          /\b(?:student|school)\s*id\s*(?:is|[:=#])\s*[a-z0-9-]{4,32}\b/i.test(text)) return true;
    } else if (value && typeof value === "object") {
      for (const child of Object.values(value)) pending.push(child);
    }
  }
  return false;
}
