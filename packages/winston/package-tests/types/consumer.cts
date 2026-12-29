// A CommonJS consumer. Every line must compile against the published declarations.
import winston = require('@qnx/winston')
import type { Logger } from '@qnx/winston'

const logger: Logger = winston.logger
logger.error('Payment failed', new Error('declined'))
winston.configureLogger({ level: 'warn' })
winston.withLogContext({ jobId: 1 }, () => winston.logger.info('job'))
