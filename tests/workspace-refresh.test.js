const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'src/components/workspace-handler.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');

assert(html.includes('id="btn-refresh-workspace"'), '项目进度页必须提供刷新全部数据按钮');
assert(js.includes("getElementById('btn-refresh-workspace')"), '刷新按钮必须绑定点击事件');
assert(js.includes('editor.value !== loadedChapterContent'), '刷新前必须检测未保存的正文修改');
assert(js.includes('await loadStorageSettings()'), '刷新必须重新读取作品保存位置');
assert(js.includes('refreshProjectSelects(projectName)'), '刷新必须重新扫描项目列表和项目数据');
assert(js.includes('refreshChapterEditor(projectName, chapterIndex)'), '刷新后必须保持并重载当前章节');
assert(css.includes('.progress-page-head'), '刷新按钮必须拥有项目进度页布局样式');

console.log('workspace refresh tests passed');
