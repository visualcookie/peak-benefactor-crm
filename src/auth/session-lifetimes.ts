const DAY = 24 * 60 * 60 * 1000;

/** Signed out after 14 days, however active. */
export const SESSION_ABSOLUTE_TTL = 14 * DAY;
/** Or after 3 days without a request. */
export const SESSION_IDLE_TTL = 3 * DAY;
/**
 * The store deletes sessions idle this long. The package's contract keeps idle sessions until their absolute expiry
 * (another instance, with another clock or idleTtl, may still accept them); with one instance and a day's margin
 * past the idle timeout, nothing that could still sign in is deleted.
 */
export const SESSION_IDLE_PRUNE = SESSION_IDLE_TTL + DAY;
