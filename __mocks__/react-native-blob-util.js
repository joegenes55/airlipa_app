/* eslint-env node */
/**
 * Test double for react-native-blob-util.
 *
 * Jest auto-applies a root `__mocks__` entry for a package in node_modules, which is what this needs:
 * the real module's first act is to reach for a native TurboModule that does not exist in the test
 * renderer, so requiring it throws before any assertion runs. Metro still resolves the real library.
 *
 * The shapes that matter are kept honest: `fs.dirs.DocumentDir` is a real-looking absolute path,
 * `writeFile` resolves with a byte count like the native side does, and `open.file` resolves so the
 * app's "no viewer is not a failed download" branch can be driven by making it reject.
 */
const DocumentDir = '/data/user/0/com.airlipa.app/files';

module.exports = {
  fs: {
    dirs: {
      DocumentDir,
      CacheDir: '/data/user/0/com.airlipa.app/cache',
      DownloadDir: '/storage/emulated/0/Download',
    },
    writeFile: jest.fn(() => Promise.resolve(0)),
  },
  open: {
    file: jest.fn(() => Promise.resolve()),
    chooser: jest.fn(() => Promise.resolve()),
  },
  base64: {
    encode: input => Buffer.from(input, 'binary').toString('base64'),
    decode: input => Buffer.from(input, 'base64').toString('binary'),
  },
  /** The chainable request builder; the app never fetches, but the real module always exposes it. */
  config: () => ({
    fetch: () => ({
      then: resolve => Promise.resolve({ path: () => `${DocumentDir}/blob.tmp` }).then(resolve),
    }),
  }),
  __setBlocksSuite: () => ({
    then: resolve => resolve(undefined),
  }),
};
