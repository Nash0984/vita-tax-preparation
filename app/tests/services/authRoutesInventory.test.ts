import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const sourceText = readFileSync(
  new URL('../../server/identity/auth.routes.ts', import.meta.url),
  'utf8',
);
const source = ts.createSourceFile(
  'auth.routes.ts',
  sourceText,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

function authorityUserPostRoutes(): ts.CallExpression[] {
  const routes: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(source) === 'router' &&
      node.expression.name.text === 'post'
    ) {
      const path = node.arguments[0];
      const routePrefix = ts.isStringLiteral(path)
        ? path.text
        : ts.isTemplateExpression(path)
          ? path.head.text
          : '';
      if (routePrefix.startsWith('/authority/users/:id/')) routes.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return routes;
}

describe('authority user operation route inventory', () => {
  it('registers each operation with a static path and preserves its guarded order', () => {
    const routes = authorityUserPostRoutes();

    expect(
      routes.map((route) => {
        const path = route.arguments[0];
        return ts.isStringLiteral(path) ? path.text : 'non-literal route';
      }),
    ).toEqual([
      '/authority/users/:id/grant',
      '/authority/users/:id/revoke',
      '/authority/users/:id/suspend',
      '/authority/users/:id/restore',
    ]);
    expect(
      routes.slice(1).map((route) => route.getText(source)),
    ).toEqual([
      expect.stringContaining("operation: 'revoke'"),
      expect.stringContaining("operation: 'suspend'"),
      expect.stringContaining("operation: 'restore'"),
    ]);
    for (const route of routes) {
      expect(route.getText(source)).toContain('requireAuth');
      expect(route.getText(source)).toContain("requireRole('admin')");
    }
  });
});