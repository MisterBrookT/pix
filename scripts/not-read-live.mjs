// Which changes make no release. Read by the updater (follow.mjs) and by the test runner (test.mjs: such a PR skips the @both tests).
/** The same rule as phi's scripts/release.mjs notReadLive (phi owns it; tools 12-26). tests/helpers and tests/fixtures are not in it. */
const CI_LISTS = ["quarantine", "file-size-baseline", "knip-baseline", "types-baseline"].map(n => `tests/${n}.json`);
const UNREAD = /^(tests\/(?!helpers\/|fixtures\/).+\.mjs|docs\/.+\.md)$/;
/** True when the live version reads none of these files. Nothing known to have moved: false, so it is installed. */
export const notReadLive = changed => changed.length > 0 && changed.every(f => CI_LISTS.includes(f) || UNREAD.test(f));
