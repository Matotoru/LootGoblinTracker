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

  function family(color, symbols) {
    for (const [key, path] of Object.entries(symbols)) {
      ICON_SVGS[key] = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">
        <rect x="1" y="1" width="26" height="26" rx="9" stroke="#fff" stroke-opacity=".85" fill="#24172f"/>
        <rect x="3" y="3" width="22" height="22" rx="7" fill="${color}"/>
        <path transform="translate(4 4)" d="${path}" fill="none" stroke="#24172f" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    }
  }

  family('#7de7cf', {
    safehouse: 'M2 9L10 2L18 9M4 8V17H8V12H12V17H16V8',
    garage: 'M2 17V6L10 2L18 6V17M6 17V9H14V17M6 13H14',
    business: 'M2 7H18V17H2ZM7 7V3H13V7M2 11H18M10 11V13',
    hospital: 'M7 2H13V7H18V13H13V18H7V13H2V7H7Z',
    police_station: shield + 'M7 9L9 11L13 7',
    fire_station: 'M10 2Q11 7 6 9L5 6Q-1 17 10 18Q20 17 16 7L13 10Q14 5 10 2Z',
    local_landmark: 'M4 17H16M6 17L8 7H12L14 17M6 7L10 2L14 7ZM2 9L5 8M15 8L18 9',
    city_town: 'M2 17V8H8V17H18V6H13M8 8V2H13V17M2 17H8',
    landmark: 'M10 18Q-3 3 10 2Q23 3 10 18ZM8 8A2 2 0 1 0 12 8A2 2 0 1 0 8 8',
  });

  family('#ffbc82', {
    story: 'M2 8H18V17H2ZM2 8L1 5L17 2L18 5ZM6 4L9 7M12 3L15 6M8 12H12',
    random_event: 'M6 6Q6 2 10 2C16 2 16 8 12 9Q10 10 10 12M10 16V17',
    side_mission: flag,
    portal: 'M3 17H17M5 17V4H15V17M8 17V7L15 4M11 12V13',
    contact: 'M6 6A4 4 0 1 0 14 6A4 4 0 1 0 6 6M3 17Q4 12 10 12T17 17Z',
    easter_egg: 'M10 2C3 2 -1 18 10 18S17 2 10 2ZM4 11L7 9L10 11L13 9L16 11',
  });

  family('#ff8c91', {
    robbery: 'M2 6Q10 3 18 6Q18 19 10 13Q2 19 2 6ZM6 9L7 10M13 10L14 9',
    smash_grab: 'M2 3H18V17H2ZM12 3L8 9L12 11L7 17M8 9L2 7M12 11L18 9',
    atm: 'M2 8V3H18V8M5 7H15M6 7V17H14V7M10 11V13',
    payday: 'M16 5H6C2 5 2 10 6 10H14C18 10 18 15 14 15H4M10 2V18',
    bank: 'M2 7L10 2L18 7ZM5 10V14M10 10V14M15 10V14M2 17H18',
    big_bank: 'M2 17H18M4 17V8H16V17M7 8V3H13V8M8 12V17M12 12V17',
    gang_operation: 'M3 9A7 7 0 1 1 17 9L14 13V17H6V13ZM7 9H8M12 9H13M10 15V17',
    kitty_lab: 'M6 2H14M8 2V8L3 17H17L12 8V2M6 12H14',
    effigy: 'M10 8V18M3 6L10 10L17 6M7 5A3 3 0 1 0 13 5A3 3 0 1 0 7 5',
    fence: 'M2 7H18L10 17ZM2 7L6 3H14L18 7M7 7L10 17L13 7',
    safe: 'M2 3H18V17H2ZM5 10A3 3 0 1 0 11 10A3 3 0 1 0 5 10M15 8V12',
    gang_compound: 'M3 3V17H17V3L13 7L10 3L7 7ZM8 17V12H12V17',
  });

  family('#c6afff', {
    hunting: 'M3 3Q2 10 10 10T17 3M6 3L7 9M14 3L13 9M6 10L10 18L14 10',
    fishing: 'M2 10Q7 1 14 9L18 6V14L14 11Q7 19 2 10ZM7 9V10',
    golf: flag + 'M8 14Q22 17 8 18',
    hoops: 'M2 6H18M4 6L7 17H13L16 6M6 7L14 15M14 7L6 15M6 3H14',
    pool: 'M2 11Q4 9 6 11T10 11T14 11T18 11M2 16Q4 14 6 16T10 16T14 16T18 16M5 8V4Q5 1 8 3M12 8V4Q12 1 15 3M5 6H12',
    race: flag + 'M8 3V11M12 3V11M4 7H13',
    shooting: 'M3 10A7 7 0 1 0 17 10A7 7 0 1 0 3 10M10 1V5M10 15V19M1 10H5M15 10H19M10 10h.1',
    arcade: 'M6 5H14Q18 5 18 15Q17 18 13 13H7Q3 18 2 15Q2 5 6 5ZM5 9H9M7 7V11M13 9H14',
    drone: 'M5 5L15 15M5 15L15 5M2 6V2H6M14 2H18V6M18 14V18H14M6 18H2V14',
    gym: 'M2 8V12M5 5V15M5 10H15M15 5V15M18 8V12',
    nightclub: 'M3 10V9A7 7 0 0 1 17 9V10M3 10H6V16H3ZM17 10H14V16H17Z',
    meditation: 'M2 8Q10 9 10 17Q2 16 2 8ZM18 8Q10 9 10 17Q18 16 18 8ZM7 7L10 2L13 7',
    activity: 'M2 10H6L9 3L12 17L15 10H18',
    stunt_jump: 'M2 17L12 11V17ZM5 8L17 3M12 2L17 3L16 8',
    under_bridge: 'M2 15V7H18V15M5 15Q10 3 15 15M2 4H18',
    knife_flight: 'M2 16L18 2L12 18L9 12ZM9 12L18 2',
    base_jump: 'M2 10A8 8 0 0 1 18 10ZM2 10L10 18L18 10M10 10V18',
    stunt: 'M3 13L10 6L17 13M3 18L10 11L17 18M6 5L10 1L14 5',
    cinema: 'M2 4H18V16H2ZM8 7L13 10L8 13Z',
  });

  family('#ffa7d4', {
    collectible: star,
    waink_landmark: 'M2 16L8 4L12 12L15 7L18 16ZM6 9H10',
    waink_sculpture: 'M4 17H16M6 14H14L12 10Q19 2 10 2T8 10Z',
    waink_curiosity: 'M2 10Q10 -1 18 10Q10 21 2 10ZM8 10A2 2 0 1 0 12 10A2 2 0 1 0 8 10',
    book_swap: 'M2 4Q6 3 10 6Q14 3 18 4V16Q14 15 10 18Q6 15 2 16ZM10 6V18',
    magazine: page + 'M7 6H13M7 10H13M7 14H10',
    playlist: 'M7 14V5L16 3V12M7 14A2.5 2.5 0 1 1 2 14A2.5 2.5 0 1 1 7 14M16 12A2.5 2.5 0 1 1 11 12A2.5 2.5 0 1 1 16 12',
    mural: 'M2 4H18V16H2ZM2 14L7 9L11 13L14 10L18 14M13 7H14',
    meteorite: 'M2 10L10 2M8 10L15 3M5 14Q6 18 11 17L18 9M9 13H10',
    flamingo: 'M2 10H12C19 10 11 2 15 2Q18 2 18 5L16 4M2 10Q7 17 12 10M8 14V18M8 14L12 16L10 18',
    street_art: 'M6 8H14V18H6ZM6 8L8 5H12L14 8M9 2H11V5M15 3L18 2',
    kenton: 'M2 6H6L8 3H12L14 6H18V16H2ZM7 11A3 3 0 1 0 13 11A3 3 0 1 0 7 11',
    underwater: 'M3 11Q4 17 10 17T17 11M10 17V7M6 9H14M7 5A3 3 0 1 0 13 5A3 3 0 1 0 7 5',
    watch: 'M4 10A6 6 0 1 0 16 10A6 6 0 1 0 4 10M7 4V2H13V4M7 16V18H13V16M10 7V10L12 11',
    loot_box: 'M2 9Q2 4 6 4H14Q18 4 18 9V16H2ZM2 9H18M10 9V12',
    scoop: 'M2 8H6L16 3V15L6 11H2ZM6 11L8 17M6 8V11',
    style_mag: page + 'M7 7L10 5L13 7L10 12ZM8 15H12',
    card: 'M6 3H17V16H6ZM3 6V18H13M9 9L12 6L14 9L12 12Z',
    footwear: 'M2 7L6 3L12 10Q18 10 18 16H2ZM2 13H17M8 10L10 8',
    hidden_pkg: 'M2 6L10 2L18 6V14L10 18L2 14ZM2 6L10 10L18 6M10 10V18M6 4L14 8',
    clothing_pickup: 'M8 5Q8 1 11 2Q15 4 10 8V10L18 15H2L10 10',
    bottle: 'M8 2H12V7L15 10V18H5V10L8 7ZM6 12H14',
    unique_weapon: shield + 'M7 8L10 11L13 8M10 11V14',
    weapon_pickup: 'M3 11V17H17V11M10 2V12M6 8L10 12L14 8',
    armor: shield,
    weapon: bag + 'M8 12H12',
  });

  family('#ffda79', {
    standout_car: car + 'M8 2H12',
    randy_car: car + 'M8 9L10 4',
    moses_car: car + 'M10 4V9',
    wyman_car: car + 'M8 4L10 9L12 4',
    helipad: 'M7 4V16M13 4V16M7 10H13',
    airport: 'M10 2V18M2 11L10 6L18 11M6 18L10 15L14 18',
    v_spawn: car,
    vehicle: car,
    marina: 'M10 2V13H3ZM10 5L17 13H10M2 16Q10 19 18 16',
    mod_shop: 'M12 2Q6 2 7 9L2 15L5 18L11 12Q18 13 18 6L14 9L10 6Z',
    pay_n_spray: 'M3 3H17V8H3ZM17 6H19V11H10V17',
    gas_station: 'M2 17H13M4 17V3H12V17M4 9H12M12 11Q15 10 15 14T18 14V7L15 4',
    car_wash: 'M2 16H18V11L15 8H5L2 11ZM5 3V5M10 2V5M15 3V5M5 13H6M14 13H15',
    ev_charger: 'M12 2L4 11H10L8 18L16 8H10Z',
    bus_stop: 'M4 3H16V15H4ZM4 10H16M7 13h.1M13 13h.1M6 15V17M14 15V17',
    train: 'M4 3H16V13H4ZM4 9H16M10 3V9M7 13L3 18M13 13L17 18M6 16H14',
    ferry: 'M2 11L10 8L18 11L15 16H5ZM5 10V5H15V10M10 5V2M10 8V15',
    rental: 'M2 7A4 4 0 1 0 10 7A4 4 0 1 0 2 7M9 10L17 18M13 14L16 11M16 17L18 15',
    car_meet: 'M2 6H12V12H2ZM4 6L5 3H9L10 6M8 15H18V9H15',
    dealership: 'M2 4H11L18 11L11 18L2 9ZM6 8H7',
    parking: 'M6 17V3H11A4 4 0 1 1 11 11H6',
  });

  family('#8bd6ff', {
    clothes: 'M2 6L7 3Q10 7 13 3L18 6L16 10L14 9V17H6V9L4 10Z',
    hair: 'M3 14A3 3 0 1 0 9 14A3 3 0 1 0 3 14M11 14A3 3 0 1 0 17 14A3 3 0 1 0 11 14M8 12L16 2M12 12L4 2',
    tattoo: 'M10 17C-7 6 6 -1 10 6C14 -1 27 6 10 17ZM4 17L16 3',
    electronics: 'M5 2H15V18H5ZM9 15H11',
    convenience: bag,
    fast_food: 'M2 9Q3 3 10 3T18 9ZM2 12H18M3 15Q10 19 17 15',
    cafe: 'M3 7H14V12Q14 16 10 16H7Q3 16 3 12ZM14 8Q21 8 16 13H14M6 2V4M11 2V4',
    liquor: 'M5 3H15L14 10Q10 14 6 10ZM10 12V17M6 17H14M6 7H14',
    bar: 'M2 4H18L10 12ZM10 12V17M6 17H14M12 8L16 2',
    street_food: 'M2 8L5 3H15L18 8ZM4 8V15H16V8M6 15V17M14 15V17M4 12H16',
  });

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
    treasures: 'kenton',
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
    contacts: 'random_event',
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
    billboards: 'waink_landmark',
    'no-flusher': 'waink_landmark',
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
    doubloons: 'loot_box',
    scoops: 'scoop',
    'tattoo-magazines': 'style_mag',
    'style-magazines': 'style_mag',
    cards: 'card',
    standouts: 'standout_car',
    wyman: 'wyman_car',
    'mod-shops': 'mod_shop',
    'pay-n-spray': 'pay_n_spray',
    'gas-stations': 'gas_station',
    'fuel-pumps': 'gas_station',
    'car-washes': 'car_wash',
    chargers: 'ev_charger',
    'bus-stops': 'bus_stop',
    trains: 'train',
    ferries: 'ferry',
    rentals: 'rental',
    'side-missions': 'side_mission',
    'vice-city-portals': 'portal',
    contacts: 'contact',
    'new-discoveries': 'waink_curiosity',
    'car-meets': 'car_meet',
    parachuting: 'base_jump',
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
