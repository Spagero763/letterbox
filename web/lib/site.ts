/** Set once the source is public. Until then nothing on the site links to it. */
export const REPO: string | null = null;

/** What each command reports. Kept in step with the test suites by hand: change a count here when a suite changes. */
export const SUITES = {
  contract: 26,
  library: 63,
  demoChecks: 55,
  demoScenes: 12,
};
