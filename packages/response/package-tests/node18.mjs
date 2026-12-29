/**
 * Checks the built package on the oldest Node it supports, which Vitest no longer runs on. Plain
 * Node, without a test runner: `node packages/response/package-tests/node18.mjs` after a build.
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import * as esmErrors from '@qnx/errors'
import * as esmResponse from '@qnx/response'

const require = createRequire(import.meta.url)
const builds = {
  ESM: [esmResponse, esmErrors],
  CJS: [require('@qnx/response'), require('@qnx/errors')]
}

const nameSchema = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) =>
      typeof value?.name === 'string'
        ? { value: { name: value.name.trim() } }
        : { issues: [{ message: 'Name is required.', path: ['name'] }] }
  }
}

for (const [format, [response, errors]] of Object.entries(builds)) {
  const { apiErrorHandler, apiHandler, notFoundHandler, setResponseOptions } = response

  // The stack names the class and starts where the error was created, not in its constructors.
  const [header, firstFrame] = new errors.NotFoundError().stack.split('\n')
  assert.equal(header, 'NotFoundError: Resource not found.')
  assert.match(firstFrame, /node18\.mjs/)

  const logged = []
  setResponseOptions({ onServerError: (error) => logged.push(error.message) })

  for (const version of ['express4', 'express']) {
    const express = require(version)
    const app = express()
    app.use(express.json())
    app.post(
      '/users',
      apiHandler({ body: nameSchema }, async (req) =>
        response.initializeApiResponse().setStatusCode(201).setData(req.body)
      )
    )
    app.get(
      '/me',
      apiHandler(async (req, _res, next) => {
        req.auth = { id: 1 }
        next()
      }),
      apiHandler((req) => req.auth)
    )
    app.get(
      '/later',
      apiHandler((_req, res) => {
        setTimeout(() => res.json({ later: true }), 5)
      })
    )
    app.get(
      '/missing',
      apiHandler(() => {
        throw new errors.NotFoundError('User not found.')
      })
    )
    app.get(
      '/fails',
      apiHandler(async () => {
        throw new Error('secret')
      })
    )
    app.get(
      '/web',
      apiHandler(() => new Response('text'))
    )
    app.delete(
      '/users',
      apiHandler(() => undefined)
    )
    app.use(notFoundHandler)
    app.use(apiErrorHandler)

    const server = app.listen(0)
    await once(server, 'listening')
    const send = async (method, path, body) => {
      const result = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method,
        body,
        headers: { 'content-type': 'application/json', connection: 'close' }
      })
      const text = await result.text()
      return [result.status, text && JSON.parse(text)]
    }
    const error = (message, errorCode) => ({ message, error: message, errorCode })
    const serverError = error('Something went wrong. Please try again.', 'server_error')

    logged.length = 0
    assert.deepEqual(await send('POST', '/users', '{"name":" Ada "}'), [
      201,
      { data: { name: 'Ada' } }
    ])
    assert.deepEqual(await send('POST', '/users', '{}'), [
      400,
      {
        ...error('Name is required.', 'validation_failed'),
        errors: { name: ['Name is required.'] }
      }
    ])
    assert.equal((await send('POST', '/users', '{"name":'))[0], 400)
    assert.deepEqual(await send('GET', '/me'), [200, { data: { id: 1 } }])
    assert.deepEqual(await send('GET', '/later'), [200, { later: true }])
    assert.deepEqual(await send('GET', '/missing'), [404, error('User not found.', 'not_found')])
    assert.deepEqual(await send('GET', '/nope'), [404, error('Route not found.', 'not_found')])
    assert.deepEqual(await send('GET', '/fails'), [500, serverError])
    assert.deepEqual(await send('GET', '/web'), [500, serverError])
    assert.deepEqual(await send('DELETE', '/users'), [204, ''])
    assert.equal(logged.length, 2)
    assert.equal(logged[0], 'secret')

    server.close()
    console.log(`Node ${process.versions.node}: ${format} + ${version} passed`)
  }
}
