'use strict';
// Inert PE32+ header for resolver tests; never executed.
module.exports=function runner(){
  const b=Buffer.alloc(1024);
  b.write('MZ'); b.writeUInt32LE(128,60); b.write('PE\0\0',128);
  b.writeUInt16LE(0x8664,132); b.writeUInt16LE(1,134);
  b.writeUInt16LE(240,148); b.writeUInt16LE(0x202,150); b.writeUInt16LE(0x20b,152);
  b.write('.rdata',392); b.write('LARP_MODS_DIR\0LARP_NO_MODS\0',512);
  return b;
};
