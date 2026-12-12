/* Complete gta6map.io-style GTA Vector Marker Icons (thick black outlines, exact category colors) */
(() => {
  'use strict';

  const sq = (fill, inner) =>
    `<svg viewBox="0 0 28 28" width="24" height="24" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="24" height="24" rx="5" fill="${fill}" stroke="#080a0f" stroke-width="2.2"/>${inner}</svg>`;
  const circ = (fill, inner) =>
    `<svg viewBox="0 0 28 28" width="24" height="24" xmlns="http://www.w3.org/2000/svg"><circle cx="14" cy="14" r="11.5" fill="${fill}" stroke="#080a0f" stroke-width="2.2"/>${inner}</svg>`;
  const raw = (inner) =>
    `<svg viewBox="0 0 28 28" width="24" height="24" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;

  const petalStar = (fill) =>
    raw(`<g fill="${fill}" stroke="#080a0f" stroke-width="1.7" stroke-linejoin="round">
      <ellipse cx="14" cy="7.2" rx="2.1" ry="4.5"/>
      <ellipse cx="14" cy="20.8" rx="2.1" ry="4.5"/>
      <ellipse cx="14" cy="7.2" rx="2.1" ry="4.5" transform="rotate(60 14 14)"/>
      <ellipse cx="14" cy="20.8" rx="2.1" ry="4.5" transform="rotate(60 14 14)"/>
      <ellipse cx="14" cy="7.2" rx="2.1" ry="4.5" transform="rotate(120 14 14)"/>
      <ellipse cx="14" cy="20.8" rx="2.1" ry="4.5" transform="rotate(120 14 14)"/>
      <circle cx="14" cy="14" r="2.2" fill="#080a0f"/>
    </g>`);

  const ICON_SVGS = {
    // IMPORTANT
    safehouse: sq('#181c24', '<path d="M14 6.5L6.5 13h2.2v7.5h4v-4.5h2.6v4.5h4V13h2.2L14 6.5z" fill="#32e875"/>'),
    garage: sq('#181c24', '<path d="M5.5 11.5L14 6.8l8.5 4.7V21h-2.5v-7.2H8V21H5.5v-9.5z" fill="#2ee6d6"/><rect x="9.5" y="15.2" width="9" height="1.8" rx="0.5" fill="#2ee6d6"/><rect x="9.5" y="18.2" width="9" height="1.8" rx="0.5" fill="#2ee6d6"/>'),

    // MISSIONS
    random_event: sq('#d92638', '<path d="M14 6.4l2.15 4.65 5.1.62-3.78 3.52.98 5.05L14 17.75l-4.45 2.49.98-5.05-3.78-3.52 5.1-.62z" fill="#ffffff"/>'),
    side_mission: sq('#e86c2c', '<path d="M12.2 7h3.6v9h-3.6V7zm0 11.2h3.6V21h-3.6v-2.8z" fill="#ffffff"/>'),
    portal: sq('#b68cff', '<circle cx="14" cy="14" r="6.5" fill="none" stroke="#10141a" stroke-width="2.2"/><circle cx="14" cy="14" r="2.6" fill="#10141a"/>'),
    contact: sq('#7fb2ff', '<circle cx="14" cy="10.5" r="3.2" fill="#10141a"/><path d="M8.5 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5z" fill="#10141a"/>'),
    easter_egg: raw('<path d="M14 3.5c-4.4 0-7.6 6.2-7.6 11.8 0 5.1 3.3 9.2 7.6 9.2s7.6-4.1 7.6-9.2C21.6 9.7 18.4 3.5 14 3.5z" fill="#f2f4f8" stroke="#080a0f" stroke-width="2.2"/><path d="M7.8 14.2l3.1-2.2 3.1 2.2 3.1-2.2 3.1 2.2M8.4 18.4l2.8-1.8 2.8 1.8 2.8-1.8 2.8 1.8" fill="none" stroke="#181c24" stroke-width="1.6"/>'),

    // ROBBERIES
    smash_grab: circ('#4fd175', '<circle cx="14" cy="15.5" r="5" fill="none" stroke="#10141a" stroke-width="2.2"/><path d="M11 8.8h6l1.4 2.2-4.4 2.2-4.4-2.2L11 8.8z" fill="#10141a"/>'),
    atm: sq('#e9edf5', '<rect x="6" y="7" width="9" height="11" rx="1.5" fill="none" stroke="#10141a" stroke-width="2"/><path d="M9 10h3M9 13h3M15.5 13.5l5 2.5v4.5h-5.5v-3.5" fill="#10141a"/>'),
    payday: circ('#6ee38b', '<path d="M14 7.5v8M11.5 10c0-1.1 1.1-1.8 2.5-1.8s2.5.7 2.5 1.8-1.1 1.6-2.5 1.9c-1.4.3-2.5.8-2.5 1.9s1.1 1.8 2.5 1.8 2.5-.7 2.5-1.8" fill="none" stroke="#10141a" stroke-width="1.8" stroke-linecap="round"/><path d="M7.5 18.5h13v2.2h-13z" fill="#10141a"/>'),
    bank: circ('#68de86', '<path d="M14 7l-6.8 3.6v1.6h13.6v-1.6L14 7zm-4.8 6.4v4.6h2v-4.6h-2zm3.8 0v4.6h2v-4.6h-2zm3.8 0v4.6h2v-4.6h-2zM7 19.2V21h14v-1.8H7z" fill="#10141a"/>'),
    big_bank: circ('#33c963', '<path d="M14 6.5L6.5 10.2v1.6h15v-1.6L14 6.5zM8 13v5.2h1.8V13H8zm3.3 0v5.2h1.8V13h-1.8zm3.6 0v5.2h1.8V13h-1.8zm3.3 0v5.2H20V13h-1.8zM6.5 19.4v2h15v-2h-15z" fill="#10141a"/>'),
    gang_operation: circ('#f5b938', '<path d="M14 7.4c-3.6 0-6.2 2.4-6.2 5.6 0 2 1.1 3.7 2.7 4.6v2.2h7v-2.2c1.6-.9 2.7-2.6 2.7-4.6 0-3.2-2.6-5.6-6.2-5.6z" fill="#101217"/><circle cx="11.6" cy="13.2" r="1.5" fill="#f5b938"/><circle cx="16.4" cy="13.2" r="1.5" fill="#f5b938"/>'),
    kitty_lab: circ('#d6ff6a', '<path d="M11.5 7.5h5v1.6h-1v2.6l3.7 6.3c.5.9-.1 2-1.2 2H10c-1.1 0-1.7-1.1-1.2-2l3.7-6.3V9.1h-1V7.5z" fill="#10141a"/><path d="M10.8 16.5h6.4l1 1.7H9.8l1-1.7z" fill="#d6ff6a"/>'),
    effigy: circ('#a3d977', '<path d="M14 6.5l5.2 6h-2.5l3 4.8h-4.4v3.2h-2.6v-3.2H8.3l3-4.8H8.8L14 6.5z" fill="#10141a"/>'),
    fence: sq('#98e8ad', '<path d="M6.5 11.5h15v9h-15zM7.5 8h13l1.5 3.5h-16z" fill="#10141a"/><rect x="11.5" y="14.5" width="5" height="6" fill="#98e8ad"/>'),
    safe: sq('#eef2f8', '<rect x="6.5" y="6.5" width="15" height="15" rx="2" fill="none" stroke="#10141a" stroke-width="2"/><circle cx="14" cy="14" r="3.4" fill="none" stroke="#10141a" stroke-width="2"/><circle cx="14" cy="14" r="1.1" fill="#10141a"/>'),

    // ACTIVITIES
    hunting: circ('#f5b938', '<circle cx="14" cy="14" r="6" fill="none" stroke="#10141a" stroke-width="2"/><path d="M14 5.5v3.5M14 19v3.5M5.5 14H9M19 14h3.5" stroke="#10141a" stroke-width="2"/><circle cx="14" cy="14" r="2.2" fill="#10141a"/>'),
    gang_compound: circ('#b47cff', '<text x="14" y="18" text-anchor="middle" font-size="12" font-weight="900" fill="#10141a" font-family="Arial">W</text>'),
    fishing: raw('<path d="M23 14c-2.8-3.8-7.4-5.4-11.8-3.5L6.5 7.8v12.4l4.7-2.7c4.4 1.9 9 .3 11.8-3.5z" fill="#7c9bff" stroke="#080a0f" stroke-width="2.1" stroke-linejoin="round"/><circle cx="18.2" cy="13.2" r="1.3" fill="#080a0f"/>'),
    golf: sq('#7c92e8', '<path d="M11 20.5V7l8.5 3.5L11 14" fill="#101217" stroke="#101217" stroke-width="1.6" stroke-linejoin="round"/><ellipse cx="11.5" cy="20.5" rx="4.2" ry="1.4" fill="#101217"/>'),
    hoops: raw('<rect x="5" y="5" width="18" height="10" rx="2" fill="#f2f4f8" stroke="#080a0f" stroke-width="2"/><path d="M10.5 15h7l-1.3 7.5h-4.4L10.5 15z" fill="#f2f4f8" stroke="#080a0f" stroke-width="1.8"/>'),
    pool: circ('#f4f6fa', '<circle cx="14" cy="14" r="6.5" fill="#10141a"/><text x="14" y="17.5" text-anchor="middle" font-size="10" font-weight="900" fill="#ffffff" font-family="Arial">8</text>'),
    race: sq('#7c92e8', '<rect x="7" y="7" width="4.5" height="4.5" fill="#10141a"/><rect x="16" y="7" width="4.5" height="4.5" fill="#10141a"/><rect x="11.5" y="11.5" width="4.5" height="4.5" fill="#10141a"/><rect x="7" y="16" width="4.5" height="4.5" fill="#10141a"/><rect x="16" y="16" width="4.5" height="4.5" fill="#10141a"/>'),
    shooting: sq('#7c92e8', '<circle cx="14" cy="14" r="6.2" fill="none" stroke="#10141a" stroke-width="2"/><circle cx="14" cy="14" r="2.2" fill="#10141a"/><path d="M14 5.5v3M14 19.5v3M5.5 14h3M19.5 14h3" stroke="#10141a" stroke-width="2"/>'),
    arcade: raw('<rect x="5" y="16" width="18" height="7" rx="2" fill="#f2f4f8" stroke="#080a0f" stroke-width="2"/><path d="M14 16V9" stroke="#080a0f" stroke-width="3"/><circle cx="14" cy="8" r="3.6" fill="#f2f4f8" stroke="#080a0f" stroke-width="2"/>'),
    drone: sq('#7c92e8', '<path d="M8.5 8.5l11 11M19.5 8.5l-11 11" stroke="#10141a" stroke-width="2.2"/><circle cx="8.5" cy="8.5" r="2.3" fill="#10141a"/><circle cx="19.5" cy="8.5" r="2.3" fill="#10141a"/><circle cx="8.5" cy="19.5" r="2.3" fill="#10141a"/><circle cx="19.5" cy="19.5" r="2.3" fill="#10141a"/>'),
    gym: sq('#7c92e8', '<path d="M7 10.5v7M21 10.5v7M9.5 9v10M18.5 9v10M9.5 14h9" stroke="#10141a" stroke-width="2.4" stroke-linecap="round"/>'),
    nightclub: sq('#7c92e8', '<circle cx="14" cy="14" r="7" fill="#10141a"/><circle cx="14" cy="14" r="2.2" fill="#7c92e8"/>'),
    meditation: sq('#7c92e8', '<circle cx="14" cy="9" r="2.3" fill="#10141a"/><path d="M14 12.2c-3.2 0-5.8 3.2-6.2 6.8h12.4c-.4-3.6-3-6.8-6.2-6.8z" fill="#10141a"/>'),
    activity: sq('#7c92e8', '<circle cx="14" cy="14" r="5.5" fill="#10141a"/>'),

    // STUNTS
    stunt_jump: raw('<path d="M4.5 21.5L23.5 8.5v13h-19z" fill="#ffffff" stroke="#080a0f" stroke-width="2.2" stroke-linejoin="round"/>'),
    under_bridge: raw('<path d="M4 9h20v11h-4v-5a6 6 0 00-12 0v5H4V9z" fill="#ffffff" stroke="#080a0f" stroke-width="2"/><path d="M14 14l4 4.5-4 1.5-4-1.5L14 14z" fill="#ffffff" stroke="#080a0f" stroke-width="1.6"/>'),
    knife_flight: raw('<path d="M14 3.5l2.6 8.5 6.4 2.5-6.4 2.2-1 6.8-1.6-3.2-1.6 3.2-1-6.8-6.4-2.2 6.4-2.5L14 3.5z" fill="#ffffff" stroke="#080a0f" stroke-width="2" stroke-linejoin="round"/>'),
    base_jump: raw('<path d="M6 12.5a8 8 0 0116 0H6z" fill="#ffffff" stroke="#080a0f" stroke-width="2"/><path d="M8 12.5l6 6.5 6-6.5M14 19v5.5" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/><circle cx="14" cy="18.2" r="2" fill="#ffffff" stroke="#080a0f" stroke-width="1.4"/>'),

    // COLLECTIBLES
    waink_landmark: petalStar('#e6ebf5'),
    waink_sculpture: petalStar('#b47cff'),
    waink_curiosity: petalStar('#49c6ff'),
    book_swap: raw('<path d="M4.5 7.5h8.2c1.2 0 1.3.8 1.3 1.5v12.5c0-.8-.8-1.4-2-1.4H4.5V7.5zm19 0h-8.2c-1.2 0-1.3.8-1.3 1.5v12.5c0-.8.8-1.4 2-1.4h7.5V7.5z" fill="#f0f3f8" stroke="#080a0f" stroke-width="2" stroke-linejoin="round"/>'),
    magazine: raw('<path d="M4.5 7.5h8.2c1.2 0 1.3.8 1.3 1.5v12.5c0-.8-.8-1.4-2-1.4H4.5V7.5zm19 0h-8.2c-1.2 0-1.3.8-1.3 1.5v12.5c0-.8.8-1.4 2-1.4h7.5V7.5z" fill="#b47cff" stroke="#080a0f" stroke-width="2" stroke-linejoin="round"/>'),
    playlist: raw('<path d="M13 6v12.2a3.4 3.4 0 11-2-3.1V6h9v3.6h-7z" fill="#ffffff" stroke="#080a0f" stroke-width="2" stroke-linejoin="round"/>'),
    mural: raw('<rect x="4" y="8" width="20" height="14" rx="2.5" fill="#ffffff" stroke="#080a0f" stroke-width="2"/><path d="M9.5 8l1.6-2.8h5.8L18.5 8" fill="#ffffff" stroke="#080a0f" stroke-width="2"/><circle cx="14" cy="15" r="3.6" fill="#10141a"/>'),
    meteorite: raw('<path d="M11 5.5l8.5 1.8 4.2 6.8-3.6 7.8-9.8 1.2-5.6-6.2 2.2-8.2z" fill="#f5c63d" stroke="#080a0f" stroke-width="2.1" stroke-linejoin="round"/>'),
    flamingo: raw('<path d="M15.5 4.2c-2.2 0-3.4 1.5-3.4 3.4 0 1.4.8 2.4 1.4 3.3-2.6.5-4.7 2.2-5.2 4.6-.3 1.6.8 3.2 2.9 3.6l1.7.3v5.4h2.2v-5.2l1.8-.3c2.5-.5 4.2-2.2 4.2-4.4 0-2.1-1.5-3.7-3.9-4.1-.5-.9-1.1-1.7-1.1-2.6 0-.8.5-1.4 1.3-1.4.8 0 1.2.6 1.4 1.3l2.1-.6c-.4-2-1.8-3.3-3.4-3.3z" fill="#ff4fa3" stroke="#080a0f" stroke-width="2" stroke-linejoin="round"/>'),
    street_art: circ('#eef2f8', '<path d="M6 12h16M6 16h16M14 5.5v17" stroke="#10141a" stroke-width="1.8"/>'),
    kenton: raw('<rect x="4" y="8" width="20" height="14" rx="2.5" fill="#b47cff" stroke="#080a0f" stroke-width="2.1"/><path d="M4 13h20" stroke="#080a0f" stroke-width="2"/><rect x="11.5" y="10.8" width="5" height="4.4" rx="1" fill="#ffffff" stroke="#080a0f" stroke-width="1.5"/>'),
    underwater: raw('<circle cx="12.5" cy="12.5" r="6.8" fill="#182233" stroke="#ffffff" stroke-width="2.4"/><path d="M17.5 17.5l6 6" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>'),
    watch: raw('<rect x="10.5" y="3.5" width="7" height="21" rx="1.8" fill="#eef2f8" stroke="#080a0f" stroke-width="2"/><circle cx="14" cy="14" r="6.2" fill="#ffffff" stroke="#080a0f" stroke-width="2"/><path d="M14 10.5V14l2.4 1.6" stroke="#10141a" stroke-width="1.8" stroke-linecap="round"/>'),
    loot_box: raw('<rect x="4" y="7" width="20" height="15" rx="2.5" fill="#f7cf47" stroke="#080a0f" stroke-width="2.2"/><path d="M4 12.2h20" stroke="#080a0f" stroke-width="2"/><rect x="11.5" y="10.4" width="5" height="3.8" rx="0.8" fill="#10141a"/>'),
    scoop: raw('<path d="M5 9h18v7.5a5.5 5.5 0 01-5.5 5.5h-7A5.5 5.5 0 015 16.5V9z" fill="#f7cf47" stroke="#080a0f" stroke-width="2.2"/><path d="M10.5 9v6.5h12.5" fill="none" stroke="#080a0f" stroke-width="1.8"/>'),
    style_mag: raw('<path d="M14 6.5a2.2 2.2 0 112 2.8c0 1-2 1.4-2 2.7l9.5 6.8H4.5L14 12" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),

    // COLLECTIBLE CARDS
    card: raw('<rect x="6" y="7.5" width="11.5" height="15" rx="2" transform="rotate(-10 11 15)" fill="#f5c63d" stroke="#080a0f" stroke-width="2"/><rect x="10.5" y="5.5" width="11.5" height="15" rx="2" transform="rotate(8 16 13)" fill="#ffd859" stroke="#080a0f" stroke-width="2"/>'),

    // VEHICLES
    standout_car: raw('<path d="M7.2 11.2L9.5 7.4h9l2.3 3.8 2.4.8c.9.3 1.4 1.1 1.4 2v4.6h-2.3a2.6 2.6 0 01-5.1 0h-6.4a2.6 2.6 0 01-5.1 0H3.4V14c0-.9.5-1.7 1.4-2l2.4-.8z" fill="#f7c948" stroke="#080a0f" stroke-width="2.1" stroke-linejoin="round"/><path d="M10.4 9.2h7.2l1.3 2.2H9.1l1.3-2.2z" fill="#181c24"/>'),
    randy_car: circ('#f5c63d', '<path d="M8 13l1.6-3h8.8L20 13v4.5h-1.8v-1.2H9.8v1.2H8V13z" fill="#10141a"/>'),
    moses_car: circ('#b47cff', '<path d="M8 13l1.6-3h8.8L20 13v4.5h-1.8v-1.2H9.8v1.2H8V13z" fill="#10141a"/>'),
    wyman_car: raw('<path d="M7.2 11.2L9.5 7.4h9l2.3 3.8 2.4.8c.9.3 1.4 1.1 1.4 2v4.6h-2.3a2.6 2.6 0 01-5.1 0h-6.4a2.6 2.6 0 01-5.1 0H3.4V14c0-.9.5-1.7 1.4-2l2.4-.8z" fill="#c792ff" stroke="#080a0f" stroke-width="2.1" stroke-linejoin="round"/><path d="M10.4 9.2h7.2l1.3 2.2H9.1l1.3-2.2z" fill="#181c24"/>'),
    helipad: circ('#eef2f8', '<path d="M9.6 8.2h2.8v4.5h3.2V8.2h2.8v11.6h-2.8v-4.6h-3.2v4.6H9.6V8.2z" fill="#10141a"/>'),
    airport: sq('#dfe8f5', '<path d="M14 6l2.2 6.2 5.8 2.2v2.2l-5.8-1.2v4l2 1.6v1.6l-4.2-1-4.2 1V21l2-1.6v-4L6 16.6v-2.2l5.8-2.2L14 6z" fill="#10141a"/>'),
    v_spawn: sq('#9aa8be', '<path d="M7.5 13.2l1.8-3.2h9.4l1.8 3.2v5.3h-2v-1.4h-9v1.4h-2v-5.3z" fill="#10141a"/>'),
    footwear: sq('#f0c8c0', '<path d="M6.5 16.5l3-4.5 2.5 2.5 5 1c2 .4 3.5 1.3 3.5 2.8v1.2h-14v-3z" fill="#10141a"/>'),
    hidden_pkg: raw('<rect x="5" y="7" width="18" height="14" rx="2.5" fill="#e59a45" stroke="#080a0f" stroke-width="2.1"/><path d="M5 12h18M14 7v14" stroke="#080a0f" stroke-width="1.8"/>'),
    clothing_pickup: sq('#c8a2ff', '<path d="M9.5 7.5L6 10.5l2.2 2.5 1.8-1.4v9h8v-9l1.8 1.4 2.2-2.5-3.5-3h-2.5a2 2 0 01-4 0H9.5z" fill="#10141a"/>'),
    bottle: raw('<path d="M12 5h4v4l2.5 3.5V22h-9v-9.5L12 9V5z" fill="#49c6ff" stroke="#080a0f" stroke-width="2.1"/>'),

    // LOCAL PLACES (orange circular badges matching gta6map.io screenshot)
    marina: circ('#f08a24', '<path d="M14 7v12M10 10.5h8M8 15.5a6 6 0 0012 0" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/><circle cx="14" cy="7.5" r="1.5" fill="#ffffff"/>'),
    cinema: circ('#f08a24', '<rect x="7" y="9" width="14" height="10" rx="1.8" fill="#ffffff"/><path d="M7 11.5h14" stroke="#f08a24" stroke-width="1.6"/>'),
    city_town: circ('#f08a24', '<path d="M7.5 20V11h4v9h-4zm4.5 0V7.5h4.5V20H12zm5 0v-6.5h3.5V20H17z" fill="#ffffff"/>'),
    fire_station: circ('#f08a24', '<path d="M14 6.5c2.8 3.2 4.8 5.6 4.8 8.7a4.8 4.8 0 01-9.6 0c0-1.6.7-3.2 1.8-4.7.3 1.4 1.1 2 1.7 2.2-.3-2.2.4-4.2 1.3-6.2z" fill="#ffffff"/>'),
    hospital: circ('#f08a24', '<path d="M11.8 7.5h4.4v4.3h4.3v4.4h-4.3v4.3h-4.4v-4.3H7.5v-4.4h4.3V7.5z" fill="#ffffff"/>'),
    local_landmark: circ('#f08a24', '<path d="M14 6.8l2 5.2 5.2 2-5.2 2-2 5.2-2-5.2-5.2-2 5.2-2z" fill="#ffffff"/>'),
    police_station: circ('#f08a24', '<path d="M14 6.8l6.2 2.4v5.1c0 3.7-2.6 6.4-6.2 7.6-3.6-1.2-6.2-3.9-6.2-7.6V9.2L14 6.8z" fill="#ffffff"/>'),
    mod_shop: sq('#f0c8c0', '<circle cx="14" cy="14" r="6.5" fill="none" stroke="#10141a" stroke-width="2.2" stroke-dasharray="3 2"/><rect x="9.5" y="11.5" width="9" height="5" rx="1.5" fill="#10141a"/>'),
    pay_n_spray: sq('#f0c8c0', '<path d="M10 10h6v4h-3v7h-3v-7H8v-2h2v-2zm8-1l4-2v10l-4-2V9z" fill="#10141a"/>'),
    gas_station: sq('#dfe8f5', '<rect x="8" y="7" width="9" height="14" rx="1.5" fill="#10141a"/><rect x="10" y="9" width="5" height="4" fill="#dfe8f5"/><path d="M17 10h2.2v8.5a1.5 1.5 0 003 0V12l-2-2" fill="none" stroke="#10141a" stroke-width="1.8"/>'),
    car_wash: sq('#dfe8f5', '<path d="M7.5 15h13v4.5h-13zM9.5 11.5h9l1.5 3.5h-12z" fill="#10141a"/><circle cx="10" cy="8.5" r="1.4" fill="#10141a"/><circle cx="14" cy="7.5" r="1.6" fill="#10141a"/><circle cx="18" cy="8.5" r="1.4" fill="#10141a"/>'),
    ev_charger: sq('#dfe8f5', '<path d="M13 6.5L8 15h4.5l-1 6.5L18.5 12h-4.5l1-5.5z" fill="#10141a"/>'),
    bus_stop: sq('#eef2f8', '<rect x="7" y="7" width="14" height="12.5" rx="2" fill="#10141a"/><rect x="9" y="9" width="10" height="5" fill="#eef2f8"/><circle cx="10" cy="16.5" r="1.2" fill="#eef2f8"/><circle cx="18" cy="16.5" r="1.2" fill="#eef2f8"/>'),
    train: sq('#dfe8f5', '<rect x="8" y="6.5" width="12" height="13" rx="3" fill="#10141a"/><rect x="10" y="8.5" width="8" height="4.5" fill="#dfe8f5"/><path d="M9 21l2-2h6l2 2" stroke="#10141a" stroke-width="1.8"/>'),
    ferry: sq('#dfe8f5', '<path d="M6 16l2.5 4.5h11L22 16H6zm4-6h8v5h-8v-5zm2-3h4v3h-4V7z" fill="#10141a"/>'),
    rental: sq('#dfe8f5', '<circle cx="11" cy="14" r="3.5" fill="none" stroke="#10141a" stroke-width="2"/><path d="M14.5 14h7M19 14v2.8M21 14v2" stroke="#10141a" stroke-width="2" stroke-linecap="round"/>'),

    // WEAPONS
    unique_weapon: raw('<path d="M4 9.5h20v4.4h-7.4l-1.3 2.5h-3.1l-.9 5.3H7l1.4-7.8H4V9.5z" fill="#f7c948" stroke="#080a0f" stroke-width="2.2" stroke-linejoin="round"/>'),
    weapon_pickup: raw('<path d="M4 9.5h20v4.4h-7.4l-1.3 2.5h-3.1l-.9 5.3H7l1.4-7.8H4V9.5z" fill="#f2f5fa" stroke="#080a0f" stroke-width="2.2" stroke-linejoin="round"/>'),
    armor: raw('<path d="M9 6h10l3 4v4l-2 1v7H8v-7l-2-1v-4l3-4z" fill="#49c6ff" stroke="#080a0f" stroke-width="2.1" stroke-linejoin="round"/>'),
    weapon: sq('#f0c8c0', '<path d="M6 10.5h16v3.8h-6.2l-1 2h-2.5l-.8 4.4H8.2l1.2-6.4H6v-3.8z" fill="#10141a"/>'),
    car_meet: sq('#7c92e8', '<path d="M7 14l2-3.5h10L21 14v4.5h-2v-1.2H9v1.2H7V14z" fill="#10141a"/>'),
    dealership: sq('#dfe8f5', '<path d="M6.5 12h15v8.5h-15V12zm1-4h13l1.5 4h-16L7.5 8z" fill="#10141a"/><rect x="10" y="14.5" width="8" height="3.5" fill="#dfe8f5"/>'),
    parking: circ('#f08a24', '<text x="14" y="18.5" text-anchor="middle" font-size="13" font-weight="900" fill="#ffffff" font-family="Arial">P</text>'),

    // STYLE
    clothes: sq('#f0c8c0', '<path d="M9.5 7.5L6 10.5l2.2 2.5 1.8-1.4v9h8v-9l1.8 1.4 2.2-2.5-3.5-3h-2.5a2 2 0 01-4 0H9.5z" fill="#10141a"/>'),
    hair: sq('#f0c8c0', '<circle cx="10" cy="18.5" r="2.5" fill="none" stroke="#10141a" stroke-width="2"/><circle cx="18" cy="18.5" r="2.5" fill="none" stroke="#10141a" stroke-width="2"/><path d="M11.5 16.5L18 8M16.5 16.5L10 8" stroke="#10141a" stroke-width="2" stroke-linecap="round"/>'),
    tattoo: sq('#f0c8c0', '<path d="M14 20.5s-6.5-4.1-6.5-8.5a3.7 3.7 0 016.5-2.4A3.7 3.7 0 0120.5 12c0 4.4-6.5 8.5-6.5 8.5z" fill="#10141a"/>'),
    electronics: sq('#f0c8c0', '<path d="M7.5 15v-1a6.5 6.5 0 0113 0v1" fill="none" stroke="#10141a" stroke-width="2.2"/><rect x="6.5" y="14.5" width="3.5" height="6" rx="1.5" fill="#10141a"/><rect x="18" y="14.5" width="3.5" height="6" rx="1.5" fill="#10141a"/>'),

    // FOOD & DRINK
    convenience: sq('#dfe8f5', '<path d="M7 11.5h14l-1.5 8.5h-11L7 11.5zm3-1.5l2-3.5m6 3.5l-2-3.5" fill="none" stroke="#10141a" stroke-width="2" stroke-linejoin="round"/>'),
    fast_food: sq('#dfe8f5', '<path d="M7 13a7 4.5 0 0114 0H7zm0 2.5h14v2H7zm1 3.5h12a2 2 0 01-2 2h-8a2 2 0 01-2-2z" fill="#10141a"/>'),
    cafe: sq('#dfe8f5', '<path d="M9.5 7v14M7.5 7v5h4V7M17.5 7v14M17.5 7c2.2 0 3 2 3 4.5s-.8 3.5-3 3.5" fill="none" stroke="#10141a" stroke-width="2" stroke-linecap="round"/>'),
    liquor: sq('#dfe8f5', '<path d="M12 6.5h4v3l2 2.5v8.5h-8V12l2-2.5v-3z" fill="#10141a"/>'),
    bar: sq('#dfe8f5', '<path d="M7.5 8h13l-5.6 6.4V20h3v1.6h-7.8V20h3v-5.6L7.5 8z" fill="#10141a"/>'),
    street_food: sq('#dfe8f5', '<rect x="6.5" y="9" width="15" height="9.5" rx="1.8" fill="#10141a"/><rect x="8.5" y="11" width="11" height="4" fill="#dfe8f5"/><circle cx="10" cy="20" r="1.6" fill="#10141a"/><circle cx="18" cy="20" r="1.6" fill="#10141a"/>'),

    // Fallbacks
    landmark: petalStar('#e6ebf5'),
    business: sq('#f0c8c0', '<path d="M8 11h12l1 9.5H7L8 11zm3-1a3 3 0 016 0" fill="none" stroke="#10141a" stroke-width="2"/>'),
    collectible: raw('<rect x="4" y="7" width="20" height="15" rx="2.5" fill="#f7cf47" stroke="#080a0f" stroke-width="2.2"/><path d="M4 12.2h20" stroke="#080a0f" stroke-width="2"/>'),
    robbery: circ('#68de86', '<path d="M14 7l-6.8 3.6v1.6h13.6v-1.6L14 7zM7 19.2V21h14v-1.8H7z" fill="#10141a"/>'),
    vehicle: raw('<path d="M7.2 11.2L9.5 7.4h9l2.3 3.8 2.4.8c.9.3 1.4 1.1 1.4 2v4.6H3.4V14c0-.9.5-1.7 1.4-2l2.4-.8z" fill="#f7c948" stroke="#080a0f" stroke-width="2.1"/>'),
    stunt: raw('<path d="M4.5 21.5L23.5 8.5v13h-19z" fill="#ffffff" stroke="#080a0f" stroke-width="2.2"/>'),
  };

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
