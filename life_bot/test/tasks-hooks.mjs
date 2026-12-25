export async function resolve(specifier, context, next) {
  if (specifier === 'sdk/tasks') return { url: new URL('./tasks-sdk.mjs', import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
