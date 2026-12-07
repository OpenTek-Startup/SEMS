import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Channel } from './notifications-rules';

/** Sends one message through one channel; throws when the provider refuses it. */
export type Sender = (to: string, subject: string, text: string) => Promise<void>;

interface NotifyConfig {
  sandbox: boolean;
  whatsappToken?: string;
  whatsappPhoneNumberId?: string;
  twilioSid?: string;
  twilioToken?: string;
  twilioFrom?: string;
  brevoKey?: string;
  mailFrom?: string;
}

async function expectOk(res: Response, provider: string): Promise<void> {
  if (res.ok) return;
  const text = await res.text().catch(() => '');
  throw new Error(`${provider} answered ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
}

/**
 * The outside channels of FR-CM-03, each switched on by its environment
 * variables (see .env.example): WhatsApp Business (Cloud API), SMS (Twilio)
 * and email (Brevo). A channel without its variables is not used, and the
 * dispatcher falls through to the next one. NOTIFY_SANDBOX=true makes every
 * channel "work" without sending anything, for demos and tests.
 */
@Injectable()
export class NotificationChannels {
  private readonly log = new Logger('Notifications');
  private readonly senders = new Map<Channel, Sender>();

  constructor(config: ConfigService) {
    const c = config.get<NotifyConfig>('notify') ?? { sandbox: false };
    if (c.sandbox) {
      for (const ch of ['whatsapp', 'sms', 'email'] as const) {
        this.senders.set(ch, async (to) => {
          this.log.log(`sandbox ${ch} to ${to.slice(0, 5)}…`);
        });
      }
      return;
    }
    if (c.whatsappToken && c.whatsappPhoneNumberId) {
      const url = `https://graph.facebook.com/v21.0/${c.whatsappPhoneNumberId}/messages`;
      this.senders.set('whatsapp', async (to, _subject, text) => {
        const res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${c.whatsappToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: text } }),
        });
        await expectOk(res, 'WhatsApp');
      });
    }
    if (c.twilioSid && c.twilioToken && c.twilioFrom) {
      const url = `https://api.twilio.com/2010-04-01/Accounts/${c.twilioSid}/Messages.json`;
      const auth = Buffer.from(`${c.twilioSid}:${c.twilioToken}`).toString('base64');
      this.senders.set('sms', async (to, _subject, text) => {
        const res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ To: `+${to}`, From: c.twilioFrom!, Body: text }).toString(),
        });
        await expectOk(res, 'SMS gateway');
      });
    }
    if (c.brevoKey && c.mailFrom) {
      this.senders.set('email', async (to, subject, text) => {
        const res = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: { 'api-key': c.brevoKey!, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ sender: { email: c.mailFrom, name: 'YESE' }, to: [{ email: to }], subject, textContent: text }),
        });
        await expectOk(res, 'Email service');
      });
    }
  }

  /** The channels that are set up on this server. */
  configured(): Set<Channel> {
    return new Set(this.senders.keys());
  }

  send(channel: Channel, to: string, subject: string, text: string): Promise<void> {
    const sender = this.senders.get(channel);
    if (!sender) return Promise.reject(new Error(`${channel} is not set up`));
    return sender(to, subject, text);
  }

  /** Tests and demos: replace (or remove, with null) the sender of a channel. */
  use(channel: Channel, sender: Sender | null): void {
    if (sender) this.senders.set(channel, sender);
    else this.senders.delete(channel);
  }
}
