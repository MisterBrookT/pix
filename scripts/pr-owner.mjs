#!/usr/bin/env node
// Which session opened a PR: `pr-owner.mjs <PR url>`, called by agent-config's `pr` with PI_SESSION_ID set. Health names it when the PR
// stays red. health/builds.ts recordPrOwner sees the same in a session's own bash calls, but not in a job, nor in a call that failed,
// and `pr` fails exactly when its PR is red (2027-01-02: 102 of 832 runs). The first opener stays.
import { kvGet, kvSet } from "../plugins/shared/phidb.ts";

const [, repo, number] = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/.exec(process.argv[2] ?? "") ?? [], session = process.env.PI_SESSION_ID;
if (!repo) { console.error("usage: pr-owner.mjs <PR url>"); process.exit(2); }
const key = `pr-owner:${repo.toLowerCase()}#${number}`;
if (session && !kvGet(key)) kvSet(key, session);
