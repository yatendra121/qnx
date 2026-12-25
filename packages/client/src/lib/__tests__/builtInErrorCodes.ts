// The codes the @qnx/errors classes send. types.test-d.ts checks that ApiErrorCode lists exactly
// these, and withResponse.spec.ts checks that @qnx/errors sends exactly these.
export const builtInErrorCodes = [
    'validation_failed',
    'bad_request',
    'unauthenticated',
    'forbidden',
    'not_found',
    'conflict',
    'too_many_requests',
    'server_error'
] as const
