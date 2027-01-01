'use strict';

(function () {
  const icons = ['◆','★','⚑','✈','⚓','☠','◎','⚡','♥','♣','✦'];
  const labels = {
    library:['My presets','Мои пресеты','I miei filtri'],
    create:['Save current filters','Сохранить фильтры','Salva filtri attuali'],
    edit:['Edit preset','Изменить пресет','Modifica filtro'],
    name:['Preset name','Название пресета','Nome del filtro'],
    icon:['Icon','Значок','Icona'],
    favorite:['Favorite','Избранное','Preferito'],
    replace:['Replace filters with current selection','Заменить фильтры текущим выбором','Sostituisci con la selezione attuale'],
    categories:['Categories','Категорий','Categorie'],
    hidden:['Hide found','Скрывать найденное','Nascondi trovati'],
    show:['Show found','Показывать найденное','Mostra trovati'],
    help:['Drag to reorder. Star a preset to pin it to the sidebar.','Перетаскивайте для сортировки. Звезда закрепляет пресет в боковой панели.','Trascina per riordinare. Usa la stella per fissare un filtro.'],
    empty:['Select categories, then press + to save them here.','Выберите категории и нажмите «+», чтобы сохранить их здесь.','Scegli le categorie e premi + per salvarle qui.'],
    remove:['Delete','Удалить','Elimina'],
    close:['Close','Закрыть','Chiudi'],
    save:['Save','Сохранить','Salva'],
    cancel:['Cancel','Отмена','Annulla'],
    up:['Move up','Выше','Sposta su'],
    down:['Move down','Ниже','Sposta giù'],
    import:['Import JSON','Импорт JSON','Importa JSON'],
    export:['Export JSON','Экспорт JSON','Esporta JSON'],
    invalid:['Check the file, names and categories. Names must be unique. Limit 64 presets.','Проверьте файл, названия и категории. Названия должны быть уникальными. Максимум 64 пресета.','Controlla file, nomi e categorie. I nomi devono essere univoci. Massimo 64 filtri.'],
    storage:['Could not save presets','Не удалось сохранить пресеты','Salvataggio non riuscito'],
    sync:['Native preset sync failed','Не удалось передать пресеты в Native','Sincronizzazione Native non riuscita'],
    more:['More filters','Другие фильтры','Altri filtri'],
    cars:['Standouts','Уникальный транспорт','Veicoli speciali'],
    loot:['Loot & valuables','Лут и ценности','Bottino e valori'],
    unique:['Unique weapons','Уникальное оружие','Armi uniche'],
    secrets:['Secrets & Easter eggs','Секреты и пасхалки','Segreti ed Easter egg'],
    hunt:['Hunting & fishing','Охота и рыбалка','Caccia e pesca']
  };
  const t = key => {
    const i = ({ru:1,it:2})[window.LootI18n?.getLang()] || 0;
    return i || !window.LootI18n ? labels[key][i] : window.LootI18n.ui(labels[key][0]);
  };
  const byId = id => document.getElementById(id);
  const title = (el,key) => {
    el.title=t(key);
    el.setAttribute('aria-label',el.title);
  };
  const caption = row => row.icon+' '+row.name;
  const summary = row => t('categories')+': '+row.subcats.length+' · '+t(row.hideFound?'hidden':'show');

  function mount(api) {
    const dialog=byId('preset-dialog'), select=byId('saved-filters');
    const form=byId('preset-editor'), library=byId('preset-library');
    const name=byId('preset-name'), icon=byId('preset-icon'), star=byId('preset-star');
    const replace=byId('preset-replace').querySelector('input'), error=byId('preset-error');
    let rows=[], active='', editing=-1, key='', dragged=-1, queue=Promise.resolve();
    const defaults = () => ({
      cars:[...api.available()].filter(k=>k.startsWith('standout:')),
      unique:['unique-weapons'],
      loot:['scoops','yellow-loot-boxes','hidden-packages','treasures','safes','kenton'],
      secrets:['easter-eggs','vice-city-portals','curiosities'],
      hunt:['hunting','fishing']
    });
    function validate(list, importing=false) {
      if (!Array.isArray(list) || list.length>64) throw Error();
      const names=new Set();
      return list.map(row=>{
        if (!row || typeof row.name!=='string' || !row.name.trim() || row.name.length>40 ||
            /[\x00-\x1f]/.test(row.name) || names.has(row.name.trim().toLowerCase()) ||
            !icons.includes(row.icon) || typeof row.favorite!=='boolean' || typeof row.hideFound!=='boolean' ||
            !Array.isArray(row.subcats) || row.subcats.length>512 ||
            row.subcats.some(k=>typeof k!=='string' || !k || k.length>160 || (importing && !api.available().has(k)))) throw Error();
        names.add(row.name.trim().toLowerCase());
        return {name:row.name.trim(),icon:row.icon,favorite:row.favorite,hideFound:row.hideFound,
          subcats:[...new Set(row.subcats)]};
      });
    }
    let revision = 0;
    function publish() {
      if (!api.desktop || !key) return;
      const profile=api.profile(), current=++revision;
      const isCurrent=()=>current===revision && profile===api.profile();
      queue=queue.then(async()=>{
        if (!isCurrent()) return;
        const filterLibrary=rows.map(row=>({name:row.name,hideFound:row.hideFound,
          activeCategories:api.expand(row.subcats.filter(k=>api.available().has(k)))}));
        const body=JSON.stringify({profile,filterLibrary});
        // Only a full library replacement is safe to retry. Never repeat a preset step.
        for (let attempt=0; attempt<2 && isCurrent(); attempt++) {
          let response;
          try {
            response=await fetch('/api/overlay/config',{method:'POST',headers:{'Content-Type':'application/json'},body});
          } catch (err) {
            if (attempt) throw err;
          }
          if (response?.ok) return;
          if (attempt || (response && response.status<500)) throw Error();
          await new Promise(resolve=>setTimeout(resolve,300));
        }
      }).catch(()=>{if(isCurrent()) api.notify(t('sync'));});
    }
    function selection() {
      if (!active) {
        if(select.value.startsWith('quick:')) {
          const keys=defaults()[select.value.slice(6)].filter(k=>api.available().has(k));
          const current=api.snapshot().subcats;
          if(keys.length!==current.length || keys.some(k=>!current.includes(k))) select.value='';
        }
        return '';
      }
      const row=rows.find(r=>r.name===active), snap=api.snapshot();
      const keys=row?.subcats.filter(k=>api.available().has(k));
      if (!row || row.hideFound!==snap.hideFound || keys.length!==snap.subcats.length ||
          !keys.every(k=>snap.subcats.includes(k))) clear();
      return active;
    }
    function clear() {
      active='';
      render();
    }
    function commit(list, selected=active) {
      let checked;
      try { checked=validate(list); } catch {error.textContent=t('invalid');return false;}
      try { localStorage.setItem(key,JSON.stringify(checked)); } catch {error.textContent=t('storage');return false;}
      rows=checked;
      active=selected;
      error.textContent='';
      render();
      publish();
      return true;
    }
    function apply(row) {
      active=row.name;
      api.apply(row);
      render();
      dialog.close();
    }
    function button(text,label,action) {
      const el=document.createElement('button');
      el.type='button';
      el.className='preset-btn';
      el.textContent=text;
      if (label) title(el,label);
      el.onclick=action;
      return el;
    }
    function move(i,j) {
      if(i<0 || j<0 || i>=rows.length || j>=rows.length || i===j) return;
      const next=rows.slice();
      next.splice(j,0,next.splice(i,1)[0]);
      commit(next);
    }
    function render() {
      title(select,'library');
      title(byId('save-preset'),'create');
      title(byId('manage-presets'),'library');
      title(byId('preset-close'),'close');
      select.replaceChildren(new Option(t('library'),''));
      const favorites=byId('favorite-filters'), list=byId('preset-list');
      favorites.replaceChildren();
      list.replaceChildren();
      rows.forEach((row,i)=>{
        const option=new Option(caption(row),'user:'+i);
        option.selected=active===row.name;
        select.add(option);
        if (row.favorite) {
          const pin=button(caption(row),null,()=>apply(row));
          pin.title=caption(row);
          pin.classList.toggle('active',active===row.name);
          favorites.append(pin);
        }
        const line=document.createElement('div');
        line.className='preset-row';
        line.draggable=true;
        line.ondragstart=e=>{dragged=i;e.dataTransfer.setData('text/plain',row.name);};
        line.ondragend=()=>{dragged=-1;};
        line.ondragover=e=>{if(dragged>=0)e.preventDefault();};
        line.ondrop=e=>{e.preventDefault();move(dragged,i);dragged=-1;};
        const use=button(caption(row),null,()=>apply(row));
        use.title=row.name+' · '+summary(row);
        use.classList.toggle('active',active===row.name);
        const info=document.createElement('small');
        info.textContent=summary(row);
        use.append(info);
        const up=button('↑','up',()=>move(i,i-1)), down=button('↓','down',()=>move(i,i+1));
        up.disabled=i===0;
        down.disabled=i===rows.length-1;
        line.append(use,button(row.favorite?'★':'☆','favorite',()=>commit(rows.map((r,j)=>i===j?{...r,favorite:!r.favorite}:r))),
          up,down,button('✎','edit',()=>editor(i)),button('×','remove',()=>{
            if (!confirm(t('remove')+' «'+row.name+'»?')) return;
            if (commit(rows.filter((_,j)=>i!==j),active===row.name?'':active)) api.save();
          }));
        list.append(line);
      });
      const group=document.createElement('optgroup');
      group.label=t('more');
      for(const [id,keys] of Object.entries(defaults())) {
        if(keys.some(k=>api.available().has(k))) group.append(new Option(t(id),'quick:'+id));
      }
      select.append(group);
      byId('preset-help').textContent=t(rows.length?'help':'empty');
      byId('preset-export').disabled=!rows.length;
      for(const action of ['import','export','cancel']) byId('preset-'+action).textContent=t(action);
    }
    function show(editorMode) {
      error.textContent='';
      form.hidden=!editorMode;
      library.hidden=editorMode;
      byId('preset-title').textContent=t(editorMode?(editing<0?'create':'edit'):'library');
      if(!dialog.open) dialog.showModal();
    }
    function editor(i) {
      editing=i;
      const row=rows[i];
      title(name,'name');title(icon,'icon');title(star,'favorite');
      name.placeholder=t('name');
      name.value=row?.name || '';
      icon.value=row?.icon || icons[0];
      star.setAttribute('aria-pressed',String(Boolean(row?.favorite)));
      star.textContent=row?.favorite?'★':'☆';
      replace.checked=false;
      byId('preset-replace').hidden=!row;
      byId('preset-replace').querySelector('span').textContent=t('replace');
      byId('preset-submit').textContent=t('save');
      replace.onchange=()=>{byId('preset-summary').textContent=summary(row && !replace.checked?row:api.snapshot());};
      replace.onchange();
      show(true);
      name.focus();
    }
    for(const symbol of icons) icon.add(new Option(symbol,symbol));
    star.onclick=()=>{
      const pressed=star.getAttribute('aria-pressed')!=='true';
      star.setAttribute('aria-pressed',String(pressed));
      star.textContent=pressed?'★':'☆';
    };
    form.onsubmit=e=>{
      e.preventDefault();
      const prior=rows[editing];
      const row={...(prior && !replace.checked?prior:api.snapshot()),name:name.value.trim(),
        icon:icon.value,favorite:star.getAttribute('aria-pressed')==='true'};
      const next=rows.slice();
      next[prior?editing:next.length]=row;
      if(!commit(next,!prior || replace.checked || active===prior.name?row.name:active)) return;
      api.save();
      dialog.close();
    };
    byId('preset-close').onclick=byId('preset-cancel').onclick=()=>dialog.close();
    byId('save-preset').onclick=()=>editor(-1);
    byId('manage-presets').onclick=()=>show(false);
    select.onchange=()=>{
      if(select.value.startsWith('user:')) apply(rows[Number(select.value.slice(5))]);
      else if(select.value.startsWith('quick:')) {
        const subcats=defaults()[select.value.slice(6)];
        active='';
        const option=select.value;
        render();
        select.value=option;
        api.apply({subcats,hideFound:api.snapshot().hideFound});
      } else show(false);
    };
    byId('preset-export').onclick=()=>{
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,presets:rows},null,2)],{type:'application/json'}));
      link.download='LootGoblin-presets.json';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    };
    const file=byId('preset-file');
    byId('preset-import').onclick=()=>file.click();
    file.onchange=async()=>{
      const input=file.files[0], startKey=key;
      file.value='';
      if(!input) return;
      try {
        if(input.size>1024*1024) throw Error();
        const data=JSON.parse(await input.text());
        if(startKey!==key) return;
        if(data.version!==1) throw Error();
        const incoming=validate(data.presets,true);
        commit([...rows,...incoming]);
      } catch {error.textContent=t('invalid');}
    };
    window.addEventListener('lootgoblin:lang-changed',render);
    return {selection,clear,publish,restore(value){
      dialog.close();
      revision++;
      key='lootgoblin_filter_library_v1:'+api.profile();
      try {rows=validate(JSON.parse(localStorage.getItem(key)||'[]'));}
      catch {rows=[];api.notify(t('invalid'));}
      active=value || '';
      select.value='';
      selection();
      render();
    }};
  }
  window.FilterPresets={mount};
})();
