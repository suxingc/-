const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const installer = fs.readFileSync(path.join(root, 'build/activation.nsh'), 'utf8');
const helper = fs.readFileSync(path.join(root, 'build/close-running-app.ps1'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

assert(installer.includes('!macro customCheckAppRunning'), '安装器必须覆盖运行中应用检查，以便提供强制关闭');
assert(installer.includes('Function EnsureAppClosedBeforeInstall'), '必须提供可在初始化阶段主动执行的关闭函数');
assert(installer.includes('Function un.EnsureAppClosedBeforeInstall'), '卸载器必须使用带 un. 前缀的关闭函数');
assert(installer.includes('!macro customInit') && /!macro customInit[\s\S]*Call EnsureAppClosedBeforeInstall/.test(installer), '安装页面出现前必须主动检查并询问关闭软件');
assert(/!macro customCheckAppRunning[\s\S]*Call EnsureAppClosedBeforeInstall/.test(installer), '真正写文件前必须再次检查运行中软件');
assert(installer.includes('close-running-app.ps1') && installer.includes('-Action Check') && installer.includes('-Action Close'), '安装器必须使用 Unicode 兼容助手检测并关闭进程');
assert(helper.includes('[char]0x5C0F') && helper.includes('[char]0x8BF4') && helper.includes("'IP'"), '关闭助手必须以 ASCII 安全的 Unicode 码点构造固定中文进程名');
assert(helper.includes('$currentSessionId') && helper.includes('SessionId -eq $currentSessionId'), '关闭助手只能处理当前 Windows 会话中的本软件进程');
assert(helper.includes('/PID $process.Id /T /F'), '关闭助手必须按 PID 结束完整 Electron 进程树');
assert(!installer.includes('nsProcess::FindProcess'), '安装器不得依赖 electron-builder 卸载器阶段缺失的 nsProcess 插件');
assert(installer.includes('强制关闭'), '发现程序运行时必须给用户明确提示');
assert(installer.includes('是否立即强制关闭并继续安装'), '安装器必须自动询问用户是否关闭软件');
assert(!/(?:electron\.exe|node\.exe|\*)/i.test(helper), '不得按通用进程名或通配符结束其他程序');
assert.strictEqual(pkg.build.nsis.include, 'build/activation.nsh');
assert(pkg.build.extraResources.some(item => item.from === 'build/close-running-app.ps1'), '关闭助手必须随软件安装，供卸载和后续升级使用');

console.log('installer force-close tests passed');
