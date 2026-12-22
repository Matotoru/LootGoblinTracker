'use strict';
// Reuse the Full renderer without linking HTTP transport or changing Full sources.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {loadOverlayPinsCatalog,loadLiveActionPins}=require('../server/live_action_matcher');
const atlas=require('../dashboard/overlay-atlas.json');
process.chdir(path.join(__dirname,'..'));
const out=process.argv[2],build=path.join(path.dirname(out),'lite-build');
assert(['dist/LootGoblinLite','dist/release170/LootGoblinLite'].some(p=>path.resolve(out)===path.resolve(p)));
const write=(file,data)=>{ fs.mkdirSync(path.dirname(file),{recursive:true});if(!fs.existsSync(file)||!fs.readFileSync(file).equals(Buffer.from(data)))fs.writeFileSync(file,data); };
// Only public verification constants. No user key material is accessed by the build.
const reader=fs.readFileSync('vendor/save-garage/engine/xboxsave.py','utf8');
const digest=reader.match(/^KEYS_FINGERPRINT = ['"]([0-9a-f]{64})['"]/m)[1];
const rounds=reader.split('_K256 = (')[1].split(')')[0].match(/0x[0-9a-f]{8}/g);
assert.equal(rounds.length,64);
write(build+'/reader.inc','constexpr char expected[]="'+digest+'";\nconstexpr uint32_t constants[]={'+rounds.join(',')+'};\n');
const clothing=JSON.parse(require('node:child_process').execFileSync('runtime/python/python.exe',
  ['-B','-c',"import sys,json;sys.path.insert(0,'server');import save_parser_bridge as s;print(json.dumps(s.CLOTHING_PICKUP_GARMENTS))"]));
write(build+'/clothing.inc',Object.entries(clothing).flatMap(([id,keys])=>keys.map(k=>'{"'+k+'","'+id+'"},')).join('\n'));
const copy=(from,to)=>write(path.join(out,to),fs.readFileSync(from));
const icons=c=>c.startsWith('cardset:')?'card':c.startsWith('standout:')?'standout_car':
  c.startsWith('v-')?'v_spawn':atlas.catMap[c]||'landmark';

const ext=JSON.parse(require('node:child_process').execFileSync('runtime/python/python.exe',
  ['-B','server/save_parser_bridge.py','--catalog-meta'],{maxBuffer:64*1024*1024}));
assert.ok(ext.ok && ext.standouts.length && ext.animals.length && ext.weapons.unique.length);
const full=loadOverlayPinsCatalog(ext);
const pins=full.map(p=>({
  id:p.id,c:p.c,ic:icons(p.c),gameHash:p.gh||'',name:p.name||p.id,
  wx:p.wx,wy:p.wy,wz:p.wz??12,gpsZ:p.gpsZ??20
}));
assert.equal(new Set(pins.map(p=>p.id)).size,pins.length);
assert.ok(pins.every(p=>atlas.icons[p.ic] && [p.wx,p.wy,p.wz,p.gpsZ].every(Number.isFinite)));
const notes=new Map();
const add=(id,s)=>{if(id&&typeof s==='string'&&s.trim())notes.set(id,s.replace(/\s+/g,' ').trim().slice(0,1200));};
for(const p of require('../vendor/gta6-weapons-data/extra_pois.json'))add(p.id,p.desc);
for(const w of require('../vendor/gta6-weapons-data/unique_weapons.json'))add(w.id,w.description);
for(const bucket of Object.values(require('../vendor/save-garage/ui/map/places.json').pts))
  for(const [i,id] of (bucket.id||[]).entries())add(id,bucket.h?.[i]);
for(const group of Object.values(ext.collectionDetails))for(const item of [...Object.values(group.items||{}),...Object.values(group.places||{})])
  for(const [id] of item.pins||[])add(id,item.howToGet||item.description||item.desc||item.hint);
const aliases={};
for(const car of ext.standouts){
  for(const key of car.aliases||[])aliases[key]=car.id;
  for(const id of car.locations||[])add(id,car.details?.howToGet||car.details?.description);
}
const info=[];
for(const p of pins){
  const group=p.c==='unique-weapons'?'weapons':p.c==='flamingos'?'flamingos':null;
  const item=group&&ext.collectionDetails[group]?.items?.[p.gameHash];
  const hint=item?.hint;
  const sameSite=item?.pins?.some(([id,x,y])=>id===p.id||Math.hypot(x-p.wx,y-p.wy)<3);
  if(sameSite&&Array.isArray(hint)&&hint[0]&&hint[1])info.push([p.id,hint[1],hint[0]]);
  else if(notes.has(p.id))info.push([p.id,notes.get(p.id)]);
  else if(item?.near&&sameSite)info.push([p.id,'Nearby: '+item.near]);
}
console.log(info.length,'descriptions',Object.keys(aliases).length,'vehicle aliases');
const actions=loadLiveActionPins();
const live=actions.filter(p=>p.wzVerified&&p.model);
const rules=actions.map(p=>[p.id,p.subcat,p.wx,p.wy,p.wz??0,+!!p.wzVerified,p.model||0,+!!p.requiresSiteId].join(' '));
const oracle=require('../server/live_action_matcher').createLiveActionMatcher();
const examples=[];
const guard=require('../server/location_calibration').calibration(path.join(build,'empty-fixture.json'),actions);
const stashModels=new Set(),verified=[];
for(const [id,row] of Object.entries(require('../server/world_placements.json'))){
  for(const [x,y,z,h,name] of [row.slice(3,8),...row.slice(8)]){
    if(row[0]==='hidden-packages'&&/^prop_am_com_drugs_[a-z]+_bagged_/.test(name))stashModels.add(parseInt(h.slice(-8),16));
    verified.push([id,h,x,y,z].join(' '));
  }
}
verified.push('yellow-loot-box-859 dd67b85d5b973470 -1255.487427 14.226587 2.301996');
const guarded=[];
for(const p of actions.filter(p=>p.subcat==='hidden-packages'&&!p.model&&!p.wzVerified)){
  const input={action:'object_already_looted',x:p.wx,y:p.wy,z:0};
  const strict=guard.blocksScan(p,input);
  const models=[...stashModels].filter(model=>!guard.blocksScan(p,{...input,action:'object_looted',model}));
  guarded.push([p.id,+strict,...models].join(' '));
}
for(const p of actions){
  const input={action:'category_counter',subcats:[p.subcat],radius:16,x:p.wx,y:p.wy};
  const hit=oracle.matchLiveActionPickup(input);
  examples.push([p.subcat,p.wx,p.wy,0,0,'category_counter',hit?.id||'-'].join(' '));
  for(const action of ['object_already_looted','object_looted','saved_container']){
    const sample={...input,action,x:p.wx+0.6,y:p.wy+0.2,z:p.wz??0,model:p.model||0,fromSaveParser:true};
    const result=oracle.matchLiveActionPickup(sample);
    examples.push([p.subcat,sample.x,sample.y,sample.z,sample.model,action,
      result&&!guard.blocksScan(result,sample)?result.id:'-'].join(' '));
  }
}
write(build+'/action-tests.txt',examples.join('\n'));
const objects=live.flatMap(p=>[p,...p.secondary||[]].map(q=>[p.id,q.model,q.wx,q.wy,q.wz].join(' ')));
const catalog=JSON.stringify({pins,version:3,info,aliases,objects,rules,verified,guarded,stashModels:[...stashModels]});
write(path.join(out,'pins.json'),catalog);
const snapshot=JSON.parse(fs.readFileSync(path.join(out,'pins.json'),'utf8'));
assert.deepEqual(snapshot.pins.map(p=>[p.id,p.c,p.gameHash,p.wx,p.wy,p.wz,p.gpsZ]),
  full.map(p=>[p.id,p.c,p.gh||'',p.wx||0,p.wy||0,(p.wz??12)||0,(p.gpsZ??20)||0]));
assert.ok(catalog.length<16*1024*1024);
for(const f of ['overlay-atlas.json','overlay-atlas.png'])copy('dashboard/'+f,'dashboard/'+f);
const rt='runtime/scripthook-vi/runner/runner/';
for(const f of ['xinput1_4.dll','shvi/ScriptHookVI.dll','shvi/shvi_crash.exe'])copy(rt+f,'plugin/'+f);
copy('runtime/scripthook-vi/mods-folder/extras/native_table_full.json','plugin/shvi/natives/1794606036.json');
for(const f of ['pickup_natives.ini','pickup_natives.json'])copy('plugin/cpp/'+f,'plugin/shvi/plugins/'+f);
copy('plugin/build/auto_tracker.asi','plugin/shvi/plugins/auto_tracker.asi');
for(const f of ['overlay.off','input.off','minimal_hooks.on','crash_report.off','map_pick.on'])
  write(path.join(out,'plugin/shvi',f),'# LootGoblin compatibility flag (safe to delete)\n');
for(const f of ['save-garage/LICENSE','save-garage/NOTICE','scripthook-vi/LICENSE'])
  copy('vendor/'+f,'licenses/'+f);
copy('lite/README.md','README.md');
copy('lite/README.en.md','README.en.md');
copy('lite/Install.cmd','Install.cmd');
const setup=fs.readFileSync('lite/Setup.ps1','utf8');
const files=[...setup.split('$expected=@(')[1].split(')')[0].matchAll(/'([^']+)'/g)].map(m=>m[1]);
assert.equal(new Set(files).size,12);
const checks=files.map(name=>{
  const hash=require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(out,'plugin',name))).digest('hex');
  return "    '"+name+"'='"+hash+"'";
});
write(path.join(out,'Setup.ps1'),setup.replace('# BUILD_HASHES',checks.join('\n')));

