/* Compact, high-contrast symbols shared by map pins, filters and catalog rows. */
(() => {
  'use strict';

  const car = 'M2 14V9L5 4H15L18 9V14ZM3 9H17M5 14V16M15 14V16M5 11.5H6M14 11.5H15';
  const star = 'M10 1L12.5 7L19 8L14 12L15.5 18L10 15L4.5 18L6 12L1 8L7.5 7Z';
  const shield = 'M10 2L17 5V10Q17 15 10 18Q3 15 3 10V5Z';
  const bag = 'M4 7H16L17 17H3ZM7 8V5A3 3 0 0 1 13 5V8';
  const page = 'M4 2H16V18H4Z';
  const flag = 'M4 18V3H16L13 7L16 11H4';
  const ICON_SVGS = Object.create(null);

  // Colors stay visible on both map styles. The outline also distinguishes
  // rare, requested and ordinary items when a found pin is desaturated.
  const shapes = {
    tile: 'M8 1H20Q27 1 27 8V20Q27 27 20 27H8Q1 27 1 20V8Q1 1 8 1Z',
    round: 'M14 1A13 13 0 1 1 14 27A13 13 0 1 1 14 1Z',
    diamond: 'M12 1.8Q14 0 16 1.8L26.2 12Q28 14 26.2 16L16 26.2Q14 28 12 26.2L1.8 16Q0 14 1.8 12Z',
    hex: 'M14 1L26 7.5V20.5L14 27L2 20.5V7.5Z',
    card_rect: 'M7 1H21Q24 1 24 4V24Q24 27 21 27H7Q4 27 4 24V4Q4 1 7 1Z',
    badge: 'M14 1L26 5V13Q26 21 14 27Q2 21 2 13V5Z',
    tag: 'M6 1H22L26 5V21L14 27L2 21V5Z',
  };

  function pin(key, color, path, shape = 'tile', weight = 1.95, solid = false) {
    const outline = shapes[shape];
    const ink = '#20142b';
    ICON_SVGS[key] = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">
      <path d="${outline}" stroke="#fff" stroke-opacity=".9" fill="${ink}"/>
      <path d="${outline}" transform="translate(2.1 2.1) scale(.85)" fill="${color}"/>
      <path transform="translate(4 4)" d="${path}" fill="${solid ? ink : 'none'}" stroke="${ink}" fill-rule="evenodd" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  // Hand-drawn initials remain legible without a font in the canvas sprite atlas.
  pin('randy_car', '#ff805b', 'M6 16V4H11A3.5 3.5 0 0 1 11 11H6M10 11L15 16', 'tag', 3);
  pin('moses_car', '#46e5ff', 'M4.5 16V4L10 11L15.5 4V16', 'tag', 2.8);
  pin('wyman_car', '#bcff59', 'M3 4L6.5 16L10 8L13.5 16L17 4', 'tag', 2.6);
  pin('standout_car', '#ffcf28', 'M2 12V9L4 8L6 4H14L16 8L18 9V12H15V15H12V13H8V15H5V12ZM6 8H14L13 5.5H7Z', 'diamond', 0, true);
  pin('unverified_car', '#d2bdac', 'M6.5 6Q6.5 3 10 3C15 3 15 8 12 9Q10 10 10 12M10 16V16.2', 'diamond', 2.5);
  pin('v_spawn', '#eaf2ff', car, 'round');
  pin('unique_weapon', '#ff59b5', 'M10 2L12.1 7L17 7.5L13.4 11L14.4 16L10 13.5L5.6 16L6.6 11L3 7.5L7.9 7Z', 'badge', 1, true);
  pin('weapon_pickup', '#c4d2e4', 'M3 12V16H17V12M10 3V12M6 8L10 12L14 8', 'round', 2.3);
  pin('armor', '#74baff', shield, 'round');
  pin('weapon', '#82efab', bag + 'M8 12H12');

  pin('fuel_pump', '#ffb578', 'M10 2Q-2 17 10 18Q22 17 10 2ZM7 12Q7 14 9 15');
  pin('doubloon', '#ffe15c', 'M10 3V17M6 13H11Q15 13 15 10T11 6H6ZM7 6V13', 'round');
  pin('treasure', '#ffad5c', 'M3 6L10 3L17 6V15L10 18L3 15ZM3 6L10 9L17 6M10 9V18M6 4L14 7');
  pin('parachuting', '#81e5ff', 'M2 9Q10 -3 18 9ZM3 9L10 14L17 9M10 14V18', 'round');
  pin('billboard', '#8cc9ff', 'M2 3H18V13H2ZM10 13V18M6 18H14M6 8H14');
  pin('tag', '#c7ff90', 'M3 3H11L18 10L10 18L3 11ZM7 7H8');
  pin('discovery', '#ffe994', 'M10 2L12 8L18 10L12 12L10 18L8 12L2 10L8 8Z');

  pin('safehouse', '#5ff4c1', 'M2 9L10 2L18 9M4 8V17H8V12H12V17H16V8');
  pin('garage', '#90c1ff', 'M2 17V6L10 2L18 6V17M6 17V9H14V17M6 13H14');
  pin('business', '#e9bbff', 'M2 7H18V17H2ZM7 7V3H13V7M2 11H18M10 11V13');
  pin('hospital', '#ffa2a2', 'M7 2H13V7H18V13H13V18H7V13H2V7H7Z', 'round');
  pin('police_station', '#85adff', shield + 'M7 9L9 11L13 7');
  pin('fire_station', '#ff845e', 'M10 2Q11 7 6 9L5 6Q-1 17 10 18Q20 17 16 7L13 10Q14 5 10 2Z');
  pin('local_landmark', '#d9ecff', 'M4 17H16M6 17L8 7H12L14 17M6 7L10 2L14 7ZM2 9L5 8M15 8L18 9');
  pin('city_town', '#c5cee7', 'M2 17V8H8V17H18V6H13M8 8V2H13V17M2 17H8');
  pin('landmark', '#e5edff', 'M10 18Q-3 3 10 2Q23 3 10 18ZM8 8A2 2 0 1 0 12 8A2 2 0 1 0 8 8');

  pin('story', '#ffbe76', 'M2 8H18V17H2ZM2 8L1 5L17 2L18 5ZM6 4L9 7M12 3L15 6M8 12H12');
  pin('random_event', '#ffa45d', 'M6 6Q6 2 10 2C16 2 16 8 12 9Q10 10 10 12M10 16V17', 'round');
  pin('side_mission', '#76f3cb', flag);
  pin('portal', '#b79aff', 'M3 17H17M5 17V4H15V17M8 17V7L15 4M11 12V13');
  pin('contact', '#80cbff', 'M6 6A4 4 0 1 0 14 6A4 4 0 1 0 6 6M3 17Q4 12 10 12T17 17Z', 'round');
  pin('easter_egg', '#ffbdee', 'M10 2C3 2 -1 18 10 18S17 2 10 2ZM4 11L7 9L10 11L13 9L16 11');

  pin('robbery', '#ff776b', 'M2 6Q10 3 18 6Q18 19 10 13Q2 19 2 6ZM6 9L7 10M13 10L14 9');
  pin('smash_grab', '#ffa4e2', 'M2 3H18V17H2ZM12 3L8 9L12 11L7 17M8 9L2 7M12 11L18 9');
  pin('atm', '#65e699', 'M2 8V3H18V8M5 7H15M6 7V17H14V7M10 11V13');
  pin('payday', '#cbf373', 'M16 5H6C2 5 2 10 6 10H14C18 10 18 15 14 15H4M10 2V18');
  pin('bank', '#ffd68a', 'M2 7L10 2L18 7ZM5 10V14M10 10V14M15 10V14M2 17H18');
  pin('big_bank', '#ffad61', 'M2 17H18M4 17V8H16V17M7 8V3H13V8M8 12V17M12 12V17');
  pin('gang_operation', '#ff566f', 'M3 9A7 7 0 1 1 17 9L14 13V17H6V13ZM7 9H8M12 9H13M10 15V17', 'round');
  pin('kitty_lab', '#c398ff', 'M6 2H14M8 2V8L3 17H17L12 8V2M6 12H14');
  pin('effigy', '#fbb98e', 'M10 8V18M3 6L10 10L17 6M7 5A3 3 0 1 0 13 5A3 3 0 1 0 7 5');
  pin('fence', '#86eee3', 'M2 7H18L10 17ZM2 7L6 3H14L18 7M7 7L10 17L13 7');
  pin('safe', '#c5d2e2', 'M2 3H18V17H2ZM5 10A3 3 0 1 0 11 10A3 3 0 1 0 5 10M15 8V12', 'hex');
  pin('gang_compound', '#ff9797', 'M3 3V17H17V3L13 7L10 3L7 7ZM8 17V12H12V17');

  pin('hunting', '#e7c696', 'M3 3Q2 10 10 10T17 3M6 3L7 9M14 3L13 9M6 10L10 18L14 10', 'round');
  pin('fishing', '#71e4ff', 'M2 10Q7 1 14 9L18 6V14L14 11Q7 19 2 10ZM7 9V10', 'round');
  pin('golf', '#bde96d', flag + 'M8 14Q22 17 8 18');
  pin('hoops', '#ff9963', 'M2 6H18M4 6L7 17H13L16 6M6 7L14 15M14 7L6 15M6 3H14');
  pin('pool', '#74c5ff', 'M2 11Q4 9 6 11T10 11T14 11T18 11M2 16Q4 14 6 16T10 16T14 16T18 16M5 8V4Q5 1 8 3M12 8V4Q12 1 15 3M5 6H12');
  pin('race', '#f7f7ff', flag + 'M8 3V11M12 3V11M4 7H13');
  pin('shooting', '#ff8789', 'M3 10A7 7 0 1 0 17 10A7 7 0 1 0 3 10M10 1V5M10 15V19M1 10H5M15 10H19M10 10h.1');
  pin('arcade', '#c39cff', 'M6 5H14Q18 5 18 15Q17 18 13 13H7Q3 18 2 15Q2 5 6 5ZM5 9H9M7 7V11M13 9H14');
  pin('drone', '#8cf0dc', 'M5 5L15 15M5 15L15 5M2 6V2H6M14 2H18V6M18 14V18H14M6 18H2V14');
  pin('gym', '#a2b6ff', 'M2 8V12M5 5V15M5 10H15M15 5V15M18 8V12');
  pin('nightclub', '#ff8adc', 'M3 10V9A7 7 0 0 1 17 9V10M3 10H6V16H3ZM17 10H14V16H17Z', 'round');
  pin('meditation', '#97edbe', 'M2 8Q10 9 10 17Q2 16 2 8ZM18 8Q10 9 10 17Q18 16 18 8ZM7 7L10 2L13 7');
  pin('activity', '#e0d5ff', 'M2 10H6L9 3L12 17L15 10H18');
  pin('stunt_jump', '#ffb069', 'M2 17L12 11V17ZM5 8L17 3M12 2L17 3L16 8', 'round');
  pin('under_bridge', '#86daff', 'M2 15V7H18V15M5 15Q10 3 15 15M2 4H18');
  pin('knife_flight', '#e6edff', 'M2 16L18 2L12 18L9 12ZM9 12L18 2');
  pin('base_jump', '#bd91ff', 'M2 10A8 8 0 0 1 18 10ZM2 10L10 18L18 10M10 10V18');
  pin('stunt', '#ffa873', 'M3 13L10 6L17 13M3 18L10 11L17 18M6 5L10 1L14 5');
  pin('cinema', '#f9a9d0', 'M2 4H18V16H2ZM8 7L13 10L8 13Z', 'round');

  pin('collectible', '#ffe585', star);
  pin('waink_landmark', '#9be6b1', 'M2 16L8 4L12 12L15 7L18 16ZM6 9H10');
  pin('waink_sculpture', '#dbb5ff', 'M4 17H16M6 14H14L12 10Q19 2 10 2T8 10Z');
  pin('waink_curiosity', '#75ebff', 'M2 10Q10 -1 18 10Q10 21 2 10ZM8 10A2 2 0 1 0 12 10A2 2 0 1 0 8 10');
  pin('book_swap', '#83d2ff', 'M2 4Q6 3 10 6Q14 3 18 4V16Q14 15 10 18Q6 15 2 16ZM10 6V18');
  pin('magazine', '#ffac83', page + 'M7 6H13M7 10H13M7 14H10');
  pin('playlist', '#ad99ff', 'M7 14V5L16 3V12M7 14A2.5 2.5 0 1 1 2 14A2.5 2.5 0 1 1 7 14M16 12A2.5 2.5 0 1 1 11 12A2.5 2.5 0 1 1 16 12', 'round');
  pin('mural', '#70ead6', 'M2 4H18V16H2ZM2 14L7 9L11 13L14 10L18 14M13 7H14');
  pin('meteorite', '#ffa776', 'M2 10L10 2M8 10L15 3M5 14Q6 18 11 17L18 9M9 13H10');
  pin('flamingo', '#ff8ed2', 'M2 10H12C19 10 11 2 15 2Q18 2 18 5L16 4M2 10Q7 17 12 10M8 14V18M8 14L12 16L10 18', 'round');
  pin('street_art', '#98f479', 'M6 8H14V18H6ZM6 8L8 5H12L14 8M9 2H11V5M15 3L18 2');
  pin('kenton', '#f0da90', 'M2 6H6L8 3H12L14 6H18V16H2ZM7 11A3 3 0 1 0 13 11A3 3 0 1 0 7 11');
  pin('underwater', '#5cdfff', 'M3 11Q4 17 10 17T17 11M10 17V7M6 9H14M7 5A3 3 0 1 0 13 5A3 3 0 1 0 7 5');
  pin('watch', '#e0ecff', 'M4 10A6 6 0 1 0 16 10A6 6 0 1 0 4 10M7 4V2H13V4M7 16V18H13V16M10 7V10L12 11', 'round');
  pin('loot_box', '#fff071', 'M2 9Q2 4 6 4H14Q18 4 18 9V16H2ZM2 9H18M10 9V12');
  pin('scoop', '#9befff', 'M2 8H6L16 3V15L6 11H2ZM6 11L8 17M6 8V11');
  pin('style_mag', '#e2acff', page + 'M7 7L10 5L13 7L10 12ZM8 15H12');
  pin('card', '#b69cff', 'M6 3H17V16H6ZM3 6V18H13M9 9L12 6L14 9L12 12Z', 'card_rect');
  pin('footwear', '#fdb291', 'M2 7L6 3L12 10Q18 10 18 16H2ZM2 13H17M8 10L10 8');
  pin('hidden_pkg', '#aaf3bd', 'M2 6L10 2L18 6V14L10 18L2 14ZM2 6L10 10L18 6M10 10V18M6 4L14 8');
  pin('clothing_pickup', '#fbc8ee', 'M8 5Q8 1 11 2Q15 4 10 8V10L18 15H2L10 10');
  pin('bottle', '#7df0cc', 'M8 2H12V7L15 10V18H5V10L8 7ZM6 12H14');

  pin('helipad', '#e6dfff', 'M7 4V16M13 4V16M7 10H13');
  pin('airport', '#96dfff', 'M10 2V18M2 11L10 6L18 11M6 18L10 15L14 18');
  pin('vehicle', '#ebf1fe', car);
  pin('marina', '#7fe8ea', 'M10 2V13H3ZM10 5L17 13H10M2 16Q10 19 18 16');
  pin('mod_shop', '#acbfff', 'M12 2Q6 2 7 9L2 15L5 18L11 12Q18 13 18 6L14 9L10 6Z');
  pin('pay_n_spray', '#ff94df', 'M3 3H17V8H3ZM17 6H19V11H10V17');
  pin('gas_station', '#9cf7a3', 'M2 17H13M4 17V3H12V17M4 9H12M12 11Q15 10 15 14T18 14V7L15 4', 'round');
  pin('car_wash', '#81d5ff', 'M2 16H18V11L15 8H5L2 11ZM5 3V5M10 2V5M15 3V5M5 13H6M14 13H15');
  pin('ev_charger', '#b4ff5d', 'M12 2L4 11H10L8 18L16 8H10Z');
  pin('bus_stop', '#ffc38d', 'M4 3H16V15H4ZM4 10H16M7 13h.1M13 13h.1M6 15V17M14 15V17');
  pin('train', '#d4baff', 'M4 3H16V13H4ZM4 9H16M10 3V9M7 13L3 18M13 13L17 18M6 16H14');
  pin('ferry', '#91ceff', 'M2 11L10 8L18 11L15 16H5ZM5 10V5H15V10M10 5V2M10 8V15');
  pin('rental', '#f7dfa6', 'M2 7A4 4 0 1 0 10 7A4 4 0 1 0 2 7M9 10L17 18M13 14L16 11M16 17L18 15');
  pin('car_meet', '#ffe79e', 'M2 6H12V12H2ZM4 6L5 3H9L10 6M8 15H18V9H15');
  pin('dealership', '#86e8cf', 'M2 4H11L18 11L11 18L2 9ZM6 8H7');
  pin('parking', '#8fb5ff', 'M6 17V3H11A4 4 0 1 1 11 11H6', 'round');

  pin('clothes', '#ffb8ec', 'M2 6L7 3Q10 7 13 3L18 6L16 10L14 9V17H6V9L4 10Z');
  pin('hair', '#9ceaf3', 'M3 14A3 3 0 1 0 9 14A3 3 0 1 0 3 14M11 14A3 3 0 1 0 17 14A3 3 0 1 0 11 14M8 12L16 2M12 12L4 2');
  pin('tattoo', '#f69d94', 'M10 17C-7 6 6 -1 10 6C14 -1 27 6 10 17ZM4 17L16 3');
  pin('electronics', '#abb5ff', 'M5 2H15V18H5ZM9 15H11');
  pin('convenience', '#b6ed81', bag);
  pin('fast_food', '#ff9879', 'M2 9Q3 3 10 3T18 9ZM2 12H18M3 15Q10 19 17 15');
  pin('cafe', '#f9d09e', 'M3 7H14V12Q14 16 10 16H7Q3 16 3 12ZM14 8Q21 8 16 13H14M6 2V4M11 2V4');
  pin('liquor', '#b7e99b', 'M5 3H15L14 10Q10 14 6 10ZM10 12V17M6 17H14M6 7H14');
  pin('bar', '#ea94ff', 'M2 4H18L10 12ZM10 12V17M6 17H14M12 8L16 2', 'round');
  pin('street_food', '#ffd573', 'M2 8L5 3H15L18 8ZM4 8V15H16V8M6 15V17M14 15V17M4 12H16');

  const CAT_ID_TO_ICON = {
    safehouses: 'safehouse',
    garages: 'garage',
    'garages-for-sale': 'garage',
    hunting: 'hunting',
    'gang-compounds': 'gang_compound',
    helipads: 'helipad',
    airports: 'airport',
    'randy-wishlist': 'randy_car',
    'moses-vehicles': 'moses_car',
    footwear: 'footwear',
    'yellow-loot-boxes': 'loot_box',
    'hidden-packages': 'hidden_pkg',
    'clothing-pickups': 'clothing_pickup',
    treasures: 'treasure',
    bottles: 'bottle',
    marinas: 'marina',
    cinemas: 'cinema',
    'cities-towns': 'city_town',
    'fire-stations': 'fire_station',
    hospitals: 'hospital',
    'local-landmarks': 'local_landmark',
    'police-stations': 'police_station',
    encounters: 'random_event',
    'easter-eggs': 'easter_egg',
    jewelry: 'smash_grab',
    atms: 'atm',
    'atm-towables': 'atm',
    'payday-loans': 'payday',
    banks: 'bank',
    'big-banks': 'big_bank',
    operations: 'gang_operation',
    labs: 'kitty_lab',
    effigies: 'effigy',
    'pawn-shops': 'fence',
    safes: 'safe',
    'keypad-doors': 'safe',
    fishing: 'fishing',
    golf: 'golf',
    minigolf: 'golf',
    hoops: 'hoops',
    pool: 'pool',
    races: 'race',
    'shooting-ranges': 'shooting',
    arcade: 'arcade',
    'drone-races': 'drone',
    gyms: 'gym',
    clubs: 'nightclub',
    meditations: 'meditation',
    'stunt-jumps': 'stunt_jump',
    'under-bridges': 'under_bridge',
    'knife-flights': 'knife_flight',
    'base-jumps': 'base_jump',
    landmarks: 'waink_landmark',
    sculptures: 'waink_sculpture',
    curiosities: 'waink_curiosity',
    billboards: 'billboard',
    'no-flusher': 'tag',
    'book-swaps': 'book_swap',
    reading: 'magazine',
    'tattoo-magazines': 'magazine',
    playlists: 'playlist',
    murals: 'mural',
    meteorites: 'meteorite',
    flamingos: 'flamingo',
    'street-art': 'street_art',
    kenton: 'kenton',
    underwater: 'underwater',
    watches: 'watch',
    doubloons: 'doubloon',
    scoops: 'scoop',
    'tattoo-magazines': 'style_mag',
    'style-magazines': 'style_mag',
    cards: 'card',
    standouts: 'standout_car',
    wyman: 'wyman_car',
    'mod-shops': 'mod_shop',
    'pay-n-spray': 'pay_n_spray',
    'gas-stations': 'gas_station',
    'fuel-pumps': 'fuel_pump',
    'car-washes': 'car_wash',
    chargers: 'ev_charger',
    'bus-stops': 'bus_stop',
    trains: 'train',
    ferries: 'ferry',
    rentals: 'rental',
    'side-missions': 'side_mission',
    'vice-city-portals': 'portal',
    contacts: 'contact',
    'new-discoveries': 'discovery',
    'car-meets': 'car_meet',
    parachuting: 'parachuting',
    'car-dealerships': 'dealership',
    'vehicle-spawns': 'v_spawn',
    'armor-spawns': 'armor',
    'parking-garages': 'parking',
    'unique-weapons': 'unique_weapon',
    'weapon-pickups': 'weapon_pickup',
    'gun-stores': 'weapon',
    clothes: 'clothes',
    hair: 'hair',
    tattoos: 'tattoo',
    electronics: 'electronics',
    convenience: 'convenience',
    'fast-food': 'fast_food',
    cafes: 'cafe',
    liquor: 'liquor',
    bars: 'bar',
    'street-food': 'street_food',
  };

  function classifyMarker(marker) {
    const catId = String(marker?.catId || '').toLowerCase();
    if (marker?.subcatKey === 'unassigned-vehicle-pins') return 'unverified_car';
    if (catId.startsWith('cardset:')) return 'card';
    if (catId.startsWith('standout:')) return 'standout_car';
    if (catId.startsWith('v-')) return 'v_spawn';
    if (catId && CAT_ID_TO_ICON[catId]) return CAT_ID_TO_ICON[catId];
    const cat = String(marker?.category || '').toLowerCase();
    if (ICON_SVGS[cat]) return cat;
    return 'landmark';
  }

  function getIconSvg(kind) {
    return ICON_SVGS[kind] || ICON_SVGS.landmark;
  }

  function getMarkerSvg(marker) {
    return getIconSvg(classifyMarker(marker));
  }

  window.GTA6Icons = {
    ICON_SVGS,
    CAT_ID_TO_ICON,
    classifyMarker,
    getIconSvg,
    getMarkerSvg,
  };
})();
