import type { NextConfig } from 'next';

const config: NextConfig = {
  async redirects() {
    return ['/', '/dashboard', '/evaluacion'].map(source => ({
      source,
      destination: '/chat-juridico',
      permanent: false,
    }));
  },
};

export default config;
