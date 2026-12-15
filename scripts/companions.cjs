'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');

// These two independent projects have no public upstream. Only update the
// local version fields and generated files, never stage their working trees.
module.exports = function companions(version, required) {
  const ext = path.resolve(__dirname, '../../micro-tools-browser-ext');
  const mini = path.resolve(__dirname, '../../micro-tools-miniprogram');
  const run = (cwd, cmd, ...args) => execFileSync(cmd, args, {cwd, encoding:'utf8'});
  const pairs = [
    [ext, 'manifest.json', /("version":\s*")(\d+\.\d+\.\d+)"/],
    [mini, 'app.js', /(version:\s*')(\d+\.\d+\.\d+)'/]
  ];
  for (const [dir, name, pattern] of pairs) {
    if (!fs.existsSync(dir) && !required) continue;
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, 'utf8');
    const match = text.match(pattern);
    assert(match && match[2].localeCompare(version, 'en', {numeric:true}) <= 0, '请核对版本 '+file);
    if (match[2] !== version) {
      const log = path.join(dir,'CHANGELOG.md');
      const before = fs.readFileSync(log,'utf8');
      assert(before.startsWith('# 更新记录\n'));
      const entry = '## v'+version+'（本地版本同步）\n\n- 与科研小盒同步版本号。\n\n';
      if (!before.includes('## v'+version+'（')) fs.writeFileSync(log,before.replace(/^# 更新记录\n\n/,'# 更新记录\n\n'+entry));
      fs.writeFileSync(file,text.replace(pattern,token=>token.replace(match[2],version)));
    }
    if (dir===ext) {
      const datasets = require('../assets/data/journals/manifest.json');
      for (const {file,sha256} of [datasets.jcr,datasets.ccf]) {
        const data = fs.readFileSync(path.join(dir,'data',path.basename(file)));
        assert.equal(require('node:crypto').createHash('sha256').update(data).digest('hex'),sha256,'扩展期刊数据与主项目不一致');
      }
      run(dir,'bash','pack.sh');
      const zip = 'dist/micro-tools-browser-ext-v'+version+'.zip';
      run(dir,'unzip','-tq',zip);
      assert.equal(JSON.parse(run(dir,'unzip','-p',zip,'manifest.json')).version,version);
    } else {
      run(dir,process.execPath,'scripts/sync_research.js');
      run(dir,process.execPath,'scripts/check.js');
      assert.equal(fs.readFileSync(file,'utf8').match(pattern)[2],version);
    }
    console.log(path.basename(dir)+' v'+version+' 本地检查通过');
  }
};
