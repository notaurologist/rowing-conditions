import { type DoubtReason, windowOutlook } from '@rowing/core';
import type { Conditions } from '../../lib/api.ts';
import { DOUBT_SENTENCES, doubtReasons } from '../timeline/doubtCopy.ts';
import type { LocationEvaluation } from '../timeline/evaluateLocation.ts';
import { dayLabel, formatClock } from '../timeline/periodCopy.ts';

// The words at the top of the main screen: the answer and how sure. Neutral wording only:
// "within" or "outside" the limits, never a verdict.

export interface Summary {
  headline: string;
  detail: string[];
  caveat?: string; // with every answer: forecasts can be wrong, and the rower decides (decision 0020)
  others: string[]; // one sentence per other attached rule set
}

export interface SummaryInput {
  conditions: Conditions;
  evaluated: LocationEvaluation | null; // the selected rule set
  alongside?: readonly LocationEvaluation[]; // every attached rule set, including the selected one
  now: string;
}

export const CAVEAT = 'Forecasts can be wrong. Check conditions on the water before you go.';

function dayPhrase(time: string, now: string, timeZone: string | null): string {
  const label = dayLabel(time, now, timeZone);
  if (label === 'Today' || label === 'Tomorrow') return label.toLowerCase();
  return `on ${new Date(time).toLocaleDateString('en-US', { timeZone: timeZone ?? undefined, weekday: 'long' })}`;
}

// The selected rule set is named just above the headline, so only the others name theirs here.
function headline(
  evaluated: LocationEvaluation,
  now: string,
  timeZone: string | null,
  named = false,
): string {
  const limits = named ? `${evaluated.ruleSet.name}’s limits` : 'limits';
  const next = outlook(evaluated, now);
  if (!next) {
    const unsure = evaluated.periods.some(
      (p) => p.status === 'unknown' && Date.parse(p.end) > Date.parse(now),
    );
    return unsure
      ? `No hours known to be within ${limits} from dawn to dusk in the next 48 hours`
      : `No hours within ${limits} from dawn to dusk in the next 48 hours`;
  }
  const { window, probablyUntil, afterwards } = next;
  const status = window.status === 'within' ? 'Within' : 'Probably within';
  const clock = (t: string) => formatClock(t, timeZone);
  // An end that isn't a limit reached says what it is (#167).
  const ending =
    afterwards === 'unknown'
      ? ', then unknown'
      : afterwards === 'forecastEnd'
        ? ', when the forecast ends'
        : '';
  if (Date.parse(window.start) <= Date.parse(now)) {
    const end = probablyUntil ?? window.end;
    const sameDay = dayLabel(end, now, timeZone) === dayLabel(now, now, timeZone);
    const at = `${sameDay ? '' : `${dayPhrase(end, now, timeZone)} `}${clock(end)}`;
    if (probablyUntil) return `${status} ${limits} now, probably until ${at}${ending}`;
    if (afterwards === 'unknown') return `${status} ${limits} now, unknown after ${at}`;
    return `${status} ${limits} now, until ${at}${ending}`;
  }
  const probably = probablyUntil ? `, probably until ${clock(probablyUntil)}` : '';
  return `${status} ${limits} ${dayPhrase(window.start, now, timeZone)}, ${clock(window.start)} to ${clock(window.end)}${probably}${ending}`;
}

/**
 * The headline in two sizes. The main part is the time ("7 AM to 12 PM"), after what kind of
 * answer it is, or "No hours within limits", before the hours it covers. Every word is kept.
 */
export function headlineParts(headline: string): { lead?: string; main: string; rest?: string } {
  const [, lead, time] = /^((?:Probably within|Within) limits [^,]+), (.+)$/.exec(headline) ?? [];
  if (lead && time) return { lead, main: time };
  const [, none, rest] = /^(No hours .*within limits) (from dawn .+)$/.exec(headline) ?? [];
  return none && rest ? { main: none, rest } : { main: headline };
}

function outlook(evaluated: LocationEvaluation, now: string) {
  return windowOutlook(evaluated.periods, evaluated.timeline.hours, now);
}

// Why any part of the answer is only probable (decision 0020).
function doubtsIn(evaluated: LocationEvaluation, now: string): DoubtReason[] {
  return doubtReasons(outlook(evaluated, now)?.doubts ?? []);
}

// The other rule sets in a sentence each, so a glance shows where the clubs differ.
function others(
  evaluated: LocationEvaluation,
  alongside: readonly LocationEvaluation[],
  now: string,
  timeZone: string | null,
): string[] {
  // Each reason goes with a probable answer, unless it is already given under the headline.
  const given = evaluated.timeline.hasLimits ? doubtsIn(evaluated, now) : [];
  return alongside
    .filter((e) => e.ruleSet.id !== evaluated.ruleSet.id)
    .map((e) => {
      const boatClass = e.ruleSet.boatClasses.length > 1 ? ` (${e.boatClassName})` : '';
      const why = doubtsIn(e, now)
        .filter((reason) => !given.includes(reason))
        .map((reason) => ` ${DOUBT_SENTENCES[reason]}`)
        .join('');
      return e.timeline.hasLimits
        ? `${headline(e, now, timeZone, true)}${boatClass}.${why}`
        : `${e.ruleSet.name} has no limits for ${e.boatClassName} yet.`;
    });
}

export function summaryModel({ conditions, evaluated, alongside, now }: SummaryInput): Summary {
  const tz = conditions.location.timezone;
  if (!evaluated) {
    return {
      headline: 'No limits to compare against yet',
      detail: ['Enter your club’s limits, or your own, to see when conditions are within them.'],
      others: [],
    };
  }
  const rest = others(evaluated, alongside ?? [], now, tz);
  if (!evaluated.timeline.hasLimits) {
    return {
      headline: `${evaluated.ruleSet.name} has no limits for ${evaluated.boatClassName} yet`,
      detail: ['Enter your or your club’s limits to see when conditions are within them.'],
      others: rest,
    };
  }
  return {
    headline: headline(evaluated, now, tz),
    detail: doubtsIn(evaluated, now).map((reason) => DOUBT_SENTENCES[reason]),
    caveat: CAVEAT,
    others: rest,
  };
}
