import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingService } from './billing.service';

const FIRST_RUN_MS = 60_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Runs billing (FR-PL-02) a minute after start-up, then every six hours.
 * Only when `billing.autorun` is on (production, unless BILLING_AUTORUN=false).
 * Running more often than daily costs nothing: a run only invoices periods
 * that have started and are not invoiced yet. The timers do not keep the
 * process alive.
 */
@Injectable()
export class BillingScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Billing');
  private timers: ReturnType<typeof setTimeout>[] = [];
  private running = false;

  constructor(
    private readonly config: ConfigService,
    private readonly billing: BillingService,
  ) {}

  onApplicationBootstrap() {
    if (!this.config.get<boolean>('billing.autorun')) return;
    this.timers.push(setTimeout(() => void this.tick(), FIRST_RUN_MS), setInterval(() => void this.tick(), EVERY_MS));
    for (const t of this.timers) t.unref?.();
    this.logger.log('Automatic billing is on.');
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.billing.run(new Date(), 'YESE billing', null, null);
    } catch (err) {
      this.logger.error(`Billing run failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
