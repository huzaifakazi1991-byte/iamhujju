export const env = {
  databaseUrl: process.env.DATABASE_URL ?? '',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-insecure-jwt-secret-change-me-please-32ch',
  appUrl: process.env.APP_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000'),
  keyEncryptionSecret: process.env.KEY_ENCRYPTION_SECRET ?? process.env.JWT_SECRET ?? 'dev-only-insecure-key-secret-change-me',
  redisUrl: process.env.REDIS_URL ?? '',
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
  // Manual FX override for checkout conversion; when unset, lib/fx uses the live rate.
  razorpayUsdToInr: Number(process.env.RAZORPAY_USD_TO_INR ?? '0'),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  smtpUrl: process.env.SMTP_URL ?? '',
  resendApiKey: process.env.RESEND_API_KEY ?? '',
  brevoApiKey: process.env.BREVO_API_KEY ?? '',
  mailFrom: process.env.MAIL_FROM ?? 'IamHujju AI <onboarding@resend.dev>',
  whatsappToken: process.env.WHATSAPP_TOKEN ?? '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
  whatsappVerifyToken: process.env.WHATSAPP_VERIFY_TOKEN ?? '',
  whatsappAppSecret: process.env.WHATSAPP_APP_SECRET ?? '',
  whatsappDisplayNumber: process.env.WHATSAPP_DISPLAY_NUMBER ?? '',   // human-readable, e.g. '+91 90000 00000'
  whatsappTemplateName: process.env.WHATSAPP_TEMPLATE_NAME ?? '',     // optional; needed outside the 24h window
  whatsappTemplateLang: process.env.WHATSAPP_TEMPLATE_LANG ?? 'en',
  // Phase 0.4: shared secret for the authenticated scheduled recovery endpoint.
  reconcileSecret: process.env.RECONCILE_SECRET ?? '',
  isProd: process.env.NODE_ENV === 'production',
};
