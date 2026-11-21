// Entry for `npm run build:module`: builds the runtime as one ES-module
// inscription (dist/module.js) that other inscriptions import from chain,
// the same way they import three.js. Export whatever you want to share.

export * from './stack/index.js'
