/*
 * Собирает приложение для macOS «Квиз-Кнопка.app» (обычная папка-бандл, без Xcode).
 * Запуск: node tools/build-mac-app.js
 * Внутрь кладётся копия игры (server.js, lib, public, packs), поэтому после правок игры
 * приложение нужно пересобрать этой же командой.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'Квиз-Кнопка.app');
const C = path.join(APP, 'Contents');
const VERSION = require(path.join(ROOT, 'package.json')).version;

fs.rmSync(APP, { recursive: true, force: true });
fs.mkdirSync(path.join(C, 'MacOS'), { recursive: true });
fs.mkdirSync(path.join(C, 'Resources', 'game'), { recursive: true });

fs.writeFileSync(path.join(C, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>kviz-knopka</string>
  <key>CFBundleIdentifier</key><string>com.kvizknopka.mac</string>
  <key>CFBundleName</key><string>Квиз-Кнопка</string>
  <key>CFBundleDisplayName</key><string>Квиз-Кнопка</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>10.13</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`);
fs.writeFileSync(path.join(C, 'PkgInfo'), 'APPL????');

const exe = path.join(C, 'MacOS', 'kviz-knopka');
fs.copyFileSync(path.join(__dirname, 'mac', 'launcher.sh'), exe);
fs.chmodSync(exe, 0o755);
fs.copyFileSync(path.join(__dirname, 'mac', 'AppIcon.icns'), path.join(C, 'Resources', 'AppIcon.icns'));

const game = path.join(C, 'Resources', 'game');
fs.copyFileSync(path.join(ROOT, 'server.js'), path.join(game, 'server.js'));
fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(game, 'package.json'));
for (const d of ['lib', 'public', 'packs']) fs.cpSync(path.join(ROOT, d), path.join(game, d), { recursive: true });
fs.rmSync(path.join(game, 'packs', 'media', '.gitkeep'), { force: true });
fs.writeFileSync(path.join(game, '.version'), 'bundled\n'); // встроенная версия; скачанные обновления пишут сюда sha коммита

console.log('Готово: ' + path.relative(process.cwd(), APP));
