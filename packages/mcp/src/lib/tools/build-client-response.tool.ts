import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ApiErrorResponse, ApiSuccessResponse } from '@qnx/client'
import { z } from 'zod'
import { jsonResult, readOnlyTool } from './shared'

export function registerBuildClientResponseTool(server: McpServer) {
    server.registerTool(
        'build-client-response',
        {
            ...readOnlyTool('Preview how @qnx/client reads a body'),
            description: [
                'Show what the @qnx/client getters return for a response body: give the body, and this runs the real classes.',
                'A body with an errorCode is read with ApiErrorResponse (getError, getErrorCode, getErrors), any other with ApiSuccessResponse (getData, getMessage).',
                'For how to get the body, see get-client-docs with topic handling-responses.'
            ].join('\n'),
            inputSchema: {
                body: z.record(z.string(), z.unknown()).describe('The response body as JSON, such as { "data": { "id": 1 } } or { "message": "Not found.", "error": "Not found.", "errorCode": "not_found" }')
            }
        },
        async ({ body }) => {
            const json = JSON.stringify(body)
            if (typeof body['errorCode'] === 'string') {
                const response = new ApiErrorResponse({ ...body, errorCode: body['errorCode'] })
                const result = { getError: response.getError(), getErrorCode: response.getErrorCode(), getErrors: response.getErrors() }
                return jsonResult({
                    class: 'ApiErrorResponse',
                    result,
                    snippet: [
                        `import { ApiErrorResponse } from '@qnx/client'`,
                        ``,
                        `const error = new ApiErrorResponse(${json})`,
                        `error.getError() // ${JSON.stringify(result.getError) ?? 'undefined'}`,
                        `error.getErrorCode() // ${JSON.stringify(result.getErrorCode)}`,
                        `error.getErrors() // ${JSON.stringify(result.getErrors)}`
                    ].join('\n'),
                    notes: ['getError() is safe to show to users. getErrors() is {} when there are no field errors.']
                })
            }
            const response = new ApiSuccessResponse(body)
            const result = { getData: response.getData(), getMessage: response.getMessage() }
            return jsonResult({
                class: 'ApiSuccessResponse',
                result,
                snippet: [
                    `import { ApiSuccessResponse } from '@qnx/client'`,
                    ``,
                    `const response = new ApiSuccessResponse(${json})`,
                    `response.getData() // ${JSON.stringify(result.getData) ?? 'undefined'}`,
                    `response.getMessage() // ${JSON.stringify(result.getMessage) ?? 'undefined'}`
                ].join('\n'),
                notes: ['Pass the data type, as in new ApiSuccessResponse<User>(body), to type getData().']
            })
        }
    )
}
