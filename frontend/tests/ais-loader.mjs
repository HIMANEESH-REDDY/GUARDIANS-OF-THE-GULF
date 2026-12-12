// Node 22 test-only resolver for Vite's extensionless TypeScript imports.
export async function resolve(specifier, context, nextResolve) {
  try { return await nextResolve(specifier, context); }
  catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.')) throw e;
    return nextResolve(specifier + '.ts', context);
  }
}
