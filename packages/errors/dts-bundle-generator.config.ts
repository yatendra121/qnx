const config = {
  // The config of the type check. The default, tsconfig.json, has an older `lib`, without Error's `cause` option.
  compilationOptions: { preferredConfigPath: './tsconfig.lib.json' },
  entries: [
    {
      filePath: './src/index.ts',
      outFile: `./dist/${'index'}.d.ts`,
      noCheck: false,
    },
  ],
};

module.exports = config;
