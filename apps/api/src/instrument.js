// Loaded with `node --import` before the app, so Sentry can time Express and database calls.
import * as Sentry from '@sentry/node';
import { env } from './config/env.js';

if (env.SENTRY_DSN) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    // Database calls outside a request come from the every-minute sampling and would use up the monthly allowance.
    tracesSampler: ({ name, inheritOrSampleWith }) => (name.startsWith('prisma:') ? 0 : inheritOrSampleWith(env.NODE_ENV === 'production' ? 0.1 : 1)),
    // errorHandler reports server errors itself; without this, rejected user input would be reported too.
    integrations: [Sentry.expressIntegration({ shouldHandleError: false })],
    // Job messages that ask the user to add data or choose again. They are not faults.
    ignoreErrors: [/^Insufficient /, /^This forecast algorithm is retired/],
    // Invitation and password reset secrets travel in URLs and bodies, so none of this is sent.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      hostName: false,
    },
    beforeSend(event) {
      // Prisma prints the submitted values above the last line of this message.
      for (const exception of event.exception?.values ?? []) {
        if (exception.type === 'PrismaClientValidationError') exception.value = exception.value?.trim().split('\n').at(-1);
      }
      return event;
    },
  });
}
