/**
 * Decides, from the user's latest message, whether the answer needs the live web and whether it is a
 * research task — so web search and Deep Research switch on by themselves (like ChatGPT / Claude),
 * without the user pressing a button.
 */

/** Requests that cannot be answered well without current information from the internet. */
const LIVE =
  /\b(jobs?|job openings?|openings?|vacanc(?:y|ies)|hiring|recruit\w*|internships?|walk-?ins?|latest|recent(?:ly)?|newest|up-?to-?date|current(?:ly)?|today'?s?|tonight|tomorrow|yesterday|this (?:week|month|year)|right now|live|news|headlines?|breaking|prices?|pricing|cost of|rates?|exchange rate|stock|share price|market cap|weather|forecast|score|fixtures?|election|release date|released|launch(?:ed|es)?|from (?:the )?(?:internet|web|online)|on the (?:internet|web)|online|search (?:for|the)|look (?:it )?up|google|browse|links? to apply|apply links?|direct links?|official (?:site|website|link)|near me|reviews? of|20[2-3]\d)\b/i;

/** Explicit research / comparison tasks → Deep Research (more searches, a cited report). */
const RESEARCH =
  /\b(research|in[- ]depth|deep[- ]dive|thorough(?:ly)?|comprehensive|exhaustive|detailed (?:report|analysis|comparison|overview)|market (?:research|analysis|size|landscape)|competitor analysis|literature review|state of the art|compare|comparison|pros and cons|which is (?:the )?best|best .{0,40}\b(?:for me|to buy|to choose|options?)\b|report on|white ?paper)\b/i;

/** Requests about the user's own attachment/code only — no web needed even if a keyword matches. */
const LOCAL_ONLY = /^(?:summari[sz]e|translate|proofread|rewrite|fix|explain|refactor|format|correct)\b(?!.*\b(?:jobs?|news|latest|prices?|internet|web|online)\b)/i;

export type Intent = { web: boolean; research: boolean };

export function detectIntent(text: string): Intent {
  const t = text.replace(/\s+/g, " ").trim().slice(0, 4000);
  if (!t || LOCAL_ONLY.test(t)) return { web: false, research: false };
  const research = RESEARCH.test(t) && t.length > 15;
  return { web: research || LIVE.test(t), research };
}
