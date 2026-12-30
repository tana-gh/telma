// Limits that tell apart "a lot at once" from "without end".

/** How many events can be caused in a row, each by the one before, and how often one scenario can go on after waiting. */
export const MAX_EVENTS = 1000;

/**
 * How many steps can be passed in a row through onEnter and conditional when alone, and how often callEach can adjust
 * what it runs.
 */
export const MAX_ENTERS = 100;

/** The most that can happen in one go, however many scenarios take part. */
export const MAX_TOTAL = 100_000;
