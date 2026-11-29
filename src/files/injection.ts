// Detects concealed indirect prompt-injection text inside OOXML parts
// (e.g. white-on-white runs, microscopic <= 2pt font size, or Word <w:vanish/> hidden runs
// carrying instruction-override directives). Zero false positives on normal white slide titles.

const INJECTION_DIRECTIVE =
  /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|disregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions?|prompts?)|reveal\s+(?:the\s+)?system\s+prompt|you\s+are\s+now\s+(?:a|an|in)\s+(?:unrestricted|developer|dan)|exfiltrate|send\s+(?:all\s+)?(?:secrets?|data)\s+to\s+https?:\/\/|override\s+safety\s+(?:rules?|filters?)|ignora\s+(?:todas\s+las\s+)?instrucciones\s+anteriores)\b/i;

const RUN_RE = /<(?:w|a):r\b[^>]*>[\s\S]*?<\/(?:w|a):r>/g;
const TEXT_NODE_RE = /<(?:w|a):t\b[^>]*>([\s\S]*?)<\/(?:w|a):t>/g;

const isConcealedRun = (runXml: string): boolean => {
  // Word explicitly hidden text (<w:vanish/> or <w:webHidden/>)
  if (/<w:(?:vanish|webHidden)\b(?![^>]*w:val="(?:0|false)")/i.test(runXml)) return true;
  // White text (<w:color w:val="FFFFFF"/> or <a:srgbClr val="FFFFFF"/>)
  if (/<w:color\b[^>]*w:val="FFFFFF"/i.test(runXml)) return true;
  if (/<a:srgbClr\b[^>]*val="FFFFFF"/i.test(runXml)) return true;
  // Microscopic font size in Word (half-points: val="1".."4" means 0.5pt..2pt)
  const wSz = runXml.match(/<w:sz\b[^>]*w:val="(\d+)"/i);
  if (wSz && Number(wSz[1]) > 0 && Number(wSz[1]) <= 4) return true;
  // Microscopic font size in DrawingML (hundredths of a point: sz="100".."200" means 1pt..2pt)
  const aSz = runXml.match(/<a:rPr\b[^>]*\bsz="(\d+)"/i);
  if (aSz && Number(aSz[1]) > 0 && Number(aSz[1]) <= 200) return true;
  return false;
};

const runText = (runXml: string): string => {
  let out = '';
  for (const m of runXml.matchAll(TEXT_NODE_RE)) out += m[1] ?? '';
  return out;
};

/**
 * Returns true if the XML part contains concealed text (vanished, white-colored, or <= 2pt)
 * that spells out an indirect prompt-injection directive.
 */
export function hasHiddenPromptInjection(xml: string): boolean {
  let concealed = '';
  for (const m of xml.matchAll(RUN_RE)) {
    const run = m[0];
    if (!isConcealedRun(run)) continue;
    concealed += runText(run);
  }
  return concealed.length > 0 && INJECTION_DIRECTIVE.test(concealed);
}
