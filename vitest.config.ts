import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// Les tests d'isolation lisent .env.test.local (instance Supabase de test).
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    env: loadEnv("test", process.cwd(), ""),
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
