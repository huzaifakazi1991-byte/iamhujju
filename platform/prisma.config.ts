import { defineConfig } from 'prisma/config';

try {
  process.loadEnvFile?.();
} catch {
  // .env is optional in production (env vars injected by host)
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
});
