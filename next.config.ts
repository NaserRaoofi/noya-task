import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Skip generating AGENTS.md / CLAUDE.md on every dev/build run — this
  // repo manages its own agent-facing docs (README.md) explicitly.
  agentRules: false,
};

export default nextConfig;
