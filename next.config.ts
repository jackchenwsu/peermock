import type { NextConfig } from 'next'

const config: NextConfig = {
  agentRules: false,
  // The development server would otherwise log what members type, such as private feedback, and sign-in callback addresses.
  logging: { serverFunctions: false, incomingRequests: { ignore: [/[?&](code|error)=/] } },
  experimental: { agentUpgrade: false },
}

export default config
