import 'dotenv/config';
import { logEvent } from './pipeline/storage';
import { startSchedulerLoop } from './scheduler/runner';

async function main() {
  console.log('CodePulse standalone background worker starting...');
  await logEvent('info', 'system', `Standalone background worker started (PID ${process.pid})`);

  const stop = startSchedulerLoop('standalone', 20_000);

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down background worker...`);
    stop();
    await logEvent('info', 'system', `Standalone background worker stopped (${signal})`);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Worker fatal error:', err);
  process.exit(1);
});
