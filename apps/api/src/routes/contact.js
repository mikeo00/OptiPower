import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { dailyLimit } from '../lib/dailyLimit.js';
import { asyncHandler, httpError, success } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { requireSameOrigin } from '../middleware/auth.js';
import { sendAlertEmail } from '../services/emailService.js';

export const contactRouter = Router();

const oneLine = (value) => value.replace(/\s+/g, ' ');
const contactSchema = z.object({
  name: z.string().trim().min(2).max(80).transform(oneLine),
  email: z.email().trim().max(254).transform((value) => value.toLowerCase()),
  organization: z.string().trim().max(100).transform(oneLine).optional().default(''),
  facilityType: z.enum(['FACTORY', 'HOTEL', 'HOSPITAL', 'COMMERCIAL', 'INDUSTRIAL']),
  message: z.string().trim().min(1).max(4000),
  // Hidden in the form: people leave it empty, bots fill it in.
  website: z.string().max(200).optional().default(''),
});

function acceptMessage(req, _res, next) {
  req.body = contactSchema.parse(req.body);
  if (!env.RESEND_API_KEY || !env.CONTACT_EMAIL) throw httpError(503, 'EMAIL_UNAVAILABLE', 'Your message could not be sent. Try again later.');
  next();
}

contactRouter.post('/', requireSameOrigin, acceptMessage, ...dailyLimit(2, 'You can send 2 messages a day. Try again tomorrow.'), asyncHandler(async (req, res) => {
  const { name, email, organization, facilityType, message, website } = req.body;
  if (!website) {
    const { status, error } = await sendAlertEmail({
      to: env.CONTACT_EMAIL,
      replyTo: email,
      subject: `OptiPower contact form: ${name}`,
      text: `${message}\n\nName: ${name}\nEmail: ${email}\nOrganization: ${organization || '-'}\nFacility type: ${facilityType}`,
    });
    if (status !== 'SENT') {
      logger.error({ status, error }, 'Contact message was not sent');
      throw httpError(503, 'EMAIL_UNAVAILABLE', 'Your message could not be sent. Try again later.');
    }
  }
  return success(res, { sent: true });
}));
