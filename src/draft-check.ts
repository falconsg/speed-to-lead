/**
 * A second look at Claude's draft, in plain code. Instructions alone don't stop a
 * model from making up a price, so a draft with a number or link that comes from
 * nowhere is left out. Words that may promise something are pointed out to the person.
 */

const MONEY = /(?:(?:[$€£]|\b(?:usd|eur|gbp)\b)\s*\d(?:[\d,.]*\d)?|\d[\d,.]*\s*(?:dollars?|bucks|usd|eur|euros?|gbp|pounds?)\b)/gi;
const PERCENT = /\d[\d,.]*\s*(?:%|percent\b)/gi;
const NUMBER = /\d+(?:[.,:]\d+)*/g;
/** Digits of other scripts. This check can't compare them, so they are not let through. */
const OTHER_DIGITS = /(?![0-9])\p{Nd}/u;
/** "two hours", "fifty dollars", "two hundred": numbers written as words, where they are a price or a promise. */
const WORD =
  '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half|an?|a few|couple)';
const IN_WORDS = new RegExp(
  `\\b(?:${WORD}[\\s-]+(?:of\\s+|and\\s+)?)+(?:dollars?|bucks|euros?|pounds?|percent|minutes?|hours?|days?|weeks?|hundred|thousand)\\b`,
  'gi',
);
const LINK = /\S*(?:https?:|www\.|[\p{L}\p{N}-]\.\p{L}{2,}|\S@\S)\S*/giu;

/** Always worth a look: Claude doesn't know the calendar. */
const TIMES =
  /\b(?:today|tonight|tomorrow|this (?:morning|afternoon|evening|week|weekend)|next week|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|right away|immediately|as soon as possible|shortly|on (?:my|our|the) way|available|availability)\b/gi;
/** Worth a look unless the facts say it too. */
const PROMISES = /\b(?:free|no charge|discount|guaranteed?|warranty|promise|licensed|insured|certified|cheapest|lowest)\b/gi;

const all = (text: string, pattern: RegExp): string[] => text.match(pattern) ?? [];
const plain = (number: string) => number.replace(/,(?=\d{3})/g, '').replace(/[.,]0+$/, '').replace(/^0+(?=\d)/, '');
const numbersIn = (text: string) => new Set(all(text, NUMBER).map(plain));
const tidy = (text: string) => text.toLowerCase().replace(/[\s-]+/g, ' ').trim();

const trimLink = (link: string) => link.toLowerCase().replace(/^[(<"']+|[.,;:!?)>"']+$/g, '');

export function checkDraft(draft: string, facts: string, leadSaid: string): { leftOut: string | null; check: string[] } {
  const known = tidy(facts);
  const leaveOut = (what: string) => ({ leftOut: `It contained ${what}, which is not in your business facts.`, check: [] });

  const links = new Set(all(facts, LINK).map(trimLink));
  for (const link of all(draft, LINK)) {
    if (!links.has(trimLink(link))) return leaveOut('a link or an email address');
  }
  if (OTHER_DIGITS.test(draft)) return leaveOut('a number that could not be checked');
  // A price must be in the facts. It doesn't count that the lead named it: "can you do it for $50?"
  for (const kind of [MONEY, PERCENT]) {
    const amounts = new Set(all(facts, kind).flatMap((amount) => [...numbersIn(amount)]));
    for (const amount of all(draft, kind)) {
      if (![...numbersIn(amount)].every((number) => amounts.has(number))) return leaveOut(`"${amount.trim()}"`);
    }
  }
  // Any other number may also be the lead's own, such as a house number. A person should look at it.
  const [ours, theirs] = [numbersIn(facts), numbersIn(leadSaid)];
  const repeated = all(draft, NUMBER).filter((number) => !ours.has(plain(number)));
  for (const number of repeated) if (!theirs.has(plain(number))) return leaveOut(`the number ${number}`);
  for (const words of all(draft, IN_WORDS)) if (!known.includes(tidy(words))) return leaveOut(`"${words}"`);

  const promises = all(draft, PROMISES).filter((word) => !new RegExp(`\\b${word}\\b`, 'i').test(facts));
  return { leftOut: null, check: [...new Set([...all(draft, TIMES), ...promises, ...repeated].map((word) => word.toLowerCase()))] };
}
