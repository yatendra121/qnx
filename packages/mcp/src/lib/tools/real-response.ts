import type { Response as ExResponse } from 'express'

export interface CapturedResponse {
    statusCode: number
    body: unknown
}

/**
 * Runs real @qnx/response code against a stand-in for Express's `res` and returns what it sent,
 * so a preview shows what the library does rather than a copy of its behaviour that can drift.
 */
export function captureResponse(send: (res: ExResponse) => unknown): CapturedResponse {
    const captured: CapturedResponse = { statusCode: 200, body: undefined }
    const res = {
        headersSent: false,
        status(code: number) {
            captured.statusCode = code
            return res
        },
        // @qnx/response 1.0 sends with res.json; send is kept for a body sent another way.
        json(body: unknown) {
            // What a client receives: JSON has no undefined values or class instances.
            captured.body = JSON.parse(JSON.stringify(body))
            return res
        },
        send(body: unknown) {
            captured.body = body
            return res
        },
        end() {
            return res
        }
    }
    send(res as unknown as ExResponse)
    return captured
}

/**
 * The statuses @qnx/response 1.0 accepts: an ApiError takes 400-599 and setStatusCode takes
 * 200-599. Both throw a RangeError for anything else. */
export function isValidStatusCode(code: number, kind: 'success' | 'error' = 'error') {
    return Number.isInteger(code) && code >= (kind === 'error' ? 400 : 200) && code <= 599
}

export const INVALID_STATUS_MESSAGE =
    'An error status must be an integer from 400 to 599, and a success status from 200 to 599. Anything else throws a RangeError where the error or response is created.'
