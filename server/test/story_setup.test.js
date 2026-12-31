'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

test('Story uses only type 1/3 records, groups aliases and retains unknown completions', () => {
  const script = `
import save_parser_bridge as bridge
catalog = bridge.story_catalog()
ids = [h for item in catalog for h in item['ids']]
assert len(set(ids)) == len(ids)
assert set(item['chapter'] for item in catalog) == set(range(6))
done = bridge.story_progress([(0x98c85f2a,1),(0x62131f35,1),(0x03cdad54,3),(0x03da4607,2),(0x1234,1),(0x1234,1)])
assert len(done)==3, done
assert done[0]['title']=='Prologue' and set(done[0]['ids'])=={'98c85f2a','62131f35'}
assert done[1]['title']=='Thrillbillies'
assert done[2]['ids']==['00001234']
assert not bridge.story_progress([])
assert bridge.story_progress([(0x98c85f2a,1)])[0]['title']=='Prologue'
from unittest.mock import patch
import tasks
with patch.object(tasks.fl, 'Save', return_value=object()), patch.object(tasks, 'records',return_value=[(0x03cdad54,3),(0x03da4607,2)]):
    assert bridge.read_story(b'fixture')[0]['title']=='Thrillbillies'
assert 'storyUnavailable' in bridge.extract_from_jsav_bytes(b'{}')[-1]
`;
  execFileSync('python', ['-B','-c',script],{cwd:path.resolve(__dirname,'..')});
});

test('Setup validates both runtimes and rejects invalid paths before saving', t => {
  const {validateSetupPaths} = require('../vodka_manager');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'tracker-setup-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const args = {runtimeMode:'vodka',vodkaDir:root,saveDir:root,gameDir:''};
  assert.throws(()=>validateSetupPaths(args),/vodka.exe/);
  fs.writeFileSync(path.join(root,'vodka.exe'),'');
  assert.throws(()=>validateSetupPaths(args),/x64/);
  fs.writeFileSync(path.join(root,'vodka.exe'),require('./runner_fixture')());
  validateSetupPaths(args);
  assert.throws(()=>validateSetupPaths({...args,saveDir:path.join(root,'vodka.exe')}),/saveDir/);
  assert.throws(()=>validateSetupPaths({...args,gameDir:path.join(root,'missing')}),/gameDir/);
  assert.throws(()=>validateSetupPaths({...args,runtimeMode:'larpcity'}),/larp.exe/);
  fs.mkdirSync(path.join(root,'bin'));
  fs.writeFileSync(path.join(root,'series-x.cmd'),'');
  fs.mkdirSync(path.join(root,'data'));
  const larp = {...args,runtimeMode:'larpcity'};
  assert.throws(()=>validateSetupPaths({...larp,vodkaDir:path.join(root,'data')}),/larp.exe/);
  assert.throws(()=>validateSetupPaths({...larp,vodkaDir:path.join(root,'bin')}),/larp.exe/);
  fs.unlinkSync(path.join(root,'vodka.exe'));
  fs.writeFileSync(path.join(root,'bin','larp.exe'),require('./runner_fixture')());
  validateSetupPaths({...args,runtimeMode:'larpcity'});
});
