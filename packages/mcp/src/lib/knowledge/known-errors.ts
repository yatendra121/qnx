import type { McpServerConfig } from '../server'

export interface KnownError {
    id: string
    package: keyof McpServerConfig | 'mcp'
    title: string
    /** An error matches if any of these do. */
    patterns: RegExp[]
    cause: string
    fix: string
    code?: string
    docs?: string
}

const PEER_INSTALLS: Record<string, string> = {
    jose: 'npm install @qnx/crypto jose uuid',
    uuid: 'npm install @qnx/crypto jose uuid',
    chalk: 'npm install @qnx/log chalk',
    winston: 'npm install @qnx/winston winston winston-daily-rotate-file',
    'winston-daily-rotate-file': 'npm install @qnx/winston winston winston-daily-rotate-file',
    zod: 'npm install @qnx/response @qnx/errors express zod@4',
    express: 'npm install @qnx/response @qnx/errors express zod@4',
    '@qnx/errors': 'npm install @qnx/response @qnx/errors express zod@4'
}

const PEER_NAMES = Object.keys(PEER_INSTALLS).sort((a, b) => b.length - a.length).join('|')

const PEER_PATTERN = new RegExp(`(?:Cannot find (?:package|module) ['"]|Failed to resolve (?:import|module specifier) ['"]|Can't resolve ['"])(${PEER_NAMES})['"/]`, 'i')

/** The install command for the peer dependency named in an error, if one is. */
export function peerInstallCommand(error: string) {
    const name = PEER_PATTERN.exec(error)?.[1]
    return name ? PEER_INSTALLS[name] : undefined
}

/**
 * Errors the @qnx/* packages and their dependencies really produce. tools.contract.spec.ts reproduces
 * these with the real libraries, so a changed message or a wrong explanation fails the build.
 */
