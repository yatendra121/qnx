// A CommonJS consumer. Every line must compile against the published declarations.
import { createLogger, logServerError, requestLogger } from '@qnx/pino'
import type { Logger } from '@qnx/pino'

const logger: Logger = createLogger({ pretty: false })
const middleware = requestLogger(logger)
void middleware
logServerError(new Error('boom'))
