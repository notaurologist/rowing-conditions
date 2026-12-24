import { DoubtReason } from '@rowing/core';

// Why hours are only probably within, in words (decision 0020). A new DoubtReason needs an entry in
// each of these; its place in the enum sets the order.

/** For the answer: a sentence each. */
export const DOUBT_SENTENCES: Record<DoubtReason, string> = {
  forecastDisagrees: 'The flow forecast doesn’t match the gauge.',
  forecastUnconfirmed: 'The gauge can’t confirm the flow forecast.',
  closeToLimit: 'The flow forecast is close to the limit.',
};

/** For a day bar's description and the selected hour, after its status. */
export const DOUBT_PHRASES: Record<DoubtReason, string> = {
  forecastDisagrees: 'flow forecast doesn’t match the gauge',
  forecastUnconfirmed: 'gauge can’t confirm the flow forecast',
  closeToLimit: 'flow forecast close to the limit',
};

/** The different reasons among `items`, in a fixed order. */
export function doubtReasons(items: readonly { reason: string }[]): DoubtReason[] {
  return DoubtReason.options.filter((reason) => items.some((item) => item.reason === reason));
}
