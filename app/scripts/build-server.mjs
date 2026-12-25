import { createRequire } from 'node:module';
import { build } from 'esbuild';

// Workspace packages export TypeScript source. Bundle them into the server;
// only installed third-party packages may remain external to plain Node.
await build({
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  alias: { '@shared': './shared' },
  outfile: 'dist/server/index.js',
  plugins: [{
    name: 'bundle-workspace-packages',
    setup(context) {
      context.onResolve({ filter: /^@workspace\// }, (args) => ({
        path: createRequire(args.importer || import.meta.url).resolve(args.path),
      }));
    },
  }],
});
