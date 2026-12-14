import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { releaseNotes } = require('../docs/store/release-notes.cjs');

const listing = (heading, intro, text) => `# Listing\n\n## ${heading}\n\n${intro}\n\n\`\`\`\n${text}\n\`\`\`\n\n## Next\n\n\`\`\`\nother\n\`\`\`\n`;
const files = (version) => ({
  'listing.zh-CN.md': listing('此版本中的新增功能', `用于 ${version} 更新提交。`, '中文第一段\n\n中文第二段'),
  'listing.en-US.md': listing("What's new in this version", `Text for the ${version} update.`, 'English one\n\nEnglish two'),
});

test('releaseNotes puts the Chinese then the English "What\'s new" text, each with the download note', () => {
  const notes = releaseNotes('1.2.3', (f) => files('1.2.3')[f]);
  const [zh, en] = notes.split('\n---\n\n');
  assert.match(zh, /^中文第一段\n\n中文第二段\n\nWindows 提供安装程序/);
  assert.match(en, /^English one\n\nEnglish two\n\nDownloads include/);
  assert.ok(!notes.includes('other'));
});

test('releaseNotes refuses a listing still written for another version', () => {
  assert.throws(() => releaseNotes('1.2.4', (f) => files('1.2.3')[f]), /not written for 1\.2\.4/);
});

test('the repository listings give notes for the current version', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const read = (f) => readFileSync(new URL(`../docs/store/${f}`, import.meta.url), 'utf8');
  assert.ok(releaseNotes(version, read).includes('\n---\n\n'));
});
