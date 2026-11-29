import { defineConfig, devices } from "@playwright/test";

// Measures how fast the screens open, on a desktop and on a slowed-down phone, against a private
// copy of the system with made-up data (started by manual/server.sh on port 3100). Never the live one.
export default defineConfig({
  testDir: ".",
  testMatch: ["perf.spec.ts", "phone-audit.spec.ts"],
  workers: 1,
  reporter: [["list"]],
  timeout: 600_000,
  use: { baseURL: "http://localhost:3100", actionTimeout: 15_000 },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } },
    },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
});
