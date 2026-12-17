import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { deriveKey } from './secret-box';

/**
 * Keys for data the server protects (sealed TOTP secrets, Mobile Money keys,
 * health records, receipt and transcript codes),
 * derived from DATA_KEY. Without DATA_KEY they come from JWT_SECRET, with a
 * warning: then changing JWT_SECRET would make every second factor and every
 * printed receipt code unreadable, so production sets its own DATA_KEY.
 */
@Injectable()
export class DataKeys {
  private readonly base: string;
  private readonly cache = new Map<string, Buffer>();

  constructor(config: ConfigService) {
    const own = config.get<string>('security.dataKey');
    this.base = own ?? `jwt:${config.get<string>('jwt.secret') ?? ''}`;
    if (!own && config.get<string>('nodeEnv') === 'production') {
      new Logger('Security').warn('DATA_KEY is not set: keys are derived from JWT_SECRET. Set DATA_KEY so JWT_SECRET can be rotated safely.');
    }
  }

  key(purpose: 'mfa' | 'receipt' | 'transcript' | 'momo' | 'health'): Buffer {
    let k = this.cache.get(purpose);
    if (!k) {
      k = deriveKey(this.base, purpose);
      this.cache.set(purpose, k);
    }
    return k;
  }
}

@Global()
@Module({ providers: [DataKeys], exports: [DataKeys] })
export class SecurityModule {}
