import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  TINYBIRD_TOKEN: z.string().min(1),
  TINYBIRD_HOST: z.string().url().default('https://api.tinybird.co'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  HTTP_TIMEOUT: z.coerce.number().default(10000),
  // Feature flag for Atlassian history.json metadata ingestion
  ATLASSIAN_HISTORY_METADATA_ENABLED: z.coerce.boolean().default(false),
});

export type Config = z.infer<typeof envSchema>;

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('Invalid environment variables:', parsedEnv.error.format());
  // In development we might want to proceed or mock, but for now fail fast
  // We will allow partial loading for db scripts if needed, but generally fail
}

// Exporting validated env or throwing if critical
export const config = parsedEnv.success 
  ? parsedEnv.data 
  : process.exit(1);

