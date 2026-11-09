import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Don't let `next dev` write AGENTS.md into the repo; CLAUDE.md covers our conventions.
  agentRules: false,
  devIndicators: false,
};

export default nextConfig;
