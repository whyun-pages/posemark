'use strict';
// GitHub Release notes for a version, built from the "What's new" text in the store listings so
// the Release and the Microsoft Store submission say the same thing. Chinese first, then English.
//   node docs/store/release-notes.cjs [X.Y.Z]   (defaults to package.json's version; prints the notes)
const fs = require('node:fs');
const path = require('node:path');

const LANGUAGES = [
  {
    file: 'listing.zh-CN.md',
    heading: '此版本中的新增功能',
    intro: (v) => `用于 ${v} 更新提交。`,
    downloads: 'Windows 提供安装程序和免安装 ZIP，macOS 提供 Intel 与 Apple Silicon DMG，Linux 提供 AppImage 和 DEB。GitHub 下载包尚未进行代码签名。Microsoft Store 安装包由发布流程单独生成，本次 GitHub 发布不代表商店版本已更新。',
  },
  {
    file: 'listing.en-US.md',
    heading: "What's new in this version",
    intro: (v) => `Text for the ${v} update.`,
    downloads: 'Downloads include a Windows installer and portable ZIP, macOS DMGs for Intel and Apple Silicon, and Linux AppImage and DEB packages. GitHub packages are unsigned. The Microsoft Store package is built separately; publishing this GitHub release does not update the Store listing.',
  },
];

/** The "What's new" text of one listing, checked to be the one written for `version`. */
function whatsNew(markdown, { file, heading, intro }, version) {
  const section = markdown.replace(/\r\n/g, '\n').split('\n## ' + heading + '\n')[1]?.split('\n## ')[0];
  if (!section) throw Error(`${file}: missing section "${heading}"`);
  if (!section.includes(intro(version))) throw Error(`${file}: "${heading}" is not written for ${version} (expected "${intro(version)}")`);
  const text = section.match(/```\n([\s\S]*?)\n```/)?.[1]?.trim();
  if (!text) throw Error(`${file}: "${heading}" has no text`);
  return text;
}

/** `read(file)` returns a listing file's content. */
function releaseNotes(version, read) {
  return LANGUAGES.map((language) => `${whatsNew(read(language.file), language, version)}\n\n${language.downloads}\n`).join('\n---\n\n');
}

module.exports = { releaseNotes };

if (require.main === module) {
  const version = (process.argv[2] || require('../../package.json').version).replace(/^v/, '');
  process.stdout.write(releaseNotes(version, (file) => fs.readFileSync(path.join(__dirname, file), 'utf8')));
}
