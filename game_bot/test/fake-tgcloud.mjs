// A stand-in for `tgcloud run <module> <args>`: runs the module on a local database file (FAKE_CLOUD_DB)
// and prints the result the way the CLI does. For the test of server/import-cloud.mjs.
import '../server/sdk/register.mjs';

const { setupDatabase } = await import('../server/sdk/db.mjs');
const [module, args] = process.argv.slice(-2);
setupDatabase(await import('../tgcloud/schema.js'), process.env.FAKE_CLOUD_DB);
const result = await (await import(`../tgcloud/${module}.js`)).default(JSON.parse(args));
console.log(`> ${module.split('/')[1]}(${args})\n- Running...\n< {data:"${result.data}"}  9ms`);