let src=fs.readFileSync('launcher/native_overlay.h','utf8').replace(/\r\n/g,'\n');
function replace(a,b){
  assert.equal(src.split(a).length,2,'Unexpected Full renderer revision at '+a);
  src=src.replace(a,()=>b);
}
function range(a,b,replacement){
  const i=src.indexOf(a),j=src.indexOf(b,i+1);
  assert.ok(i>=0&&j>i,a);
  replace(src.slice(i,j),replacement);
}
replace('unsigned short httpPort, ','');
replace('        port_ = httpPort;\n','');
replace('        if (!port_) return false;','        if (!ReadLite(rootDir_+L"lite.profile") || !Bind(8766)) return false;');
replace('        sseThread_ = std::thread([this]() { SseLoop(); });','        StartReceiver();');
replace('        FetchPinsAsync();','');
range('        {\n            std::lock_guard<std::mutex> slk(sseMu_);','        if (mapThread_.joinable()', '        StopWatch();\n        if (receiver.joinable()) receiver.join();\n');
range('        for (int i = 0; i < 60 && activeWorkers_', '        if (toastHwnd_', '        if(sock!=INVALID_SOCKET) closesocket(sock);\n');
replace('    unsigned short port_ = 0;','');
range('    std::atomic<int> activeWorkers_', '    std::mutex mu_;','    std::atomic<DWORD> mapThreadId_{0};\n    std::thread mapThread_;\n');
replace('#include <winhttp.h>','');
range('    void TriggerDrawerAction(', '    static Gdiplus::GraphicsPath* CreateRoundRectPath', '#include "core.inl"\n#include "features.inl"\n#include "panel.inl"\n#include "tests.inl"\n');
range('    void PostHttpJsonAsync(', '    // -----------------------------------------------------------------------\n    // 3D-Synced', '');
replace('#include "overlay_transport.inl"','');
range('                    const std::string lbl = JsonEscape(WideToUtf8(hovered->pin->nameW));','                prevKeyMenu = kMenu;',[
'                    const auto& p=*hovered->pin;',
'                    Gps(p.wx,p.wy,p.gpsZ,p.nameW);',
'                }',
'                if (((kMark && !prevKeyMark) || padToggleFound) && hovered && hovered->pin)',
'                    SetFound(hovered->pin->id,!hovered->pin->found);',
'                if ((kLess && !prevKeyLess) || (kMore && !prevKeyMore)) TriggerDrawerAction(kLess?22:23);',
''].join('\n'));
replace('kBaseDrawerWinW = 296.0f','kBaseDrawerWinW = 392.0f');
replace('kBasePanelW = 264.0f','kBasePanelW = 360.0f');
replace('        const float s = lootgoblin_map::clamp_val(static_cast<float>(dpi ? dpi : 96u) / 96.0f, 1.0f, 1.85f);\n\n        OverlayState st;',[
'        RECT bounds{}; GetClientRect(gameHwnd,&bounds);',
'        const float available=bounds.bottom>0 ? (bounds.bottom-52.f)/kBaseDrawerWinH : 1.f;',
'        const float s=(std::min)((std::max)(.5f,available),float(dpi?dpi:96)/96.f);',
'        OverlayState st;'].join('\n'));
range('        struct DrawerCtx {','            drawerButtons_ = std::move(newBtns);',[
'        struct Args { NativeOverlayHost* host; float scale; bool open; int focus; std::vector<ButtonRect>* buttons; };',
'        Args ctx{this,s,openCopy,focusCopy,&newBtns};',
'        DrawPerPixelWindow(drawerHwnd_,drawOriginX,drawOriginY,winW,winH,&ctx,',
'            [](Gdiplus::Graphics& g,int,int,const void* ptr){',
'                auto& a=*static_cast<const Args*>(ptr);',
'                a.host->PaintLite(g,a.scale,a.open,a.focus,*a.buttons);',
'            });',
'        {',
'            std::lock_guard<std::mutex> lk(mu_);',''].join('\n'));
replace('            case WM_LBUTTONDOWN: {','            case WM_MOUSEWHEEL: TriggerDrawerAction(GET_WHEEL_DELTA_WPARAM(wParam)>0?33:34); return 0;\n            case WM_LBUTTONDOWN: {');
replace('ApplyDrawerClickThrough(openCopy);','ApplyDrawerClickThrough(true);');
replace('LoadLibraryW(L"xinput1_4.dll")','LoadLibraryExW(L"xinput1_4.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32)');
replace('LoadLibraryW(L"xinput9_1_0.dll")','LoadLibraryExW(L"xinput9_1_0.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32)');
replace('        if (gdipStarted_) {','        sheet.reset();\n        if (gdipStarted_) {');
replace('state_.shmConnected ? state_.shmMapActive : state_.gameMapOpen','state_.shmConnected && state_.shmMapActive');
replace('const bool mapShouldShow = gameInForeground && rawSnap.mapMgrOpen;',[
'const auto stamp=std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();',
'            const bool fresh=shmTsUs && (shmTsUs+500000ULL>=uint64_t(stamp));',
'            const bool mapShouldShow = gameInForeground && rawSnap.mapMgrOpen && fresh;'].join('\n'));
replace('hp->catW + L"  •  "','Label(hp->cat,ru) + L"  •  "');
// An active interior camera still provides the standard world projection.
replace('if (snap.inInterior || snap.openingAnim) {','if (!CanRenderMap(snap)) {');
// Do not let DefWindowProc change the game's cursor when the drawer receives mouse input.
replace('wcD.hCursor = LoadCursorW(nullptr, IDC_ARROW);','wcD.hCursor = nullptr;');
replace('            case WM_MOUSEWHEEL:',[
'            case WM_SETCURSOR: return TRUE;',
'            case WM_MOUSEMOVE: MovePointer(hwnd, lParam); return 0;',
'            case WM_MOUSELEAVE: ClearPointer(); Wake(); return 0;',
'            case WM_MOUSEWHEEL:'].join('\n'));
replace('                ShowWindow(drawerHwnd_, SW_HIDE);',[
'                ClearPointer();',
'                if(GetCapture()==drawerHwnd_)ReleaseCapture();',
'                ApplyDrawerClickThrough(false);',
'                ShowWindow(drawerHwnd_, SW_HIDE);'].join('\n'));
replace('                a.host->PaintLite(g,a.scale,a.open,a.focus,*a.buttons);',
'                a.host->PaintLite(g,a.scale,a.open,a.focus,*a.buttons);\n                a.host->PaintPointer(g);');
replace('                ApplyDrawerClickThrough(isOpen);','                if(pointerOpen_!=isOpen){ClearPointer();pointerOpen_=isOpen;}');
replace('            ApplyDrawerClickThrough(nowOpen);','            ClearPointer();pointerOpen_=nowOpen;');
replace('            showDrawer = state_.isNativeMode && (!state_.autoOnGameMap || mapShowing || state_.forceShow);',
'            showDrawer = state_.isNativeMode && mapShowing;');
replace('            const bool mapShouldShow = gameInForeground && rawSnap.mapMgrOpen && fresh;',
'            const bool mapShouldShow = gameInForeground && rawSnap.mapMgrOpen && fresh;\n            if(!mapShouldShow && !rawSnap.mapMgrOpen){\n                std::lock_guard<std::mutex> lock(mu_);\n                if(drawerOpen_){drawerOpen_=false;gamepadFocusIdx_=-1;}\n            }');
write(build+'/native_lite.h',src);
console.log(pins.length,'pins,',objects.length,'verified object positions');
