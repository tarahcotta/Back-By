import { defineConfig } from "@neon/config/v1";

// Neon services for Due Back. Vercel still hosts the app, the API and the
// main once-a-minute clock (vercel.json). Neon adds one Function: a backup
// clock that runs the same escalation check on Neon's own scheduler.
export default defineConfig({
  auth: false,
  functions: {
    // Slug is permanent once deployed: lowercase letters and digits only.
    clock: { name: "Backup escalation clock", source: "./neon/clock.js" },
  },
  triggers: {
    // Five-field cron, UTC. Every minute, matching the Vercel cron.
    // Child branches inherit this trigger disabled, so preview branches
    // never run escalation on their copy of the data.
    "clock-every-minute": {
      type: "schedule",
      function: "clock",
      cron: "* * * * *",
      functionPath: "/",
    },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) return {};
    // New non-default branches expire after 7 days.
    if (!branch.exists) return { ttl: "7d" };
    return {};
  },
});
