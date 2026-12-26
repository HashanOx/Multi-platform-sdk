{
  "name": "__NAME__",
  "version": "1.0.0",
  "private": true,
  "description": "Multi-platform bot built with @hashanox/sdk",
  "main": "src/index.js",
  "scripts": {
    "start": "node src/index.js",
    "dev": "node --watch src/index.js",
    "test": "node --test \"test/*.test.mjs\""
  },
  "engines": {
    "node": ">=22"
  },
  "dependencies": {
    "@hashanox/sdk": "^__SDK_VERSION__"
  }
}
