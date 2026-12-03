// Smoke tests run in GitHub Actions on every push (see .github/workflows/ci.yml)
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45000,
  retries: 1,
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:4173', trace: 'retain-on-failure' },
  webServer: process.env.E2E_BASE_URL ? undefined : { command: 'npm run preview -- --port 4173', port: 4173, reuseExistingServer: true, timeout: 60000 },
})
