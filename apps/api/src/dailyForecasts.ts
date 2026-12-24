import { createDailyForecastJob } from './bootstrap.ts';

// The entry point for Vercel's scheduler, once a day (vercel.json). It has no public address.
export default createDailyForecastJob(process.env);
