import { z } from 'zod';
import { UtcTime } from './measurement.ts';

// A weather alert, shown alongside conditions. Never turned into a verdict.
export const Alert = z.object({
  id: z.string().min(1),
  event: z.string().min(1), // e.g. "Winter Weather Advisory"
  headline: z.string().nullable(),
  severity: z.enum(['Extreme', 'Severe', 'Moderate', 'Minor', 'Unknown']),
  onset: UtcTime.nullable(),
  ends: UtcTime.nullable(), // null when the source gives no end; never the message's own expiry (#161)
});
export type Alert = z.infer<typeof Alert>;
