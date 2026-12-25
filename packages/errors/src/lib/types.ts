/** Field errors as they are sent: every field has a list of messages. */
export type ApiResponseErrors = Record<string, string[]>

/**
 * Field errors as you pass them to an error class: one message or a list per field,
 * `{ email: 'Email is required.' }` or `{ email: ['Too short.', 'Needs a digit.'] }`.
 */
export type FieldErrors = Record<string, string | string[]>
