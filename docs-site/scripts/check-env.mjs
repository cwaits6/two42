import { ENV_EXAMPLE, ENV_PAGE, missingFromPage, readRepoFile } from './env-docs.mjs';

const missing = missingFromPage(readRepoFile(ENV_EXAMPLE), readRepoFile(ENV_PAGE));
for (const name of missing) {
  console.error(`::error file=${ENV_PAGE}::${name} is in ${ENV_EXAMPLE} but not on the Environment variables page.`);
}
if (missing.length > 0) {
  console.error(`\n${missing.length} variable(s) from ${ENV_EXAMPLE} missing from ${ENV_PAGE}. Add a row for each.`);
  process.exit(1);
}
console.log(`Every variable in ${ENV_EXAMPLE} is on the Environment variables page.`);
