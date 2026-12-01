// The first device run crashed with "No routes found": an empty src/app/ made
// expo-router ignore the screens in app/. The typecheck and unit tests passed.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');

describe('screen files', () => {
  it('are where expo-router looks, and in one place only', () => {
    // src/app wins over app/ whenever it exists, even when it is empty.
    const routes = existsSync(path.join(root, 'src/app')) ? 'src/app' : 'app';
    for (const file of ['_layout.tsx', 'index.tsx', 'settings.tsx', 'txn/[id].tsx']) {
      expect(existsSync(path.join(root, routes, file)), `${routes}/${file}`).toBe(true);
    }
    expect(existsSync(path.join(root, 'app')) && existsSync(path.join(root, 'src/app'))).toBe(false);
  });
});
