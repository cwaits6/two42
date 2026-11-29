import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ENV_EXAMPLE, ENV_PAGE, envNames, missingFromPage, readRepoFile } from './env-docs.mjs';

describe('envNames', () => {
  test('reads set and commented-out variables, and ignores prose comments', () => {
    const text = [
      '# App Config',
      'NEXT_PUBLIC_SITE_URL=http://localhost:3000',
      '# NEXT_PUBLIC_LANDING_URL=https://your.domain',
      '#RECORDS_KEY_SECRET=',
      '# Unset, one host serves all.',
      'lowercase=ignored',
    ].join('\n');
    assert.deepEqual(envNames(text), ['NEXT_PUBLIC_LANDING_URL', 'NEXT_PUBLIC_SITE_URL', 'RECORDS_KEY_SECRET']);
  });

  test('reads an export prefix and spaces before the equals sign', () => {
    const text = ['export RESEND_API_KEY=', 'CRON_SECRET =x', '# export SITE_URL = x'].join('\n');
    assert.deepEqual(envNames(text), ['CRON_SECRET', 'RESEND_API_KEY', 'SITE_URL']);
  });
});

describe('missingFromPage', () => {
  test('names a variable the page never shows in code formatting', () => {
    const env = 'RESEND_API_KEY=\n# RECORDS_KEY_SECRET=\n';
    const page = '| `RESEND_API_KEY` | yes |\nThe RECORDS_KEY_SECRET is optional.';
    assert.deepEqual(missingFromPage(env, page), ['RECORDS_KEY_SECRET']);
  });

  test('the repository page lists every variable in .env.example', () => {
    assert.deepEqual(missingFromPage(readRepoFile(ENV_EXAMPLE), readRepoFile(ENV_PAGE)), []);
  });
});
