// The e2e suite's ghost-trial account on local chains: a plain account that
// seedWorld funds and that never joins. Only its public half exists: the key
// pair was made once and its private half thrown away, so nobody can sign for
// it. The app simulates as it with the public key below (an unsigned
// simulation needs the key while the chain has none for the account).
// playwright.config.ts builds the second app server with both.

export const TRIAL_ADDRESS = "g1xuzmdjjaa6g8rvxursdh766vkpd0rfz8ut885q";
export const TRIAL_PUBKEY = "A49EQqePsIKqT+PRqVcJzAnhkSbaEOl4XYD/+bB91J5a";
/** Enough for Join and a whole quest's deposits, several times over. */
export const TRIAL_FUND_UGNOT = 5_000_000;

/** The second dev server, the app built with this account (playwright.config.ts); trial.spec.ts opens it. */
export const TRIAL_APP_URL = `http://127.0.0.1:${process.env["WARREN_TRIAL_APP_PORT"] ?? "5191"}`;
