import { defineConfig } from 'drizzle-kit';
import { loadEnvFiles } from './src/config/env-files.js';

loadEnvFiles();

export default defineConfig({
  schema: './src/database/schemas/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});
