import {
    ApiError,
    ConflictError,
    FieldErrorCollection,
    InvalidValueError,
    ValidationError
} from '@qnx/errors'
import type { FieldErrors } from '@qnx/errors'

describe('FieldErrorCollection', () => {
    describe('addError', () => {
        it('collects one error', () => {
            const errors = new FieldErrorCollection().addError('email', 'Email is required.')

            expect(errors.toJSON()).toEqual({ email: ['Email is required.'] })
        })

        it('collects several fields, and several messages per field, in the order added', () => {
            const errors = new FieldErrorCollection()
                .addError('password', 'Use at least 8 characters.')
                .addError('email', 'Email is required.')
                .addError('password', 'Include a number.')

            expect(Object.entries(errors.toJSON())).toEqual([
                ['password', ['Use at least 8 characters.', 'Include a number.']],
                ['email', ['Email is required.']]
            ])
        })

        it('keeps a repeated message of a field once', () => {
            const errors = new FieldErrorCollection()
                .addError('email', 'Required.')
                .addError('email', 'Too short.')
                .addError('email', 'Required.')
                .addError('name', 'Required.')

            expect(errors.toJSON()).toEqual({
                email: ['Required.', 'Too short.'],
                name: ['Required.']
            })
        })

        // Field names can come from the request. On a plain object, the first of these already has a
        // value, and the last sets the prototype.
        it.each(['constructor', 'toString', '__proto__', 'addError', ''])(
            'takes any field name: "%s"',
            (field) => {
                const errors = new FieldErrorCollection()
                expect(errors.hasErrors(field)).toBe(false)

                errors.addError(field, 'Unknown field.').addError(field, 'Remove it.')

                expect(errors.hasErrors(field)).toBe(true)
                expect(Object.entries(errors.toJSON())).toEqual([
                    [field, ['Unknown field.', 'Remove it.']]
                ])
                expect(Object.getPrototypeOf(errors.toJSON())).toBe(Object.prototype)
            }
        )

        it.each([undefined, null, 5, ['Bad.'], { message: 'Bad.' }])(
            'throws a TypeError for the message %j, and adds nothing',
            (message) => {
                const errors = new FieldErrorCollection()

                expect(() => errors.addError('email', message as never)).toThrow(
                    new TypeError('Each error of "email" must be a string.')
                )
                expect(errors.hasErrors()).toBe(false)
            }
        )
    })

    describe('addErrors', () => {
        it('takes one message or a list per field', () => {
            const errors = new FieldErrorCollection().addErrors({
                email: 'Email is required.',
                password: ['Too short.', 'Needs a digit.']
            })

            expect(errors.toJSON()).toEqual({
                email: ['Email is required.'],
                password: ['Too short.', 'Needs a digit.']
            })
        })

        it('adds to the errors that are already there, without repeating a message', () => {
            const errors = new FieldErrorCollection()
                .addError('email', 'Required.')
                .addErrors({ email: ['Required.', 'Too short.'], name: 'Required.' })

            expect(errors.toJSON()).toEqual({
                email: ['Required.', 'Too short.'],
                name: ['Required.']
            })
        })

        it('takes another collection, and leaves it unchanged', () => {
            const address = new FieldErrorCollection().addError('city', 'Required.')
            const errors = new FieldErrorCollection().addError('email', 'Required.')

            errors.addErrors(address).addError('city', 'Unknown city.')

            expect(errors.toJSON()).toEqual({
                email: ['Required.'],
                city: ['Required.', 'Unknown city.']
            })
            expect(address.toJSON()).toEqual({ city: ['Required.'] })
        })

        // A validator can have a key for every field, and another API can send null for "none".
        it.each([undefined, null, []])('leaves out a field whose errors are %j', (none) => {
            const found = { email: none, age: 'Required.' } as FieldErrors
            const errors = new FieldErrorCollection().addErrors(found)

            expect(errors.toJSON()).toStrictEqual({ age: ['Required.'] })
            expect(errors.hasErrors('email')).toBe(false)
        })

        // TypeScript reports these, but not in JavaScript or for an `any` value.
        it.each([
            ['a nested object', { address: { city: 'Required.' } }],
            ['objects in the list', { email: [{ message: 'Bad.' }] }],
            ['a list in the list', { email: [['Bad.']] }],
            ['a number', { age: 5 }],
            ['null in the list', { email: [null] }],
            ['a list without field names', ['Bad.']],
            ['a string without a field name', 'Bad.'],
            ['null', null],
            ['undefined', undefined],
            ['an error instead of its field errors', new ConflictError()]
        ])('throws a TypeError for %s', (_, wrong) => {
            const errors = new FieldErrorCollection()
            expect(() => errors.addErrors(wrong as FieldErrors)).toThrow(TypeError)
            expect(() => errors.addErrors(wrong as FieldErrors)).toThrow(
                /^(Field errors must be an object, such as|Each error of ".+" must be a string\.)/
            )
        })
    })

    describe('hasErrors', () => {
        it('is false for an empty collection', () => {
            const errors = new FieldErrorCollection()

            expect(errors.hasErrors()).toBe(false)
            expect(errors.addErrors({}).hasErrors()).toBe(false)
            expect(errors.toJSON()).toEqual({})
        })

        it('tells whether there are any errors, or errors for one field', () => {
            const errors = new FieldErrorCollection().addError('email', 'Required.')

            expect(errors.hasErrors()).toBe(true)
            expect(errors.hasErrors('email')).toBe(true)
            expect(errors.hasErrors('name')).toBe(false)
        })
    })

    describe('clear', () => {
        it('removes all errors, and the collection can be used again', () => {
            const errors = new FieldErrorCollection().addErrors({ email: 'Required.', name: 'A.' })

            expect(errors.clear().hasErrors()).toBe(false)
            expect(errors.hasErrors('email')).toBe(false)
            expect(errors.toJSON()).toEqual({})

            errors.addError('email', 'Required.')
            expect(errors.toJSON()).toEqual({ email: ['Required.'] })
        })
    })

    describe('toJSON', () => {
        it('returns a copy, so changing it does not change the collection', () => {
            const errors = new FieldErrorCollection().addError('email', 'Required.')

            const copy = errors.toJSON()
            copy.email.push('Changed.')
            copy.name = ['Added.']

            expect(errors.toJSON()).toEqual({ email: ['Required.'] })
        })

        it('is what JSON.stringify sends, so a collection never becomes an empty object', () => {
            const errors = new FieldErrorCollection().addError('email', 'Required.')

            expect(JSON.stringify({ errors })).toBe('{"errors":{"email":["Required."]}}')
        })
    })

    describe('with the error classes', () => {
        const errors = new FieldErrorCollection()
            .addError('email', 'Email is required.')
            .addError('email', 'Email is too short.')
        const plain = { email: ['Email is required.', 'Email is too short.'] }

        it('gives the same error as a plain object', () => {
            const collected = new ValidationError('Validation failed', { errors })

            expect(collected.errors).toEqual(plain)
            expect(collected.toJSON()).toEqual(
                new ValidationError('Validation failed', { errors: plain }).toJSON()
            )
        })

        it('keeps the message, status, code and cause of the error', () => {
            const cause = new Error('duplicate key')

            const conflict = new ConflictError('Already registered.', {
                errors,
                code: 'email_taken',
                cause
            })
            expect(conflict).toMatchObject({
                message: 'Already registered.',
                status: 409,
                code: 'email_taken',
                errors: plain
            })
            expect(conflict.cause).toBe(cause)

            const declined = new ApiError('Declined.', { status: 422, errors })
            expect(declined).toMatchObject({ message: 'Declined.', status: 422, errors: plain })
            expect(declined.code).toBeUndefined()
        })

        it('gives the error its own copy', () => {
            const reused = new FieldErrorCollection().addError('email', 'Required.')
            const first = new ValidationError('Validation failed', { errors: reused })

            reused.clear().addError('name', 'Required.')
            const second = new ValidationError('Validation failed', { errors: reused })

            expect(first.errors).toEqual({ email: ['Required.'] })
            expect(second.errors).toEqual({ name: ['Required.'] })
        })

        it('gives an error without field errors when it is empty', () => {
            const none = new FieldErrorCollection()
            expect(new ValidationError('x', { errors: none }).errors).toBeUndefined()
        })

        it('collects the field errors of errors that were caught', () => {
            const found = new FieldErrorCollection()
            for (const error of [
                new InvalidValueError('Email is taken.', { key: 'email' }),
                new ValidationError('x', {
                    errors: { email: 'Email is taken.', name: 'Required.' }
                }),
                new ConflictError()
            ]) {
                found.addErrors(error.errors ?? {})
            }

            expect(found.toJSON()).toEqual({ email: ['Email is taken.'], name: ['Required.'] })
        })
    })
})
