// Express 4, installed as the dev-only alias `express4`, has the same API these tests use.
declare module 'express4' {
    import express from 'express'
    export default express
}
