// Makes the Play Store / install screenshots (1080x1920). Run: npx playwright test -c playwright.screens.config.js
import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests/screens',
  timeout: 60000,
  use: { baseURL: 'http://localhost:4173', viewport: { width: 405, height: 720 }, deviceScaleFactor: 8 / 3, isMobile: true, hasTouch: true },
  webServer: { command: 'npm run preview -- --port 4173', port: 4173, reuseExistingServer: true, timeout: 60000 },
})
