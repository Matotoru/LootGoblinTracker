(() => {
  'use strict';

  // Source: PowerPyx, Leonida Man / Street Racer / Weapon Variants guides.
  // A quest hint is never evidence of ownership.
  const photoShoot = ['Награда за «Photo/Shoot» в главе 4.', 'Reward for “Photo/Shoot” in Chapter 4.', 'Ricompensa per “Photo/Shoot” nel capitolo 4.'];
  const unlocks = {
    vehicles: {
      '002eb6cd':['Глава 3, за Люсию: задание Энди «Peach!» в Белвилле. После посвящения Cellerica поездка с Энди на гольфкаре добавляет этот вариант в коллекцию.', 'Chapter 3, Lucia: Andy’s “Peach!” in Belville. After the Cellerica initiation, driving the cart with Andy adds this variant to the collection.', 'Capitolo 3, con Lucia: missione “Peach!” di Andy a Belville. Dopo l’iniziazione Cellerica, guida il golf cart con Andy per aggiungere questa variante alla collezione.'],
      '0f7cea84':['Глава 3, за Джейсона: финал цепочки Яго «Brother to Brother». Заберите Elegy после задания, если хотите сохранить машину. Предшествующая гонка «Race Against Yago» ограничена по времени; пройдите её сразу, как появится.', 'Chapter 3, Jason: finish Yago’s “Brother to Brother”. Take the Elegy afterwards if you want to keep it. The earlier “Race Against Yago” is time-limited, so play it as soon as it appears.', 'Capitolo 3, con Jason: concludi “Brother to Brother” di Yago. Ritira l’Elegy alla fine se vuoi conservarla. La precedente “Race Against Yago” ha un limite di tempo: affrontala appena compare.'],
      '99a7c190':['Глава 3: четвёртое задание Папы Аудасити «AudaCity Stunts». Используйте предоставленный для трюков мотоцикл Sanchez.', 'Chapter 3: Papa Audacity’s fourth quest, “AudaCity Stunts”. Ride the Sanchez that is provided for the stunts.', 'Capitolo 3: quarta missione di Papa Audacity, “AudaCity Stunts”. Usa la Sanchez fornita per le acrobazie.'],
      'e4071965':['Глава 3: третье задание Папы Аудасити «Quit Your Job, Sell Your House». В конце задания грузовик можно оставить себе.', 'Chapter 3: Papa Audacity’s third quest, “Quit Your Job, Sell Your House”. You can keep the truck after the mission.', 'Capitolo 3: terza missione di Papa Audacity, “Quit Your Job, Sell Your House”. Al termine puoi tenere il pick-up.']
    },
    weapons: {
      '65761b58':['Награда за «Cooties» в главе 3.', 'Reward for “Cooties” in Chapter 3.', 'Ricompensa per “Cooties” nel capitolo 3.'],
      '599a84fe':['Бонус Ultimate Edition для Джейсона с начала игры.', 'Ultimate Edition bonus for Jason from the start of the game.', 'Bonus Ultimate Edition per Jason disponibile da inizio gioco.'],
      '818f19bc':['Бонус Ultimate Edition для Люсии с главы 2.', 'Ultimate Edition bonus for Lucia from Chapter 2.', 'Bonus Ultimate Edition per Lucia dal capitolo 2.'],
      '71500633':photoShoot, '9b775a81':photoShoot
    }
  };
  function unlockHint(group, hash, language) {
    const hint = unlocks[group]?.[hash];
    const text = hint?.[language === 'ru' ? 0 : language === 'it' ? 2 : 1] || '';
    return language === 'pt' ? window.LootI18n.ui(text) : text;
  }

  // The card checklist counts variants, including those with alternate sites.
  const cardSites = new Map([
    ['1vqccfl', ["cardset:America's Next Top Hooker", 'Chastity - Standard', 'e1e95d20']],
    ['18k5xkq', ["cardset:Right Wing: America's Hero", 'Right Wing - Red', '9da2089c']],
    ['collectible-card-023', ['cardset:Delights', 'Delights: Jason (Standard)', '1ef84be7']]
  ]);
  function alternateCard(id, category, name) {
    const site = cardSites.get(id);
    return site && category === site[0] && name === site[1] ? site[2] : '';
  }

  // Only link named species. A deck or a hunting area is not an animal.
  function animalIndex(animals) {
    const ids = new Map();
    for (const animal of Array.isArray(animals) ? animals : []) {
      const key = String(animal.label || '').trim().toLowerCase();
      const id = String(animal.id || '').toLowerCase().replace(/^0x/,'');
      if (key && /^[a-f0-9]{8}$/.test(id)) ids.set(key, ids.has(key) ? '' : id);
    }
    return name => ids.get(String(name || '').trim().toLowerCase().replace(/ \(bret's request\)$/, '')) || '';
  }

  function standoutRows(presets, markers) {
    const pins = new Map(markers.filter(m => m.catId === 'standouts').map(m => [m.id, m]));
    const rows = new Map();
    const assigned = new Set();
    for (const preset of presets) {
      if (!preset.id) continue;
      if (!rows.has(preset.id)) {
        rows.set(preset.id, {
          category:'vehicles', hash:preset.id, name:preset.details?.name || preset.label, rawName:preset.label, details:preset.details,
          aliases:preset.aliases || [], image:preset.image, sub:'Standout • ' + (preset.vehicleClass || 'No confirmed location'), locations:[],
          isStandoutVehicle:true, countsFor100:false
        });
      }
      const row = rows.get(preset.id);
      for (const id of preset.locations) {
        const pin = pins.get(id);
        if (!pin || assigned.has(id)) continue;
        assigned.add(id);
        if (!row.locations.length) Object.assign(row, {
          markerRef:pin, markerSubcat:pin.subcatKey, wx:pin.wx, wy:pin.wy,
          sub:'Standout • ' + (pin.vehicleClass || 'Other Standouts')
        });
        row.locations.push(pin);
      }
    }
    return [...rows.values()].sort((a,b)=>Number(!a.locations.length)-Number(!b.locations.length));
  }

  const definitions = [
    ['vehicles','Машины','Vehicles','standout_car'],
    ['weapons','Оружие','Weapons','unique_weapon'],
    ['cards','Карточки','Cards','card',/^card:/i],
    ['flamingos','Фламинго','Flamingos','flamingo',/flamingo/i],
    ['animals','Животные','Animals','hunting'],
    ['watches','Часы','Watches','watch',/watches/i],
    ['street','Уличное искусство','Street art','street_art',/street art/i],
    ['coins','Дублоны','Doubloons','loot_box',/doubloon/i],
    ['rocks','Метеориты','Meteorites','meteorite',/meteorite/i],
    ['kenton','Сокровища Кентона','Kenton’s treasures','kenton',/kenton/i],
    ['wyman','Машины Уаймана','Wyman’s cars','randy_car',/wyman/i],
    ['style','Стиль','Style','style_mag',/style/i],
    ['books','Книгообмен','Book swaps','book_swap',/book swap/i],
    ['magazines','Журналы и книги','Magazines & books','magazine',/magazine|reading/i],
    ['scans','Объекты сканирования','Scan targets','underwater',/scan targets/i],
    ['playlists','Плакаты плейлистов','Playlist posters','playlist',/unique playlist|playlist poster/i],
    ['unknown','Без названия','Unidentified','waink_curiosity']
  ];

  function destinations(entry,row,group) {
    return entry.pins.map(([id,wx,wy,region])=>({
      id:'album-'+id, wx, wy, region, name:row.name, category:row.category,
      catId:group.icon, catName:group.en, albumPin:true, guideOnly:!!row.guideOnly,
      gameHash:row.guideOnly ? '' : row.hash
    }));
  }

  function collectibleGroup(row) {
    return row.cardSet ? 'cards' : definitions.find(d => d[4]?.test(row.sub))?.[0] || 'unknown';
  }

  // A pickup is a transition reported by the game. A snapshot or mere proximity
  // never authorizes matching a place to a progress ID.
  function validPoint(x,y) {
    return Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0) &&
      x >= -11344 && x <= 4072 && y >= -9680 && y <= 11216;
  }

  function pickupPoint(row,event) {
    if (event?.source !== 'collectible_pickup' || event.collected === false ||
        (event.category && event.category !== 'collectibles') ||
        (row.category && row.category !== 'collectibles')) return;
    const hash = event.item_hash || event.hash;
    if (hash && String(hash).toLowerCase().replace(/^0x0*(?=[0-9a-f]{8}$)/,'') !== row.hash) return;
    const {x,y} = event.pos || {};
    if (validPoint(x,y)) return [x,y];
  }

  function claimedPlace(group,id) {
    return Object.values(group.items || {}).some(entry=>entry.pins?.some(([pin])=>pin===id));
  }

  function verifiedEntry(group,hash,point) {
    const entry = group?.items?.[hash];
    if (!entry?.inferred || !Array.isArray(point) || !validPoint(...point)) return entry;
    const matches = Object.values(group.places || {}).map(place => ({
      title: place.title,
      distance: Math.min(...place.pins.map(([,x,y])=>Math.hypot(point[0]-x,point[1]-y)))
    })).sort((a,b)=>a.distance-b.distance);
    const [first, second] = matches;
    if (!first || first.title!==entry.title || first.distance>12) return entry;
    // In a cluster require a close pickup with a clear lead over the next site.
    if (second && second.distance<=12 &&
        (first.distance>2 || second.distance-first.distance<4)) return entry;
    return {...entry,inferred:false};
  }

  // A publication can appear at several sites. Ignore location suffixes,
  // but never merge two issues whose normalized titles collide.
  function readingIndex(group) {
    const key = name => String(name || '').toLowerCase().replace(/\s*\([^)]*\)$/, '')
      .replace(/ - issue \d+$/, '').replace(/[^a-z0-9ê]/g, '');
    const titles = new Map();
    for (const [hash, entry] of Object.entries(group?.items || {})) {
      const title = key(entry.title);
      if (title) titles.set(title, titles.has(title) ? null : hash);
    }
    const aliases = new Map([
      ['remotestrike','remotestrikeamodernmilitarymemoir'],
      ['helpmehelpyouhelpme','helpmehelpyouhelpmethepyramidofsuccess'],
      ['thecowboysprayeristodieyoung','cowboysprayer']
    ]);
    return name => {
      const title = key(name);
      return titles.get(aliases.get(title) || title);
    };
  }

  function pickupPlace(row, event, details) {
    if (!pickupPoint(row,event)) return;
    const key = collectibleGroup(row);
    const group = details?.[key];
    if (!group?.places || group.items?.[row.hash]) return;
    if (key==='wyman' || key==='scans' || key==='style') return;
    if (key==='coins' && !/ocio/i.test(row.sub)) return;
    const nearby = Object.entries(group.places).filter(([,place])=>place.pins.some(([,x,y])=>
      Math.hypot(event.pos.x-x,event.pos.y-y)<=12));
    if (nearby.length!==1) return;
    const [placeId,place] = nearby[0];
    if (claimedPlace(group,placeId)) return;
    if (key==='watches') {
      const brand = row.name.startsWith('Blanc') ? 'B&G' : row.name.split(' ')[0];
      if (!place.title.startsWith(brand)) return;
    }
    return placeId;
  }

  // Omit the key for the complete catalog. The deck only needs progress rows.
  function groupsFor(catalog, detailKey) {
    const groups = new Map(definitions.map(([key, ru, en, icon]) => [key, {key,ru,en,icon,items:[]}]));
    const seen = new Set();
    function add(key, item) {
      const id = key + ':' + item.hash;
      if (seen.has(id)) return;
      const group = groups.get(key);
      if (detailKey !== undefined && key !== detailKey) {
        group.items.push(item);
        seen.add(id);
        return;
      }
      const details = catalog.collectionDetails?.[key];
      const learned = ['style','scans','wyman'].includes(key) ? null : catalog.pickupPlaces?.[item.hash];
      const site = learned && details?.places?.[learned] && !claimedPlace(details,learned) && details.places[learned];
      const entry = verifiedEntry(details,item.hash,catalog.pickupPoints?.[item.hash]) || (site?.shared ? undefined : site);
      const row = {...item};
      if (['magazines','playlists','scans'].includes(key) && entry?.title) {
        const lang = typeof window !== 'undefined' ? window.LootI18n?.getLang?.() || 'en' : 'en';
        row.name = entry.titleI18n?.[lang==='ru' ? 0 : lang==='it' ? 2 : 1] || entry.title;
      }
      // These legacy pins were assigned by array order, not by item ID.
      if (['style','wyman','magazines'].includes(key)) row.locations = [];
      if (entry) {
        row.entry = entry;
        row.image = entry.image || row.image;
        if (entry.grade) row.sub = entry.grade === 'Rare animal' ? 'Rare Animals' : 'Unique Animals';
        const reviewedId = entry.reviewedMarkerId || (key==='playlists' && entry.markerId);
        const reviewedSite = reviewedId && !item.approximate && item.albumLocations?.find(pin=>pin.id===reviewedId);
        if (reviewedSite) row.locations = [reviewedSite];
        else if (!entry.worldGroup && !entry.markerId && item.albumLocations?.length &&
            !item.approximate && item.albumLocations.every(p=>p.gameHash===item.hash)) {
          row.locations = item.albumLocations;
        } else if (entry.worldGroup && (item.albumLocations || item.locations)?.length===entry.pins.length &&
            (item.albumLocations || item.locations).every((m,i)=>m.gameHash===item.hash && m.id===entry.pins[i][4])) {
          // Reviewed exact physical identities are kept in albumLocations so
          // their map-side manual state cannot become a logical acquisition.
          row.locations = item.albumLocations || item.locations;
        } else if (entry.markerId && item.markerRef?.id===entry.markerId && item.markerRef.gameHash===item.hash) {
          row.locations = [item.markerRef];
        } else if (entry.pins?.length && !(key==='weapons' && item.locations?.length)) row.locations = destinations(entry,row,group);
      }
      // A measured player position is evidence of a pickup, not an exact spawn.
      if (item.category === 'collectibles' && !row.locations?.length &&
          (!row.markerRef || row.approximate) && !row.isStandoutVehicle) {
        const point = catalog.pickupPoints?.[item.hash];
        if (Array.isArray(point) && validPoint(point[0],point[1])) {
          row.observed = true;
          row.locations = destinations({pins:[['pickup-'+item.hash,point[0],point[1],'']]},row,group);
        }
      }
      group.items.push(row);
      seen.add(id);
    }
    for (const row of catalog.vehicles) if (row.isStandoutVehicle) add('vehicles', row);
    for (const row of catalog.weapons) {
      if (!row.isStandardWeapon && !/^Standard\b/.test(row.sub)) {
        add('weapons', {...row, image:catalog.weaponImages?.[row.hash]});
      }
    }
    for (const row of catalog.animals || []) add('animals',row);
    for (const row of catalog.collectibles) {
      if (/basketball hoop/i.test(row.sub)) continue;
      const key = collectibleGroup(row);
      add(key,row);
    }
    for (const group of groups.values()) {
      if (detailKey !== undefined && group.key !== detailKey) continue;
      const places = catalog.collectionDetails?.[group.key]?.places || {};
      const linked = new Map();
      for (const item of group.items) {
        // Parts are individual places. Finding one does not complete the car.
        if (group.key==='wyman' && !/shell/i.test(item.name)) continue;
        for (const [id] of item.entry?.pins || []) linked.set(id,item);
      }
      group.places = Object.entries(places).map(([id,entry])=>{
        if (linked.has(id)) {
          const item = linked.get(id);
          if (item.entry.worldGroup && item.locations.length>1) {
            const index = item.entry.pins.findIndex(pin=>pin[0]===id);
            return {...item,locations:[item.locations[index]],entry,image:entry.image};
          }
          return item;
        }
        const row = {hash:'place-'+id, name:entry.title, entry, image:entry.image, guideOnly:true,
          sub:entry.kind, category:'collectibles'};
        row.locations = destinations(entry,row,group);
        return row;
      });
    }
    return [...groups.values()].filter(g => g.items.length);
  }

  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function button(cls, text, action) {
    const b = element('button', cls, text);
    b.type = 'button';
    b.onclick = action;
    return b;
  }

  function mount({catalog, done, local, navigate, resume, progress, standalone}) {
    const root = document.getElementById('gallery');
    const app = document.getElementById('app');
    const map = document.getElementById('screen-map');
    const gallery = document.getElementById('screen-gallery');
    const t = (ru,en,it) => window.LootI18n.getLang() === 'ru' ? ru : window.LootI18n.getLang() === 'it' && it ? it : window.LootI18n.ui(en);
    const typesRu = {
      Bicycle:'Велосипед', Chopper:'Чоппер', Coupe:'Купе', 'Dirt Bike':'Кроссовый мотоцикл',
      Helicopter:'Вертолёт', Jet:'Реактивный самолёт', Muscle:'Маслкар', 'Off-Road':'Вездеход',
      'Personal Watercraft':'Гидроцикл', Pickup:'Пикап', Plane:'Самолёт', Powerboat:'Катер',
      'Quad Bike':'Квадроцикл', Riverboat:'Речная лодка', SUV:'Внедорожник', Scooter:'Скутер',
      Sedan:'Седан', Sport:'Спорткар', 'Sports Bike':'Спортбайк', Super:'Суперкар',
      Superbike:'Супербайк', Truck:'Грузовик', Utility:'Спецтехника', Van:'Фургон', Yacht:'Яхта'
    };
    const label = group => t(group.ru,group.en,group.key==='playlists' ? 'Poster delle playlist' : undefined);
    const count = list => list.filter(done).length + ' / ' + list.length;
    let active = '', position = 0, filter = '', query = '', focusHash = '';
    let refreshContent, lastProgress, showPlaces = false;
    let returnView;
    function rememberView() {
      const grid=root.querySelector('.album-grid');
      if (!grid) return {left:root.querySelector('.album-deck')?.scrollLeft || 0};
      const bounds=grid.getBoundingClientRect();
      const visible=tile=>{
        const rect=tile.getBoundingClientRect();
        return rect.bottom>bounds.top && rect.top<bounds.bottom;
      };
      const selected=grid.querySelector('.selected');
      const anchor=selected && visible(selected) ? selected : Array.prototype.find.call(grid.children,visible);
      return {
        id:anchor?.dataset.id,
        offset:anchor ? anchor.getBoundingClientRect().top-bounds.top : 0,
        height:grid.clientHeight, top:grid.scrollTop, tabs:root.querySelector('.album-tabs').scrollLeft,
        info:root.querySelector('.album-info').scrollTop,
      };
    }
    function switchPage(open) {
      if (!open && !root.hidden) returnView=rememberView();
      app.classList.toggle('gallery-open',open);
      root.hidden = !open;
      gallery.setAttribute('aria-pressed',String(open));
      map.setAttribute('aria-pressed',String(!open));
      if (open) {
        render();
        returnView=undefined;
      }
      else {
        root.onwheel = null;
        refreshContent = lastProgress = null;
        root.replaceChildren();
        resume();
      }
    }
    map.onclick = () => switchPage(false);
    gallery.disabled = false;
    gallery.onclick = () => {
      if (root.hidden) switchPage(true);
      else home();
    };
    function home() {
      showPlaces = false;
      active = filter = query = focusHash = '';
      render();
    }

    const targets = row => row.locations || (row.markerRef && !row.approximate ? [row.markerRef] : []);
    function mapPreview(pin) {
      const canvas = element('canvas','album-preview');
      canvas.width = 400;
      canvas.height = 220;
      canvas.setAttribute('aria-label',t('Место на карте','Map preview'));
      window.LeonidaHDMap.drawPreview(canvas,pin.wx,pin.wy).catch(error=>{
        console.warn('Map preview unavailable',error);
        canvas.remove();
      });
      return canvas;
    }
    function art(group, row) {
      const frame = element('div','album-art art-' + group.key);
      const icon = () => { frame.innerHTML = window.GTA6Icons.getIconSvg(group.icon); };
      if (!row && group.key !== 'unknown' && !['vehicles','weapons','animals','playlists'].includes(group.key)) {
        frame.classList.add('item-cover');
        frame.style.backgroundImage = 'url(/covers/' + group.key + '.webp)';
        return frame;
      }
      if (row?.image === '757c3544.png') {
        frame.classList.add('studio');
        frame.style.backgroundImage = 'url(/api/gallery/757c3544.png)';
      } else if (row?.image) {
        const image = element('img', '');
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.onerror = icon;
        image.src = '/api/gallery/' + row.image;
        frame.classList.add(row.image.startsWith('standouts/') || row.image.startsWith('studio/') ? 'capture' : 'render');
        if (/^items\/(card|item|weapon-thumb)-/.test(row.image)) frame.classList.add('object-photo');
        frame.append(image);
      } else if (row && targets(row).length && window.LeonidaHDMap?.drawPreview) {
        frame.append(mapPreview(targets(row)[0]));
      } else if (!row && ['vehicles','weapons','animals'].includes(group.key)) {
        frame.classList.add('cover-photo');
      } else if (group.key === 'cards' || group.key === 'flamingos') {
        frame.classList.add('illustrated');
      } else icon();
      return frame;
    }

    function render() {
      root.onwheel = null;
      root.replaceChildren();
      lastProgress = progress();
      // Keep unresolved save keys available to the tracker, outside the album.
      const groups = groupsFor(catalog(), active).filter(g=>g.key!=='unknown');
      const group = groups.find(g=>g.key === active);
      if (group) details(group);
      else deck(groups);
    }

    function deck(groups) {
      const list = element('div','album-deck');
      const foot = element('div','album-footer');
      const page = element('span','album-page');
      const next = button('album-arrow','›',()=>select(position+1));
      const prev = button('album-arrow','‹',()=>select(position-1));
      next.ariaLabel = t('Дальше','Next');
      prev.ariaLabel = t('Назад','Previous');
      function select(i, smooth=true, scroll=true) {
        position = Math.max(0, Math.min(groups.length-1, i));
        [...list.children].forEach((el,j)=>el.classList.toggle('selected',j===position));
        if (scroll) list.children[position]?.scrollIntoView({block:'nearest',inline:'nearest',behavior:smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches?'smooth':'instant'});
        page.textContent = (position+1) + ' / ' + groups.length;
        prev.disabled = !position;
        next.disabled = position >= groups.length-1;
      }
      groups.forEach((g,i)=>{
        const card = button('album-cover','',()=>{position=i; active=g.key; showPlaces=null; render();});
        card.dataset.group = g.key;
        card.onfocus = ()=>select(i);
        card.onmouseenter = ()=>{if (performance.now() >= wheelUntil) select(i,false,false);};
        const title = element('span','album-caption',label(g));
        title.append(element('small','',count(g.items)));
        card.append(art(g), title);
        list.append(card);
      });
      let wheelUntil = 0;
      root.onwheel = e=>{
        if (e.ctrlKey || !e.deltaY || Math.abs(e.deltaX)>Math.abs(e.deltaY)) return;
        e.preventDefault();
        const now = performance.now();
        if (now < wheelUntil && Math.abs(e.deltaY)<40 && !e.deltaMode) return;
        wheelUntil = now+180;
        select(position + Math.sign(e.deltaY),false,false);
        const tile = list.children[position];
        if (!tile) return;
        const step = tile.offsetWidth + parseFloat(getComputedStyle(list).columnGap);
        list.scrollBy({left:Math.sign(e.deltaY)*step,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
      };
      foot.append(page, prev, next, button('album-back',t('Карта','Map')+'  ↩',map.onclick));
      root.append(list,foot);
      select(position,false);
      if (returnView?.left !== undefined) list.scrollLeft=returnView.left;
      refreshContent = () => groups.forEach((g,i)=>{
        list.children[i].querySelector('small').textContent = count(g.items);
      });
    }

    function details(group) {
      if (showPlaces === null) showPlaces = group.places.length > group.items.filter(r=>r.entry).length;
      const back = button('album-back', '‹  '+ t('Коллекция','Collection'), home);
      const header = element('div','album-title');
      header.append(back,element('span','',' /  '+label(group)));
      if (group.places.length) {
        for (const mode of [false,true]) {
          const placeLabel = group.key==='coins' ? t('Места Осио','Ocio locations') : t('Места','Locations');
          const tab = button('album-tab',mode ? placeLabel : t('Прогресс','Progress'),()=>{
            showPlaces = mode;
            filter = focusHash = query = '';
            render();
          });
          tab.dataset.mode = mode ? 'places' : 'progress';
          tab.setAttribute('aria-pressed',String(mode===showPlaces));
          header.append(tab);
        }
      }
      const records = showPlaces ? group.places : group.items.slice();
      if (!showPlaces && group.key!=='vehicles') {
        records.sort((a,b)=>Number(!!b.image)-Number(!!a.image));
      }
      const titleFor = row => {
        const name = row.entry?.titleI18n ? row.name : row.entry?.markerId || (showPlaces && row.entry?.title) ? row.entry.title : row.name;
        if (['zh','pt'].includes(window.LootI18n.getLang())) return window.LootI18n.pinLabel(name);
        if ((!showPlaces && !row.entry?.markerId) || window.LootI18n.getLang() !== 'ru') return name;
        if (row.entry?.titleRu) return row.entry.titleRu;
        return name.replace(/^Cocaine Flamingo:/,'Фламинго ·').replace(/^Meteorite:/,'Метеорит ·')
          .replace(/ part (\d+\/\d+)$/,' · деталь $1').replace(/^(.*) Project$/,'Проект $1');
      };
      const search = element('input','album-search');
      search.type = 'search';
      search.placeholder = t('Поиск по названию или ID','Search by name or ID');
      search.ariaLabel = search.placeholder;
      search.value = query;
      header.append(search);
      const tabs = element('div','album-tabs');
      const body = element('div','album-body');
      const grid = element('div','album-grid');
      grid.classList.toggle('album-cards',group.key==='cards');
      const info = element('section','album-info');
      info.dataset.category = group.key;
      const footer = element('div','album-footer');
      const page = element('span','album-page');
      const total = element('span','album-total');
      body.append(grid,info);
      footer.append(page,total,button('album-back',t('Назад','Back')+'  Esc',home));
      root.append(header,tabs,body,footer);

      const sub = row => {
        if (showPlaces || row.entry?.markerId || row.entry?.style || (group.key==='scans' && row.entry?.kind)) {
          if (group.key==='style') return row.entry?.style;
          if (group.key==='scans') return row.entry?.kind;
          return '';
        }
        if (group.key==='style') return /tattoo/.test(row.rawName) ? 'tattoo' : /hairstylemale/.test(row.rawName) ? 'Jason' : 'Lucia';
        return row.cardSet || (row.sub || '').replace(/^(Standout|Unique) • /,'');
      };
      const categories = {
        masks:t('Маски','Masks'),tattoo:t('Татуировки','Tattoos'),Jason:t('Джейсон','Jason'),Lucia:t('Люсия','Lucia'),
        'waink-curiosity':t('Диковинки','Curiosities'), 'waink-landmark':t('Достопримечательности','Landmarks'),
        'waink-sculpture':t('Скульптуры','Sculptures'), 'underwater-discovery':t('Под водой','Underwater'),
        'noflusher-tag':t('Теги NoFlusher','NoFlusher tags'), 'peewee-billboard':t('Щиты Peewee','Peewee billboards'),
        'Gold Doubloons':t('Дублоны','Gold doubloons'), 'Ocio doubloons':t('Дублоны Осио','Ocio doubloons'),
        'Unidentified reading material':t('Неизвестные издания','Unidentified publications'),
        Magazines:t('Журналы','Magazines'), 'Unique Variants':t('Уникальные варианты','Unique variants'),
        'Unique':t('Уникальное','Unique'), Standard:t('Обычное','Standard'),
        Pistols:t('Пистолеты','Pistols'), Shotguns:t('Дробовики','Shotguns'),
        'Rifles & Carbines':t('Винтовки и карабины','Rifles & Carbines'),
        'SMGs & PDWs':t('Пистолеты-пулемёты','SMGs & PDWs'), 'Sniper & Marksman':t('Снайперские','Sniper & Marksman'),
        Melee:t('Холодное','Melee'), 'Heavy & Launchers':t('Тяжёлое','Heavy & Launchers'),
        'Throwables & Special':t('Метательное и особое','Throwables & Special'),
        'Named Wildlife':t('Дикие животные','Named Wildlife'), 'Rare Animals':t('Редкие животные','Rare Animals'),
        'Unique Animals':t('Уникальные животные','Unique Animals')
      };
      const caption = s => (s || '').split(' • ').map(v=>categories[v] || window.LootI18n.ui(v)).join(' • ');
      const subs = [...new Set(records.map(sub).filter(Boolean))].sort();
      if (!subs.includes(filter)) filter='';
      for (const s of ['', ...subs]) {
        if (s && subs.length===1) continue;
        const name = t({
          'No confirmed location':'Без координат', Aircraft:'Авиация', Bikes:'Мотоциклы', Coupes:'Купе',
          Emergency:'Экстренные службы', Military:'Военные', 'Muscle Cars':'Маслкары',
          'Off-Road Vehicles':'Вездеходы', Pickups:'Пикапы', SUVs:'Внедорожники', Sedans:'Седаны',
          Sports:'Спорткары', Supercars:'Суперкары', Trucks:'Грузовики', Utility:'Служебные',
          Vans:'Фургоны', Watercraft:'Водный транспорт', 'Named Wildlife':'Дикие животные',
          'Rare Animals':'Редкие животные','Unique Animals':'Уникальные животные'
        }[s] || caption(s),caption(s));
        const tab = button('album-tab', name || t('Все','All'),()=>{
          filter=s;
          focusHash='';
          draw();
          tab.scrollIntoView({block:'nearest',inline:'nearest'});
        });
        tab.dataset.filter=s;
        tabs.append(tab);
      }
      tabs.addEventListener('wheel',e=>{
        if (tabs.scrollWidth>tabs.clientWidth && Math.abs(e.deltaY)>Math.abs(e.deltaX)) {
          e.preventDefault();
          tabs.scrollLeft += e.deltaY;
        }
      },{passive:false});
      search.oninput=()=>{query=search.value;focusHash='';draw();};
      function go(row,pin) {
        if (!pin || !Number.isFinite(pin.wx) || !Number.isFinite(pin.wy)) return;
        if (!standalone) switchPage(false);
        // Keep the conditional scope in the route itself, not just the album.
        navigate(pin.albumPin ? {...pin,catName:label(group)} : pin,pin.missionOnly ? pin.name : row.name);
      }
      let selected, current=[];
      const status = row => row.guideOnly ? t('Место на карте','Map location') : done(row) ? t('✓ Найдено','✓ Found') : t('Не найдено','Not found');
      const leads = {
        'lacewing-maverick': t('Ищи на крышах в Кросстауне.','Check rooftops in Crosstown.'),
        'dogfight-fcr': t('Лётная школа возле аэропорта VCIA.','Flight school near VCIA.'),
        'donk-verus': t('Грузовой контейнер в Рокридже.','Shipping container in Rockridge.'),
        'highwayman-sanchez': t('Мотоцикл Билли для ограбления.','Billy’s robbery bike.'),
        'brets-rebel': t('Подарок Брета за помощь Killtelligence Provisions.','Bret’s reward for helping Killtelligence Provisions.')
      };
      function addBars(panel,values,labels) {
        values.forEach((value,i)=>{
          const line = element('div','album-stat',labels[i]);
          const bar = element('progress');
          bar.max = 10;
          bar.value = value;
          bar.setAttribute('aria-label',labels[i]);
          line.append(element('b','',value.toFixed(1)),bar);
          panel.append(line);
        });
      }
      function itemSpecs(row) {
        const data = row.entry || {};
        const panel = element('section','album-specs');
        const fact = (name,value)=>{
          if (!value) return;
          const line = element('div','album-fact',name);
          line.append(element('b','',value));
          panel.append(line);
        };
        if (row.image) {
          const preview = element('img','album-preview');
          preview.alt = row.name;
          preview.onerror = ()=>preview.remove();
          preview.src = '/api/gallery/'+row.image;
          panel.append(preview);
        } else if (targets(row).length && window.LeonidaHDMap?.drawPreview) {
          panel.append(mapPreview(targets(row)[0]));
        }
        if (row.cardSet) fact(t('Набор','Set'),row.cardSet);
        if (data.variant) {
          const colors = {Silver:'Серебро',Gold:'Золото',Bronze:'Бронза',Standard:'Обычная',Purple:'Фиолетовая',
            'Deep Red':'Тёмно-красная',Blue:'Синяя',Pink:'Розовая','Light Blue':'Голубая',Maroon:'Бордовая',
            Red:'Красная','Navy Blue':'Тёмно-синяя',White:'Белая',Orange:'Оранжевая','Dusty Pink':'Пыльно-розовая',
            Teal:'Бирюзовая',Yellow:'Жёлтая','Bright Orange':'Ярко-оранжевая',Green:'Зелёная'};
          fact(t('Вариант','Variant'),t(colors[data.variant] || data.variant,data.variant));
        }
        if (group.key==='animals' || group.key==='weapons' || (row.entry && group.key==='scans'))
          fact(t('Категория','Category'),caption(sub(row)));
        if (data.environment) {
          const words = {Forest:'Лес',Coastal:'Побережье',Urban:'Город',Wetland:'Болота',
            Mammal:'Млекопитающее',Bird:'Птица',Reptile:'Рептилия'};
          fact(t('Класс','Class'),t(words[data.kind] || data.kind,data.kind));
          fact(t('Среда обитания','Habitat'),t(data.environment.split(', ').map(v=>words[v] || v).join(', '),data.environment));
          fact(t('Цена в идеальном состоянии','Pristine value'),data.price);
        }
        fact(t('Производитель','Manufacturer'),data.brand);
        if (data.scores) addBars(panel,data.scores,[t('Урон','Damage'),t('Точность','Accuracy'),
          t('Удобство','Handling'),t('Дальность','Range')]);
        if (row.guideOnly) {
          panel.append(element('p','album-note',t('Место не привязано к прогрессу сохранения.','Location shown separately from save progress.')));
        } else {
          fact(t('Игровой ID','Game ID'),row.hash);
          if (!data.pins && group.places.length) {
            const choices = group.places.filter(p=>p.guideOnly);
            if (choices.length) panel.append(button('album-places',t('Показать возможные места','Browse possible locations'),()=>{
              filter = group.key==='style' ? sub(row) : group.key==='scans' && /^Underwater/.test(row.name) ? 'underwater-discovery' : '';
              query = focusHash = '';
              if (group.key==='watches') query = row.name.startsWith('Blanc') ? 'B&G' : row.name.split(' ')[0];
              showPlaces = true;
              render();
            }));
          }
        }
        return panel;
      }
      function vehicleSpecs(spec) {
        const panel = element('section','album-specs');
        const seats = spec.seats && t('Мест: ','Seats: ') + spec.seats;
        const type = t(typesRu[spec.type] || spec.type,spec.type);
        panel.append(element('div','album-meta',[spec.set,type,spec.year,spec.drive,seats].filter(Boolean).join(' · ')));
        if (spec.performance) {
          const labels = [t('Скорость','Speed'),t('Ускорение','Acceleration'),
            t('Управляемость на асфальте','Road handling'),t('Управляемость на грунте','Off-road handling'),
            t('Прочность','Strength')];
          addBars(panel,spec.performance,labels);
          const scores = element('div','album-ratings');
          scores.append(element('span','',t('Грунт','Off-road')+'  '+spec.ratings[0]),
            element('span','',t('Асфальт','Street')+'  '+spec.ratings[1]));
          panel.append(scores);
        }
        return panel;
      }
      function acquisition(row,pins) {
        const unlock = unlockHint(group.key, row.hash, window.LootI18n.getLang());
        if (unlock) return unlock;
        const entry = row.entry || row.details?.tip || {};
        if (entry.hint) return t(...entry.hint);
        const cues = {
          wreck:['Обломки судна','Shipwreck'],underwater:['Под водой','Underwater'],rooftop:['На крыше','Rooftop'],
          safe:['В сейфе','Inside a safe'],container:['Контейнер','Container'],locker:['Шкафчик','Locker'],
          shelf:['Полка','Shelf'],bed:['Кровать или тумбочка','Bed or nightstand'],desk:['Письменный стол','Desk'],
          bench:['Скамейка','Bench'],table:['Стол','Table'],counter:['Прилавок','Counter'],garage:['Гараж','Garage'],
          barn:['Амбар','Barn'],shed:['Сарай','Shed'],trailer:['Трейлер','Trailer'],pier:['Пирс','Pier'],
          beach:['Пляж','Beach'],warehouse:['Склад','Warehouse'],cave:['Пещера','Cave'],pool:['Бассейн','Pool'],
          parking:['Парковка','Parking lot'],bridge:['Под мостом','Under the bridge'],fence:['Ограда','Fence'],
          rocks:['Камни','Rocks'],tree:['Дерево','Tree']
        };
        const steps = {
          cards:['Подберите карточку указанного варианта.','Pick up this card variant.'],
          flamingos:['Найдите фигурку фламинго и заберите её.','Find and collect the flamingo.'],
          animals:['Изучите животное через бинокль.','Study the animal with binoculars.'],
          watches:['Найдите и заберите часы.','Find and collect the watch.'],
          street:['Найдите предмет с рисунком Ahol.','Find the object painted by Ahol.'],
          coins:['Подберите золотой дублон под водой.','Collect the underwater gold doubloon.'],
          rocks:['Подберите фрагмент метеорита.','Collect the meteorite fragment.'],
          kenton:['Обыщите обломки корабля и заберите сокровище.','Search the wreck and collect the treasure.'],
          wyman:['Соберите части проекта Уаймана.','Collect the parts for Wyman’s project.'],
          style:['Подберите журнал, чтобы открыть новый стиль.','Collect the magazine to unlock a style.'],
          books:['Проверьте полку книгообмена.','Check the book exchange shelf.'],
          magazines:['Найдите издание и прочитайте его.','Find and read the publication.'],
          scans:entry.kind==='underwater-discovery' || /underwater/i.test(row.name)
            ? ['Исследуйте подводный объект.','Explore the underwater site.']
            : ['Просканируйте объект в игре.','Scan the target in game.']
        };
        const tips = [];
        if (entry.ultimate) tips.push('Ultimate Edition');
        if (entry.wreck) tips.push(entry.wreck);
        if (entry.near && cues[entry.near]) tips.push(t(...cues[entry.near]));
        if (group.key==='vehicles' && pins.length && row.hash!=='757c3544')
          tips.push(entry.reward ? t('Награда за задание.','Mission reward.') : t('Найдите эту версию и сядьте за руль.','Find and drive this variant.'));
        if (steps[group.key]) tips.push(t(...steps[group.key]));
        if (group.key==='weapons' && !entry.hint)
          tips.push(pins.length ? t('Проверьте отмеченное место. Точное условие получения не подтверждено.','Check the marked location. The exact unlock requirement is unconfirmed.') :
            t('Способ получения пока неизвестен.','Acquisition method unknown.'));
        return tips.join(' · ');
      }
      function describe(index) {
        const row = current[index];
        selected?.classList.remove('selected');
        selected = grid.children[index];
        info.replaceChildren();
        info.scrollTop = 0;
        page.textContent = (row ? index+1 : 0)+' / '+current.length;
        if (!row) return;
        selected.classList.add('selected');
        focusHash = row.hash;
        info.classList.toggle('locked', !row.guideOnly && !done(row));
        const pins = targets(row);
        info.append(element('h2','',titleFor(row)),
          element('p','album-status',status(row)));
        if (row.entry?.title && !row.entry.titleI18n && !row.entry.markerId && !showPlaces && row.name!==row.entry.title) info.append(element('p','',window.LootI18n.pinLabel(row.entry.title)));
        if (row.entry?.inferred) info.append(element('p','album-note',t(
          'Предварительное сопоставление издания с игровым ID. Требуется проверка при подборе.',
          'Provisional title for this game ID. Pickup verification is pending.')));
        if (row.observed) info.append(element('p','album-note',t(
          'Место подбора по данным игры. Точка показывает позицию персонажа в момент регистрации.',
          'Recorded pickup. The pin shows the player position when the game reported the pickup.')));
        const hint = acquisition(row,pins);
        if (hint) info.append(element('p','album-acquisition',hint));
        if (row.details?.missionPin?.hint) info.append(element('p','album-note',t(...row.details.missionPin.hint)));
        if (row.entry?.textureSha256) info.append(element('small','',t('Из игрового справочника','In-game compendium')));
        if (row.entry?.scene) info.append(element('small','',t('Снимок места находки','Location screenshot')));
        if (row.image?.startsWith('vehicles/') ||
            (row.image?.startsWith('weapons/') && !/-(low-point|turnt|assassin|zodiac|mahi|rauls-|cockroach|cold-war|grx|clunker|kolt|star-spangled|mossy|redneck|kingfishers)-/.test(row.image)))
          info.append(element('small','',t('На фото базовая модель','Base model pictured')));
        if (group.key === 'vehicles' && row.hash === '757c3544') {
          info.append(element('p','',t('Grotti Cheetah 1995 года с оформлением художника 1010. Награда за разгадку его загадок в Snapmatic.', 'A 1995 Grotti Cheetah customized by 1010. Solve the artist’s Snapmatic riddles to earn it.')));
        }
        if (pins.length) {
          if (pins.length > 1) info.append(element('p','',t('Выберите место','Choose a location')));
          pins.forEach((pin,i)=>{
            const action = pin.missionOnly
              ? (local ? t('GPS только для миссии','Mission-only GPS','GPS solo per missione')
                       : t('Место в миссии','Mission-only location','Posizione in missione'))
              : (local ? t('Поставить GPS','Set GPS') : t('На карте','Show on map'));
            const region = row.details?.areas?.[pin.id] || pin.region || pin.subtitle;
            const coordinates = Math.round(pin.wx)+', '+Math.round(pin.wy);
            const parts = pins.length > 1 ? [action,i+1,region,coordinates] : [action,region,coordinates];
            info.append(button('album-destination',parts.filter(Boolean).join(' · '),()=>go(row,pin)));
          });
        } else {
          const lead = leads[row.details?.slug];
          if (lead) info.append(element('p','',lead));
          info.append(element('p','album-note',t('Нет подтверждённых координат','No confirmed coordinates')));
        }
        if (row.details) info.append(vehicleSpecs(row.details));
        else if (group.key!=='vehicles') info.append(itemSpecs(row));
      }
      function update() {
        total.textContent = t('Найдено  ','Found  ') + count(showPlaces ? group.items : current);
        current.forEach((row,i)=>grid.children[i].classList.toggle('found',!row.guideOnly && done(row)));
        const i = Math.max(0,current.findIndex(x=>x.hash===focusHash));
        if (selected && selected === grid.children[i] && current[i]) {
          info.querySelector('.album-status').textContent = status(current[i]);
          info.classList.toggle('locked',!current[i].guideOnly && !done(current[i]));
        } else describe(i);
      }
      function draw() {
        const term=query.trim().toLowerCase();
        current=records.filter(r=>(!filter || sub(r)===filter) &&
          (!term || [titleFor(r),r.name,r.rawName,r.entry?.title,r.entry?.variant,r.entry?.environment,...(r.locations || []).map(p=>p.region),r.details?.set,r.details?.type,r.hash,...(r.aliases || [])].some(x=>x?.toLowerCase().includes(term))));
        for (const tab of tabs.children) tab.setAttribute('aria-pressed',String(tab.dataset.filter===filter));
        grid.replaceChildren();
        grid.scrollTop=0;
        current.forEach((row,i)=>{
          const tile=button('album-tile','',()=>{
            describe(i);
            const pins=targets(row);
            if (pins.length === 1) go(row,pins[0]);
            else if (pins.length > 1) info.querySelector('button').focus({preventScroll:true});
          });
          if (row.guideOnly) tile.classList.add('guide-only');
          tile.dataset.id=row.hash;
          tile.title=titleFor(row);
          tile.onfocus=()=>describe(i);
          tile.onmouseenter=()=>{ if (!info.contains(document.activeElement)) describe(i); };
          tile.append(art(group,row),element('span','album-name',titleFor(row)));
          if (targets(row).length>1) tile.append(element('b','album-multi','⌖ '+targets(row).length));
          grid.append(tile);
        });
        if (!current.length) grid.append(element('p','',t('Ничего не найдено','No results')));
        update();
      }
      draw();
      if (returnView?.top !== undefined) {
        const index=current.findIndex(row=>String(row.hash)===returnView.id);
        const anchor=grid.children[index];
        if (anchor) {
          const y=anchor.getBoundingClientRect().top-grid.getBoundingClientRect().top;
          const offset=grid.clientHeight===returnView.height ? returnView.offset :
            Math.max(0,Math.min(returnView.offset,grid.clientHeight-anchor.offsetHeight));
          grid.scrollTop += y-offset;
        } else grid.scrollTop=returnView.top;
        tabs.scrollLeft=returnView.tabs;
        info.scrollTop=returnView.info;
      } else {
        selected?.scrollIntoView({block:'nearest'});
        tabs.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
      }
      refreshContent = update;
    }
    document.addEventListener('keydown', e=>{
      if (root.hidden) return;
      if (e.key==='Escape') {
        e.preventDefault();
        if (active) home(); else switchPage(false);
        return;
      }
      if (e.target.tagName==='INPUT') return;
      const list=root.querySelector(active?'.album-grid':'.album-deck');
      if (!list) return;
      const step=active ? getComputedStyle(list).gridTemplateColumns.split(' ').length : 1;
      const offset={ArrowLeft:-1,ArrowRight:1,ArrowDown:step,ArrowUp:-step}[e.key];
      if (offset) {
        e.preventDefault();
        const i=[...list.children].findIndex(x=>x.classList.contains('selected'));
        list.children[i+offset]?.focus();
      }
    });
    return {rebuild(){if (!root.hidden) render();},refresh(){
      if (root.hidden) return;
      if (lastProgress !== progress() && (!active || active === 'animals')) {
        const field = root.querySelector('.album-search');
        const typing = document.activeElement === field;
        const cursor = field?.selectionStart;
        render();
        if (typing) {
          const input = root.querySelector('.album-search');
          input?.focus();
          input?.setSelectionRange(cursor,cursor);
        }
      } else refreshContent?.();
    }};
  }
  const api={animalIndex, readingIndex, alternateCard, unlockHint, standoutRows, groupsFor, collectibleGroup, claimedPlace, pickupPlace, pickupPoint, verifiedEntry, mount};
  if (typeof module !== 'undefined') module.exports=api;
  else window.CollectionUI=api;
})();
