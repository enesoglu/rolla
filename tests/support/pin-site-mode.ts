// Runs before every test file (vitest.config.ts setupFiles). The live
// site_settings row belongs to the local app, and endpoint tests must not
// depend on the mode a developer left it in: the env override pins it.
// Tests about the mode itself set or clear ROLLA_SITE_MODE on their own.
process.env.ROLLA_SITE_MODE = "login";