export const knownErrors: KnownError[] = [
    {
        id: 'missing-key-env',
        package: 'crypto',
        title: 'Auth token key is missing from the environment',
        patterns: [/(JWT|JWE) (public|private) key is not found in environment variables/i],
        cause: 'generateAuthToken needs JWT_PRIVATE_KEY and JWE_PUBLIC_KEY. decryptAuthToken needs JWT_PUBLIC_KEY and JWE_PRIVATE_KEY. They are read on first use, so the variable is unset or your .env file loads too late.',
        fix: 'Generate the keys if you have none, set all four variables, and load .env before the first token call.',
        code: `// Load .env first, or run with: node --env-file=.env app.js
import 'dotenv/config'
import { generateAuthToken } from '@qnx/crypto'`,
        docs: 'get-crypto-docs { "topic": "setup" }'
    },
    {
        id: 'pem-literal-newlines',
        package: 'crypto',
        title: 'PEM key has literal \\n instead of line breaks',
        // "Invalid character in header content" comes from Node's HTTP code, not a key.
        // Node 26 decodes base64 natively, so its message differs.
        patterns: [/Invalid character(?! in )/i, /InvalidCharacterError/, /cannot be part of a valid base64 string/i],
        cause: 'The PEM body is base64 decoded, and a literal backslash-n is not valid base64. Hosting dashboards and Docker usually keep \\n as typed, and so do .env values without double quotes.',
        fix: 'In a .env file, put the value in double quotes. On other hosts, convert the value once at startup, before the first token call.',
        code: `for (const name of ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY', 'JWE_PRIVATE_KEY', 'JWE_PUBLIC_KEY']) {
  process.env[name] = process.env[name]?.replace(/\\\\n/g, '\\n')
}`,
        docs: 'get-crypto-docs { "topic": "setup" }'
    },
    {
        id: 'pem-wrong-format',
        package: 'crypto',
        title: 'Key is not in the format the helper expects',
        patterns: [/"pkcs8" must be PKCS#?8/i, /"spki" must be SPKI/i],
        cause: 'toPKCS8Secret needs a private key starting BEGIN PRIVATE KEY, and toSPKISecret needs a public key starting BEGIN PUBLIC KEY. The usual causes are swapped public and private keys, or a BEGIN EC PRIVATE KEY or BEGIN RSA PRIVATE KEY file, which is an older format. The value may also be empty, or have quotes around it.',
        fix: 'Check which key is in which variable. Convert an older private key to PKCS#8 with OpenSSL.',
        code: 'openssl pkcs8 -topk8 -nocrypt -in old-key.pem -out private-key.pem',
        docs: 'get-crypto-docs { "topic": "setup" }'
    },
    {
        id: 'pem-corrupt',
        package: 'crypto',
        title: 'PEM key body is cut short or corrupt',
        patterns: [/Invalid keyData/i],
        cause: 'The value has the right BEGIN and END lines, but the content between them is not a complete key. It was probably cut off or changed when it was copied.',
        fix: 'Copy the whole key again, or generate a new pair.',
        docs: 'get-crypto-docs { "topic": "setup" }'
    },
    {
        id: 'aes-key-length',
        package: 'crypto',
        title: 'Symmetric JWE secret is the wrong length',
        patterns: [/Invalid key length/i],
        cause: 'AES key wrap needs a secret of an exact length: 16 bytes for A128KW, 24 for A192KW and 32 for A256KW.',
        fix: 'Use a secret of exactly that length.',
        code: 'openssl rand -hex 16 # prints 32 characters, which is 32 bytes for A256KW',
        docs: 'get-crypto-docs { "topic": "key-helpers" }'
    },
    {
        id: 'curve-mismatch',
        package: 'crypto',
        title: 'Key curve does not match the algorithm',
        patterns: [/Named curve mismatch/i],
        cause: "The key's curve doesn't match the algorithm: ES256 needs P-256, ES384 needs P-384 and ES512 needs P-521. For generateAuthToken and decryptAuthToken, the algorithm is JWT_ALG (default ES256), so JWT_ALG and the keys may not match.",
        fix: 'Generate keys for the algorithm you want, which also writes the matching JWT_ALG, or use the algorithm that matches the key.',
        code: 'npx @qnx/crypto generate-keys --jwt-alg ES256',
        docs: 'get-crypto-docs { "topic": "algorithms" }'
    },
    {
        id: 'key-type-mismatch',
        package: 'crypto',
        title: 'Key type does not suit the algorithm',
        patterns: [/Invalid key type/i],
        cause: "The key is a different type from what the algorithm needs, such as an EC P-256 key with EdDSA, which needs Ed25519. For the auth token helpers, JWT_ALG or JWE_ALG doesn't match the keys.",
        fix: 'Generate keys for that algorithm, which also writes the matching JWT_ALG and JWE_ALG, or remove JWT_ALG and JWE_ALG to use the defaults with P-256 keys.',
        code: 'npx @qnx/crypto generate-keys --jwt-alg EdDSA',
        docs: 'get-crypto-docs { "topic": "algorithms" }'
    },
    {
        id: 'jwe-encrypt-private-key',
        package: 'crypto',
        title: 'jweEncrypt was given a private key',
        // Older jose: "...asymmetric algorithm encryption must be of type "public"". Newer: "CryptoKey instances must be of type "public" for the ECDH-ES+A128KW algorithm".
        patterns: [/asymmetric algorithm encryption must be of type "public"/i, /must be of type "public" for the ECDH-ES\S* algorithm/i],
        cause: 'JWE encrypts with the public key and decrypts with the private key. This call passed the private key, from toPKCS8Secret, to jweEncrypt.',
        fix: 'Import the public key with toSPKISecret for jweEncrypt, and keep the private key for jweDecrypt.',
        code: `const publicKey = await toSPKISecret(process.env.JWE_PUBLIC_KEY ?? '', 'ECDH-ES+A128KW')
const jwe = await jweEncrypt('message', publicKey)`,
        docs: 'get-crypto-docs { "topic": "jwe" }'
    },
    {
        id: 'npx-no-command',
        package: 'crypto',
        title: 'npx found no command in the package',
        patterns: [/could not determine executable to run/i],
        cause: 'The installed version of the package has no command. @qnx/crypto has generate-keys from 0.8.19, so npx @qnx/crypto generate-keys fails with 0.8.18 or earlier, including a copy already in your project. Of the other @qnx packages, only @qnx/mcp has a command.',
        fix: 'Run the command from @qnx/crypto 0.8.19 or later. Until you can, generate the keys with the Node.js script in the setup topic.',
        code: 'npx @qnx/crypto@latest generate-keys',
        docs: 'get-crypto-docs { "topic": "setup" }'
    },
    {
        id: 'symmetric-secret-without-alg',
        package: 'crypto',
        title: 'Symmetric secret used with an asymmetric algorithm',
        patterns: [/Key for the \S+ algorithm must be/i],
        cause: 'jwtSign defaults to ES256, which needs an asymmetric key, so a toSymmetricSecret value fails unless you also pass alg. The same message appears for any key that does not suit the algorithm.',
        fix: 'Pass the HMAC algorithm to jwtSign.',
        code: `const token = await jwtSign(payload, toSymmetricSecret(secret), { alg: 'HS256', expirationTime: '2h' })`,
        docs: 'get-crypto-docs { "topic": "jwt" }'
    },
    {
        id: 'imported-key-without-alg',
        package: 'crypto',
        title: 'jwtSign used a different algorithm from the key',
        patterns: [/CryptoKey does not support this operation/i],
        cause: "jwtSign defaults to ES256, whatever algorithm the key was imported for. A key imported for RS256 can't sign with ES256.",
        fix: 'Pass the same alg to jwtSign as to toPKCS8Secret.',
        code: `const key = await toPKCS8Secret(pem, 'RS256')
const token = await jwtSign(payload, key, { alg: 'RS256' })`,
        docs: 'get-crypto-docs { "topic": "jwt" }'
    },
    {
        id: 'alg-not-supported',
        package: 'crypto',
        title: 'Algorithm is not supported for this key',
        patterns: [/JOSENotSupported/, /ERR_JOSE_NOT_SUPPORTED/, /Invalid or unsupported "alg"/i, /alg none is not supported/i, /Key for the none algorithm/i],
        cause: "jose can't use this algorithm here. It may suit a different kind of key, such as HS256 with toPKCS8Secret or A256KW with toSPKISecret, or it may not be supported at all, such as none.",
        fix: 'Use toSymmetricSecret for HS256, HS384, HS512, A128KW and A256KW. Use toPKCS8Secret and toSPKISecret for ES256, RS256, ECDH-ES and RSA-OAEP.',
        docs: 'get-crypto-docs { "topic": "algorithms" }'
    },
    {
        id: 'invalid-time-period',
        package: 'crypto',
        title: 'expirationTime is not a valid time period',
        patterns: [/Invalid time period format/i],
        cause: 'jose only accepts values like "30m", "2h" or "7d", a number of seconds since the epoch, or a Date.',
        fix: 'Pass a value in one of those forms.',
        code: `await jwtSign(payload, key, { expirationTime: '2h' })`,
        docs: 'get-crypto-docs { "topic": "jwt" }'
    },
    {
        id: 'jwt-expired',
        package: 'crypto',
        title: 'JWT has expired',
        patterns: [/JWTExpired/, /ERR_JWT_EXPIRED/, /"exp" claim timestamp check failed/i],
        cause: 'The token is past its exp time. This is jwtVerify working as intended. Auth tokens from generateAuthToken have no exp, so this comes from a token you signed with expirationTime.',
        fix: 'Catch it and respond 401, so that the client logs in or refreshes. If it happens too early, check the server clocks.',
        code: `import { errors } from 'jose'

try {
  await jwtVerify(token, key)
} catch (error) {
  if (error instanceof errors.JWTExpired) throw new UnauthenticatedUserError('Token expired')
  throw error
}`,
        docs: 'get-crypto-docs { "topic": "jwt" }'
    },
    {
        id: 'jwt-claim-failed',
        package: 'crypto',
        title: 'JWT claim check failed',
        patterns: [/JWTClaimValidationFailed/, /ERR_JWT_CLAIM_VALIDATION_FAILED/, /claim validation failed/i],
        cause: 'A claim failed a check you passed to jwtVerify, such as issuer or audience, or nbf is in the future.',
        fix: "Compare the token's claims with the options passed to jwtVerify.",
        docs: 'get-crypto-docs { "topic": "jwt" }'
    },
    {
        id: 'jws-signature-failed',
        package: 'crypto',
        title: 'JWT signature does not match',
        patterns: [/JWSSignatureVerificationFailed/, /ERR_JWS_SIGNATURE_VERIFICATION_FAILED/, /signature verification failed/i],
        cause: 'The token was changed after signing, or was signed with a different key from the one verifying it. That commonly follows a key rotation, or a mix-up between environments.',
        fix: 'Treat it as an invalid token and respond 401. If valid tokens fail, check that the public key matches the private key that signed them.',
        docs: 'get-crypto-docs { "topic": "jwt" }'
    },
    {
        id: 'jwe-decryption-failed',
        package: 'crypto',
        title: 'JWE could not be decrypted',
        patterns: [/JWEDecryptionFailed/, /ERR_JWE_DECRYPTION_FAILED/, /decryption operation failed/i],
        cause: 'The token was changed, or was encrypted for a different key. That commonly follows a key rotation, a mix-up between environments, or a token cut short in transit.',
        fix: 'Treat it as an invalid token and respond 401. If valid tokens fail, check that JWE_PRIVATE_KEY matches the JWE_PUBLIC_KEY that encrypted them.',
        docs: 'get-crypto-docs { "topic": "auth-token" }'
    },
    {
        id: 'malformed-token',
        package: 'crypto',
        title: 'Token is malformed',
        patterns: [/JWSInvalid/, /JWEInvalid/, /JWTInvalid/, /ERR_JW[SET]_INVALID/, /Invalid Compact JW[SE]/i, /JWTs must use Compact JWS/i],
        cause: 'The value isn\'t a complete token. It may be empty or undefined, cut short, or still have a "Bearer " prefix. A JWT passed to a JWE function, or the reverse, also fails like this.',
        fix: 'Log the token\'s length and first few characters (not the whole token) where it\'s read, and strip any "Bearer " prefix. Treat it as an invalid token and respond 401.',
        docs: 'get-crypto-docs { "topic": "auth-token" }'
    },
    {
        id: 'peer-dependency-missing',
        package: 'crypto',
        title: 'A peer dependency is not installed',
        patterns: [PEER_PATTERN],
        cause: 'The @qnx/* packages keep libraries like jose, uuid, chalk and winston as peer dependencies. npm installs them by default, but not with --legacy-peer-deps or some other package manager settings.',
        fix: 'Install it directly.'
    },
    {
        id: 'zod-peer-conflict',
        package: 'response',
        title: '@qnx/response 0.x needs zod 4',
        patterns: [/ERESOLVE[\s\S]*zod/i, /zod[\s\S]*ERESOLVE/i, /unmet peer zod/i],
        cause: '@qnx/response 0.x has a peer dependency on zod 4.x, and your project has another major version.',
        fix: "Upgrade to zod 4, or upgrade @qnx/response to 1.0.0, which doesn't depend on zod.",
        code: 'npm install zod@4',
        docs: 'get-response-docs { "pattern": "install" }'
    },
    {
        id: 'qnx-errors-version-mismatch',
        package: 'errors',
        title: '@qnx/errors and your code or @qnx/response are from different versions',
        patterns: [/'@qnx\/errors' does not provide an export named/i],
        cause: "The installed @qnx/errors doesn't have that export. errorCodes, setErrorCodes and ApiResponseErrorsValue were removed in 1.0, and @qnx/response 0.8 imports errorCodes. ApiFieldErrors, NotFoundError and the other classes for one status are new in 1.0, and @qnx/response 1.0 imports them.",
        fix: 'Install the same version of both. To stay on 0.8, list @qnx/errors in your package.json as ^0.8.19.',
        code: 'npm install @qnx/errors@latest @qnx/response@latest',
        docs: 'get-error-class-docs { "errorClass": "install" }'
    },
    {
        id: 'handler-returned-nothing',
        package: 'response',
        title: 'HTML 404 from a route that exists',
        patterns: [/Cannot (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \//],
        cause: "Express found no handler that answered. Usually the route isn't registered at this method and path: check the router's mount prefix and the HTTP method. On @qnx/response 0.x, a handler that returned nothing also called next() and ended here. In 1.0, only one that calls next() itself does.",
        fix: 'Register the route at the path the client calls, add notFoundHandler for a JSON 404, and on 0.x return something from every path through the function.',
        code: `router.delete('/items/:id', apiHandler(async (req) => {
    await Item.delete(req.params.id)
    // 1.0: returning nothing sends 204 No Content.
}))
app.use(notFoundHandler)`,
        docs: 'get-response-docs { "pattern": "handler-return-values" }'
    },
    {
        id: 'request-body-empty',
        package: 'response',
        title: 'Validation fails because the request body is empty',
        patterns: [/expected object, received undefined/i, /Cannot (read|destructure) propert(y|ies)[^\n]*(req\.body|of undefined[^\n]*body)/i],
        cause: "req.body is undefined. Either the client sent no Content-Type: application/json header, so express.json() skipped the body, or express.json() isn't installed before this route.",
        fix: 'Set the header on the client, and add app.use(express.json()) before your routes.',
        code: `await fetch('/api/users', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload)
})`,
        docs: 'get-client-docs { "topic": "handling-responses" }'
    },
    {
        id: 'invalid-status-code',
        package: 'errors',
        title: 'ApiError or setStatusCode got an invalid status code',
        patterns: [/status (code )?must be an integer from/i,
            /ERR_HTTP_INVALID_STATUS_CODE/, /Invalid status code/i],
        cause: 'In 1.0, an ApiError status must be an integer from 400 to 599 and setStatusCode takes 200 to 599, so the constructor or setter throws a RangeError where the bad status is set. On 0.x, Express threw ERR_HTTP_INVALID_STATUS_CODE while sending instead.',
        fix: 'Use a real HTTP status code. For a success status on an error, send an ApiResponse instead of throwing.',
        code: `throw new ApiError('Conflict detected.', { status: 409 })`,
        docs: 'get-response-docs { "pattern": "custom-error" }'
    },
    {
        id: 'handler-not-a-function',
        package: 'response',
        title: 'apiHandler was given something else',
        patterns: [/(apiHandler|asyncValidatorHandler) needs a function/i,
            /Provided parameter value is not a function/i],
        cause: "apiHandler received a value that isn't a function. A missing or misspelled import is the usual cause, because the value is undefined. In 1.0 it throws a TypeError when the route is registered, so the app fails at startup.",
        fix: "Check the controller you pass in and how it's imported.",
        docs: 'get-response-docs { "pattern": "async-handler" }'
    },
    {
        id: 'handler-schema-undefined',
        package: 'response',
        title: 'A request schema is undefined',
        patterns: [/The (body|query|params) schema is undefined/i,
            /(apiHandler|asyncValidatorHandler) takes \(handler\) or \(schemas, handler\)/i],
        cause: 'The schemas passed to apiHandler are undefined, or come after the function. A circular import is the usual cause of an undefined schema. It would skip validation on every request, so the app fails at startup instead.',
        fix: 'Check how the schema is imported, and pass the schemas first. For a part that needs no validation, leave its key out: { body: undefined } is rejected, {} is not.',
        docs: 'get-response-docs { "pattern": "async-handler" }'
    },
    {
        id: 'headers-already-sent',
        package: 'response',
        title: 'Response sent twice',
        patterns: [/ERR_HTTP_HEADERS_SENT/, /Cannot set headers after they are sent/i],
        cause: 'Two pieces of code responded to one request. ApiResponse.send() is safe against this, so the second send is your own res.json() or res.send(). It may also run after next() has passed the request to another handler.',
        fix: "Return from the handler once it has responded, and don't mix res.json() with returned values.",
        docs: 'get-response-docs { "pattern": "handler-return-values" }'
    },
    {
        id: 'server-error-in-response',
        package: 'response',
        title: 'Client receives serverError with a stack trace',
        patterns: [/"?serverError"?\s*:/, /serverError/],
        cause: 'The server runs an older @qnx/response, which can send the name, message and stack of an unexpected error. 0.x does it by default, and 1.0.0-beta.0 to beta.6 with the exposeServerError option. 1.0.0 never does.',
        fix: 'Upgrade @qnx/response to 1.0.0, and read the details in the server log through onServerError. On 0.8.18 and 0.8.19, setResponseOptions({ exposeServerError: false }) hides them.',
        docs: 'get-response-docs { "pattern": "server-error" }'
    },
    {
        id: 'unauthenticated-message-ignored',
        package: 'errors',
        title: 'Custom UnauthenticatedUserError message is not sent (before 1.0.0)',
        patterns: [/UnauthenticatedUserError[\s\S]*(message|ignored|always)/i, /"?errorCode"?\s*:\s*"?unauthenticated/i],
        cause: 'Before @qnx/response 1.0.0 the response for this class was fixed: { errorCode: "unauthenticated", message: "Unauthenticated" }. From 1.0.0 the message you pass is sent, with errorCode "unauthenticated". unauthenticateApiResponse(res) sends "Unauthenticated".',
        fix: 'Upgrade @qnx/response and @qnx/errors to 1.0.0 or later. On an older version, throw new ApiError(message, 401) instead.',
        code: `throw new UnauthenticatedUserError('Session expired, please log in again.')`,
        docs: 'get-error-class-docs { "errorClass": "http-responses" }'
    },
    {
        id: 'client-misses-failure',
        package: 'client',
        title: 'Failed request is treated as a success',
        patterns: [/getError\(\)[\s\S]*undefined/i, /getMessage\(\)[\s\S]*undefined/i, /getData\(\)[\s\S]*undefined/i],
        cause: 'No getter tells you whether a request failed: getData() is undefined on a message-only success, and getError() is undefined on an error sent without a message or a body that is not from @qnx/response. In @qnx/client 0.x getErrors() was also undefined without field errors.',
        fix: 'Decide from the status (res.ok), or from getErrorCode(): every @qnx/response 1.0 error body has one. Then read the body with ApiSuccessResponse or ApiErrorResponse.',
        code: `const res = await fetch('/api/users/7')\nconst body = await res.json()\nif (res.ok) show(new ApiSuccessResponse<User>(body).getData())\nelse showError(new ApiErrorResponse(body).getError())`,
        docs: 'get-client-docs { "topic": "upgrading" }'
    },
    {
        id: 'error-logged-as-empty-object',
        package: 'winston',
        title: 'Log entry has an empty error',
        patterns: [/"error"\s*:\s*\{\s*\}/, /error\s*:\s*\{\s*\}/],
        cause: "Before @qnx/winston 1.0, an Error nested in metadata, such as logger.error('msg', { error: err }), was written as {}: an Error's message and stack don't serialise to JSON. Plain winston still does this.",
        fix: 'Upgrade to @qnx/winston 1.0, which writes an Error passed anywhere in the call with its name, message, stack and cause. With plain winston, pass the Error as the second argument.',
        code: `logger.error('Payment failed', err, { orderId })`,
        docs: 'get-file-logger-docs { "topic": "logging-errors" }'
    },
    {
        id: 'logs-directory-failure',
        package: 'winston',
        title: "Logger can't create its logs directory",
        patterns: [/(EEXIST|EROFS|EACCES|EPERM|ENOTDIR)[^\n]*\b(mkdir|logs)\b/i],
        cause: "Before 1.0, importing @qnx/winston created ./logs under the current working directory, and the import threw if it couldn't. From 1.0, files are opt-in: this comes from configureLogger({ file }) with a directory that can't be created, on a read-only filesystem such as a serverless host, or where a file has the directory's name.",
        fix: "Upgrade to @qnx/winston 1.0, which logs to the console by default. Turn files on only on hosts with a writable, lasting disk, and point dir at a writable path: configureLogger({ file: { dir: '/var/log/my-api' } }).",
        docs: 'get-file-logger-docs { "topic": "configuration" }'
    },
    {
        id: 'ts-env-string-undefined',
        package: 'crypto',
        title: 'TypeScript rejects process.env values',
        patterns: [/TS2345[\s\S]*string \| undefined/, /Argument of type 'string \| undefined' is not assignable/],
        cause: 'process.env values have the type string | undefined, and the key helpers need a string.',
        fix: "Check the value first. That also gives a clear error if it's missing at runtime.",
        code: `const pem = process.env.JWT_PRIVATE_KEY
if (!pem) throw new Error('JWT_PRIVATE_KEY is not set')
const key = await toPKCS8Secret(pem, 'ES256')`,
        docs: 'build-crypto-snippet'
    },
    {
        id: 'ts-jwe-options',
        package: 'crypto',
        title: 'TypeScript requires both alg and enc',
        patterns: [/Property '(alg|enc)' is missing in type/],
        cause: 'Each jweEncrypt option has a default at runtime, but its type requires both as soon as you pass options.',
        fix: 'Pass both.',
        code: `await jweEncrypt(text, key, { alg: 'ECDH-ES+A128KW', enc: 'A128GCM' })`,
        docs: 'get-crypto-docs { "topic": "jwe" }'
    },
    {
        id: 'interfaces-request-type',
        package: 'response',
        title: 'The Request type from @qnx/interfaces is not an Express request',
        patterns: [/Type 'AuthRequest' does not satisfy the constraint/, /does not exist on type 'AuthRequest'/, /Argument of type '\(req: AuthRequest/],
        cause: "Up to at least 0.8.15, a build problem makes the published Request type extend the global Fetch Request rather than Express's. It has user, url and method, but not params or query, and it isn't accepted where an Express request is needed.",
        fix: "Define the type yourself from Express's Request and the package's User.",
        code: `import type { User } from '@qnx/interfaces'
import type { Request } from 'express'

type AuthRequest = Request & { user: User }`,
        docs: 'get-package-info { "package": "@qnx/interfaces" }'
    },
    {
        id: 'mcp-session-not-found',
        package: 'mcp',
        title: 'MCP server answered "Session not found"',
        patterns: [/Session not found/i],
        cause: "Versions of the QNX MCP server up to 0.8.15 kept sessions in memory. On hosted deployments with several instances, a request reaching another instance got this 404, most often during parallel calls. Later versions don't use sessions.",
        fix: 'Update the server, or run it locally with stdio: npx -y @qnx/mcp'
    }
]
