/** Single source for round timing policy (server side). The plan sets a 60 s
 * default that the instructor/admin can change per session; the accepted range
 * and manual-close mode stay as before (10–60 s). client/src/roundSettings.ts
 * mirrors these values and round-settings.test.mjs checks they stay equal. */
export const ROUND_DURATION_DEFAULT_SEC=60;
export const ROUND_DURATION_MIN_SEC=10;
export const ROUND_DURATION_MAX_SEC=60;
export const ROUND_DURATION_PRESETS_SEC=Object.freeze([60,30,15]);
