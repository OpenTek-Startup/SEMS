// Typed view of the environment. Values are already checked by
// env.validation.ts before this runs, so missing values fail at startup.
export default () => ({
  port: parseInt(process.env.PORT ?? '3001', 10),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:3000',
  // Hosted demo: let the X-Tenant header choose the school in production too.
  tenantHeader: process.env.TENANT_HEADER === 'allow',
  // Number of proxies in front of the app (0: none).
  trustProxy: parseInt(process.env.TRUST_PROXY ?? '0', 10),
  database: {
    url: process.env.DATABASE_URL,
  },
  jwt: {
    secret: process.env.JWT_SECRET,
    // Access token lifetime: 15m, 900 (seconds), 1h ...
    expiresIn: process.env.JWT_EXPIRES_IN ?? '15m',
  },
  session: {
    // Idle timeout (SRS FR-ID: end an idle session after 15 minutes).
    idleMinutes: parseInt(process.env.SESSION_IDLE_MINUTES ?? '15', 10),
    // Absolute session length, whatever the activity.
    maxHours: parseInt(process.env.SESSION_MAX_HOURS ?? '12', 10),
  },
  // Key for data the server protects (second-factor secrets, receipt codes).
  security: {
    dataKey: process.env.DATA_KEY || undefined,
  },
  // Mobile Money (SRS FR-FN-03). The simulator moves no money: for demos and
  // tests only. PUBLIC_API_URL is where providers call back (https://…/api).
  mobileMoney: {
    simulator: process.env.MOBILE_MONEY_SIMULATOR === 'true' || (process.env.NODE_ENV ?? 'development') !== 'production',
    publicApiUrl: process.env.PUBLIC_API_URL || undefined,
  },
  // Billing cycles (SRS FR-PL-02): the daily run that invoices schools for
  // their plan. On in production unless BILLING_AUTORUN=false; elsewhere only
  // with BILLING_AUTORUN=true (the Super Admin can still run it by hand).
  billing: {
    autorun: process.env.BILLING_AUTORUN === 'true' || (process.env.BILLING_AUTORUN !== 'false' && (process.env.NODE_ENV ?? 'development') === 'production'),
  },
  // Outside channels of notifications (SRS FR-CM-03). Each is used only when
  // its variables are set; NOTIFY_SANDBOX=true pretends every one works.
  notify: {
    sandbox: process.env.NOTIFY_SANDBOX === 'true',
    whatsappToken: process.env.WHATSAPP_TOKEN,
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
    twilioSid: process.env.TWILIO_ACCOUNT_SID,
    twilioToken: process.env.TWILIO_AUTH_TOKEN,
    twilioFrom: process.env.TWILIO_FROM,
    brevoKey: process.env.BREVO_API_KEY,
    mailFrom: process.env.MAIL_FROM,
  },
});
