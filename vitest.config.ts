import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    /**
     * Many test files talk to the one local Postgres, and each of them keeps a
     * pool of up to 10 connections (tests/support/db-fixtures.ts warms it).
     * Left to run on every core, the suite could ask for more than Postgres's
     * default of 100 connections and fail at random with "sorry, too many
     * clients already" — in a file that has nothing wrong with it. Four files at
     * a time is at most about 40 connections, with room to spare for the dev
     * server and the tools open next to it. Everything else is vitest's default.
     */
    maxWorkers: 4,
    globalSetup: ["./tests/support/setup-test-database.ts"],
    /** Pins the site mode for every test file; see the file. */
    setupFiles: ["./tests/support/pin-site-mode.ts"],
  },
});
