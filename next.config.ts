import type { NextConfig } from 'next'

const config: NextConfig = {
  agentRules: false,
  // The development server would otherwise log what members type, such as private feedback.
  logging: { serverFunctions: false },
  experimental: { agentUpgrade: false },
}

export default config
