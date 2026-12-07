import type { NextConfig } from "next";

import { requireProductionEnv } from "./src/lib/env";

requireProductionEnv();

const nextConfig: NextConfig = {
  // Self-contained server bundle for the container image; the Dockerfile sets
  // NEXT_OUTPUT_STANDALONE=1. Opt-in, so the default `next build` that CI runs
  // and the `next start` the E2E web server uses are unchanged.
  ...(process.env.NEXT_OUTPUT_STANDALONE === "1"
    ? { output: "standalone" as const }
    : {}),
};

export default nextConfig;
