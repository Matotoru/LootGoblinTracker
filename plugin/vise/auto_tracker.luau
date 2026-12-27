-- GTA VI (1.0.2.1 Scarlett / VODKA) 100% Auto-Tracker — VISE v0.4.0 Luau Plugin
--
-- Hot-reloadable telemetry & collectible progress forwarder.
-- Drop into <runner>/scripts/auto_tracker.luau.
--
-- Telemetry JSON schema (written to vise.storage["telemetry_json"] & emitted via
-- vise.events "auto_tracker:telemetry" every 150 ms):
--   {"type":"telemetry","ts":<ms>,"pos":{"x":<f>,"y":<f>,"z":<f>},"heading_rad":<f>,"in_vehicle":<bool>,"zone_hash":"0x..."}
--
-- Exact, positive per-item status events (written to vise.storage["last_progress_json"] & emitted
-- via vise.events "auto_tracker:progress_update"):
--   {"type":"progress_update","ts":<ms>,"source":"runtime_hook","native_id":"0x...","item_hash":"0x...","category":"...","pos":{"x":<f>,"y":<f>,"z":<f>},"zone_hash":"0x..."}
--
-- Controls:
--   F10 : Force immediate telemetry; collectible sweeps stay bounded

local TELEMETRY_INTERVAL_S = 0.15
local COLLECTABLE_POLL_INTERVAL_S = 0.15
local COLLECTABLE_BATCH_SIZE = 32
local COLLECTABLE_MAX_EMITS = 8
local COLLECTABLE_RESYNC_MS = 30000
local COLLECTABLE_RETRY_MS = 1500

-- VISE profile 1.0.2.1: same handler as the SDK's Hash -> int32 signature.
local COLLECTABLE_GET_NUM_FOUND_ID = "0xB2C37E9607C2C225"

-- BEGIN GENERATED COLLECTIBLE REGISTRY
-- Exact keys from plugin/cpp/collectible_hashes.h, in the same order.
-- Keep synchronized; plugin/vise/test_exact_poll.py validates parity.
local WATCHED_ITEMS = {
    0xFDE58FF0, 0x2A396897, 0x17F3440B, 0x961AC05C, 0x44831D2E, 0x7548FEB9, 0x62F65A14, 0xF62D8090, 0x0804243D, 0x48AA2474,
    0x3B3D099A, 0xA4FD5D19, 0xD5743E02, 0x803F939E, 0xB2057729, 0x33E67AE1, 0x25D2DEBA, 0x1004B31E, 0x00A61461, 0xC9E48F43,
    0xD2C2A0FF, 0x9D43B602, 0xF8136BA0, 0x0C7D9474, 0x673F49F6, 0x31DD5F33, 0x3AB370DF, 0x5403237E, 0xA62A47CB, 0x3188DD62,
    0x3B3BF0C8, 0x21CFBDF8, 0x6B2B50AE, 0x25D64605, 0x0F801959, 0x5AC72FE6, 0xA414C280, 0x7B43F0DF, 0x489B8B8F, 0x84228624,
    0x92ED23B9, 0xA8B04F3F, 0xB3526483, 0xCB6A14B2, 0xD928B02F, 0xEFE5DDA9, 0xFE7B7AD4, 0xB7FB6DA1, 0xA5C0C92C, 0x2A6BD15C,
    0x5EE33A4A, 0x86E10A45, 0xADAF57E1, 0x6343430A, 0x981CACBC, 0xB450E52C, 0xA8F9CE7E, 0x9F373AF9, 0x853D0705, 0xAAA1DE4A,
    0xAD5EE3C4, 0x3F1B873F, 0x513DAB83, 0xCD0FA329, 0xDED946BC, 0xF1966C36, 0x83160F33, 0x13CB309F, 0x2580D40A, 0xB47A70DB,
    0xA22A4C3B, 0x11D42BD1, 0xFE0B043F, 0x6C4760BA, 0x5A793D1E, 0xD67E3526, 0xC4AF9189, 0x3561F2EC, 0x2331CE8C, 0x7F9FF867,
    0x11849C32, 0x1742A7AE, 0x2910CB4A, 0xBCCD72C1, 0x4E9E1664, 0x61613BEA, 0x732BDF7F, 0xEDF5D511, 0x00E3FAED, 0x1C6AB0DE,
    0x2EB05569, 0xB08D5921, 0xC2DDFDC2, 0x53BF9F87, 0x656FC2E7, 0xA2793D01, 0xB44B60A5, 0x45280260, 0x58DF29CE, 0xB96088DD,
    0xC71BA453, 0xD5D541C6, 0x73CC7DAE, 0x02681AEB, 0x10253665, 0x1EEAD3F0, 0x40DA97CF, 0x4B43ACA1, 0x590E4836, 0xD8714A9E,
    0x42399E2D, 0xB096FAE6, 0x64CC6F26, 0x5E4079BB, 0xCC5A1921, 0xD2AB4B7D, 0x252DBD4A, 0xD45BEFC0, 0x7E29435C, 0x6FC2A68F,
    0x56EEF4FC, 0xD714D371, 0x36FEB758, 0xAFFE2629, 0xBF56C4DA, 0xCD956157, 0x864B4F90, 0x8A64DD37, 0xD0A6E9BA, 0x6DD6A0E7,
    0xF5C1978A, 0x9E80E83E, 0xB21B017B, 0x6B80F790, 0x078F29E6, 0x8C4CD115, 0xE6152744, 0x8A714F9E, 0x02F23F4E, 0x93157DE2,
    0xB3E6BE40, 0x97100817, 0x8D074BF7, 0x7EACAF42, 0xF0FD928E, 0x02DD364D, 0xA3A176FB, 0x8ECE4D55, 0xA5C5FB48, 0x97F45FA5,
    0x4197CD65, 0x98C07A4D, 0x5CBC813E, 0xEF3C2507, 0x0009C6A2, 0x1A2902F8, 0x0BEE667F, 0x2BDD2500, 0xFA294195, 0x60B10DC7,
    0x638EB5AE, 0xB628E09D, 0xE601BCF6, 0xB4B2DFF1, 0xCCEF0D09, 0x92731DAE, 0xAB2B4BB6, 0xD25531A5, 0xF94A7C2F, 0x8C642808,
    0x7F828E45, 0xAE2AA807, 0x1171ED74, 0x02344EF9, 0x87726183, 0x47CEE11D, 0x702FB0BE, 0x9EA614D6, 0x9E2A12BE, 0x22D364AB,
    0x04E627C9, 0x74E00F3F, 0x04BAAA49, 0xF6F00EB4, 0x59A050E7, 0xD1F84285, 0xE5B269F9, 0x8EE11DCC, 0xC851A3C4, 0xDBD5CBAC,
    0x05C51C66, 0xB80C01D9, 0xA3B0DEE7, 0x8645A50D, 0x72DA1C61, 0x33081DAA, 0xC8CD460A, 0x3EDCB32F, 0xF3499012, 0x594D5CF4,
    0x4F40C58F, 0x80E42A35, 0x6309744C, 0xAD420988, 0xEEEE5F12, 0x9DAFC466, 0x4DF7A3D7, 0xF7E57684, 0xD91B37B4, 0x8FCEAD08,
    0x5DC2C7D1, 0x32ACF092, 0x5F3E5A20, 0xDDCA3B6A, 0x7EE23E8A, 0xDCE0FA4A, 0xCD9ACCB2, 0x8D5B53E4, 0xD7E3EC14, 0x5B067187,
    0xF2D3A443, 0xA26A7A2A, 0x41B6BC5C, 0x8547C289, 0x0F3032B3, 0x96DF6C0B, 0xBD8C382C, 0x848B4533, 0x42523F76, 0x17B2726F,
    0xB7C531AE, 0x285B113C, 0x0DE4DB74, 0x6ADE9D02, 0xFAD3E275, 0x3276D786, 0xBEC6EC7C, 0x6F3DCA03, 0x847849E7, 0xB745DC86,
    0xEE94206D, 0x76CC2FCF, 0x00F01FA2, 0x02D39699, 0x0343C784, 0x048D7BE0, 0x049E23A3, 0x050C218C, 0x06C445B2, 0x077E70F7,
    0x08C8F7C2, 0x08FB3D65, 0x092176F0, 0x0A211716, 0x0AE56874, 0x0B5E4E80, 0x0C8425D7, 0x0D803AB7, 0x0DA43565, 0x0DB76332,
    0x0DE8779B, 0x0EC8CC84, 0x0F292365, 0x0F489D54, 0x1012F014, 0x10154655, 0x106D0E1A, 0x109D60E4, 0x10F2C7C7, 0x133604F0,
    0x137B77D0, 0x13947C0A, 0x1400EF20, 0x1448D99E, 0x14BD4F01, 0x14CE6F2D, 0x1510A096, 0x153B7D71, 0x154AB3DF, 0x15B41CD5,
    0x15DD4BCB, 0x165485F2, 0x16D5AF68, 0x176224AC, 0x189E765A, 0x18C5DF20, 0x1901834A, 0x192E1DD8, 0x19D57817, 0x1A078DA5,
    0x1B8ABA5C, 0x1BE6CE57, 0x1D4206B7, 0x1D782BEA, 0x1DB04E77, 0x1EF84BE7, 0x1F241309, 0x1F9EFE8F, 0x20440A6A, 0x20736295,
    0x21224C7F, 0x220E9418, 0x22364108, 0x232A8D5D, 0x23BE296F, 0x24D59D1C, 0x24DE9824, 0x263F5855, 0x2643E352, 0x2703387E,
    0x2A1F8754, 0x2A4DE7B5, 0x2A7AD729, 0x2B088CFB, 0x2B282F5D, 0x2BF4AF29, 0x2D2FAE79, 0x2DF1F57B, 0x2E054E23, 0x2E092BA0,
    0x2E58CAD9, 0x2E5DF19D, 0x2E76183B, 0x2EA8A406, 0x2EA8BE21, 0x2F888F16, 0x2F98BA8E, 0x2FA55A7C, 0x2FDD616B, 0x2FEDA9F6,
    0x2FF95C91, 0x2FFC0D8F, 0x303B5DB5, 0x30545CFB, 0x305EA4A2, 0x30996AB4, 0x30C0B846, 0x31934269, 0x3271AB33, 0x32E13752,
    0x32F3CD36, 0x331A3317, 0x33E24A63, 0x340F43AE, 0x341CE88D, 0x34DDEAD6, 0x351AE1D5, 0x352AEC78, 0x36E3667A, 0x36E8D5B3,
    0x376EBA26, 0x3828BD3A, 0x386388C3, 0x386B274A, 0x398583C2, 0x39E106D7, 0x39FB6A26, 0x3B6D2154, 0x3CB89CAE, 0x3DACD128,
    0x3DF219A7, 0x3F354D82, 0x3FF90023, 0x3FFCCCCE, 0x4050B116, 0x407D7114, 0x40DCD84C, 0x41AF7863, 0x41D0BDF5, 0x42343AB7,
    0x42EDDFCA, 0x431072A0, 0x435704F8, 0x43B480E2, 0x43F750A4, 0x4405A8D8, 0x4459B221, 0x445F338F, 0x44DAE8B3, 0x453D6953,
    0x455A340E, 0x45C614ED, 0x46288C46, 0x4657C20F, 0x46A57460, 0x46C45C76, 0x470093F0, 0x4850C2F2, 0x48941959, 0x48F7BCD2,
    0x4AC7F0DF, 0x4AF76A4F, 0x4BCCFF6B, 0x4C36FF68, 0x4CB81F91, 0x4CE552CF, 0x4D01E51D, 0x4D3F38A3, 0x4DE89038, 0x4E613E05,
    0x4EE46F64, 0x4F1062AF, 0x4F602F8C, 0x500F931F, 0x50679DCE, 0x508153B4, 0x50CDF5CF, 0x50F1E1AD, 0x5140AD28, 0x514A3436,
    0x514C6370, 0x51F0C6DD, 0x5300B78E, 0x5419BE28, 0x55600F1E, 0x56932E79, 0x571F0C03, 0x579DE0E2, 0x57BFD80F, 0x57D4BF08,
    0x58309DFA, 0x587ACC34, 0x59C57D17, 0x5B41C467, 0x5BB7EC56, 0x5BC358B9, 0x5BE3221A, 0x5BFC8B0A, 0x5C5FF1A6, 0x5C8E41CE,
    0x5D52749E, 0x5DB33C04, 0x5E5BC632, 0x5EAB2610, 0x5ECD5D10, 0x5F09452E, 0x5FA2C633, 0x5FC2E954, 0x603CD250, 0x6107C6D0,
    0x61928FAA, 0x6203180E, 0x620D0C57, 0x627FEB34, 0x62A4557C, 0x62AFCE89, 0x62C191A7, 0x64EF2D07, 0x6594783F, 0x6659D2BF,
    0x66F11953, 0x673EF516, 0x6789B250, 0x67DC8559, 0x6940CA38, 0x69818E68, 0x6A66B4B9, 0x6A80CEAF, 0x6B661EAF, 0x6B6F10F7,
    0x6B9EC648, 0x6BA59690, 0x6C608F07, 0x6C6E29D4, 0x6D5F84E8, 0x6E1772D4, 0x6F06A3DA, 0x6F1CD701, 0x6FC07D27, 0x7020E158,
    0x708DAFF3, 0x70AEA6D9, 0x71EAF1C2, 0x721099CD, 0x72EE9D8F, 0x7324880E, 0x7329B6AD, 0x7341AB52, 0x73D11232, 0x74314490,
    0x7578D8BB, 0x75E96E06, 0x763592F8, 0x776DEA32, 0x77E5E66A, 0x77F0B5CC, 0x7818F724, 0x78922E61, 0x799EE75E, 0x79A860B4,
    0x79C3ABC4, 0x7A2AD505, 0x7BFF2E99, 0x7C92A41B, 0x7D4B1705, 0x7E7C2259, 0x7F0A9519, 0x7FB140E2, 0x800D7C8A, 0x814BDE98,
    0x81C6DA2C, 0x8233CD45, 0x828862BA, 0x82E1FE79, 0x830F3EE3, 0x83C356B6, 0x841CCEB8, 0x855FA773, 0x85EA4553, 0x86B8FB8B,
    0x87046B41, 0x87B4E7F1, 0x88B7B6D9, 0x89826A64, 0x8997D8CE, 0x8A0D4170, 0x8A56E7A3, 0x8B433016, 0x8C307541, 0x8C87E1D5,
    0x8CFFB5BF, 0x8D7539A8, 0x8DFEC2D8, 0x8E68A5D2, 0x905B2DC8, 0x90E341EF, 0x912AD862, 0x91DE8E2A, 0x9243F182, 0x93B99652,
    0x94169672, 0x9780FC9D, 0x97A50BC8, 0x97C73A3B, 0x9878A8D4, 0x995A0D10, 0x9A0D66B5, 0x9A2458BB, 0x9AC312B5, 0x9B7E440B,
    0x9BBD9A9C, 0x9C302718, 0x9C327F87, 0x9D541504, 0x9D8A7381, 0x9DA2089C, 0x9E5DE013, 0x9E8C5F38, 0x9ECC9B92, 0x9F0D8320,
    0x9FEA54AE, 0xA059E3DE, 0xA12D802F, 0xA1397659, 0xA18A53F9, 0xA267245F, 0xA31A4DD7, 0xA36D8C59, 0xA37BF492, 0xA6EEA6BC,
    0xA7EEFDC2, 0xA8870043, 0xA88EB28C, 0xA8F8A6B2, 0xA90E42DC, 0xA9660DE6, 0xA9F8AB84, 0xAAB63B7D, 0xAAF44D24, 0xABDC90AA,
    0xAC419293, 0xAC7088F0, 0xAD78C423, 0xADCF3FC2, 0xAF16BAD8, 0xAF4EDFA8, 0xAFA41321, 0xAFA50449, 0xAFC55DA3, 0xAFD5868D,
    0xB02CC92C, 0xB071FA32, 0xB0EAA998, 0xB1A147EE, 0xB20E375C, 0xB3760039, 0xB3D1BDE1, 0xB4A5D204, 0xB51C2CEF, 0xB5484E80,
    0xB59983A5, 0xB60960ED, 0xB6E7969F, 0xB70F8A81, 0xB7E92849, 0xB95194D0, 0xB994CCEF, 0xBA057C5C, 0xBADD9B00, 0xBAF7745A,
    0xBB862CA0, 0xBC824DFC, 0xBD3486BD, 0xBDB9F6D0, 0xBF3EA6E9, 0xBFB94F95, 0xBFD206FB, 0xBFDB61E1, 0xC0172B83, 0xC0216890,
    0xC12CA6FF, 0xC15610E6, 0xC15AA621, 0xC1B9A927, 0xC2116BB5, 0xC30BE253, 0xC3F6E7A3, 0xC4C45597, 0xC4DDE9B0, 0xC573F8FD,
    0xC6181E1E, 0xC6D35567, 0xC6D47706, 0xC6F36A5E, 0xC7E45D2F, 0xC8D653AE, 0xC8EA9878, 0xC9053093, 0xC9564945, 0xC95E17B4,
    0xC9D2CE29, 0xCA34B660, 0xCA690080, 0xCBBB99AE, 0xCCA8C342, 0xCCE23291, 0xCD135D16, 0xCE29E394, 0xCE5E68E1, 0xCF7537E3,
    0xCFDB45FA, 0xD042A161, 0xD0A624A5, 0xD1C83399, 0xD274F429, 0xD2A4F27F, 0xD3A2F817, 0xD41F1C72, 0xD477AD69, 0xD4FBC37A,
    0xD54D51BD, 0xD5B89747, 0xD5BADC22, 0xD9558BAC, 0xD98CF3C8, 0xDA4EF492, 0xDA632E8F, 0xDACFAE14, 0xDB26CC1D, 0xDC287A59,
    0xDD120C4F, 0xDD3D61EB, 0xDD6228AA, 0xDDB0CB10, 0xDDB90A80, 0xDF3C54C5, 0xDFDFBB20, 0xE02065D5, 0xE08F15A2, 0xE1B971F4,
    0xE1D7E82F, 0xE1E95D20, 0xE23E1294, 0xE24D3DEC, 0xE2E8AD2E, 0xE31BEF60, 0xE33A6D7A, 0xE3F4DF6E, 0xE49629B7, 0xE5EE1416,
    0xE7937D92, 0xE7E860FF, 0xE8031239, 0xEA22B147, 0xEA68DCF2, 0xEABD9406, 0xEBD4F621, 0xEC773775, 0xED13C814, 0xEEA3BCF7,
    0xEEB227A7, 0xEF22A845, 0xEF358D87, 0xEF711B98, 0xEF91F4B2, 0xF0531458, 0xF0A0CE00, 0xF0C56036, 0xF10CC09C, 0xF114C845,
    0xF1D4484B, 0xF2CC2369, 0xF4B78CDD, 0xF4D87BB4, 0xF50A7B2F, 0xF55317AF, 0xF6895F6B, 0xF694607C, 0xF69A5487, 0xF86DA63B,
    0xF8860E6B, 0xF9675D91, 0xF96FDE74, 0xF9FACAB0, 0xFA9DAF56, 0xFABEE403, 0xFB848249, 0xFD33C453, 0xFD41E095, 0xFF358CCB,
    0xFF938ECF, 0xFFF7D795, 0x7BDB3000, 0x6EA9959D, 0xEE851556, 0x5952EAF0, 0x4AE84E1B, 0x35A2238F, 0x836E3F96, 0x8D1452E2,
    0xD67D65B3, 0xACCA10FD, 0xC003B770, 0xD981EA6C, 0x55A4E2B4, 0xE4DB8123, 0xF72925BE, 0x1069583E, 0x6CA610AE, 0x7E5FB421,
    0x9A28EBB3, 0x40D33CA5, 0x67850A08, 0x9547658C, 0x4C035305, 0xE9CB8E97, 0x2C90141F, 0x5E4DF79A, 0x1519E52F, 0x02DB40B2,
    0xF98C2E14, 0x23B7010D, 0x7EFA3792, 0x87644866, 0xECE21364, 0xFF2FB7FF, 0x35F2A584, 0x624AFE34, 0x0737C80B, 0x19B66D08,
    0xED1113BE, 0x020141EB, 0x34482668, 0x26960B04, 0x58DDEF93, 0x4932D03D, 0x7B5FB496, 0x6D99990A, 0x803D3E65, 0x93D66597,
    0x85C9497D, 0x108FE08C, 0x06D9CD20, 0xF54329F3, 0xD949F201, 0xCFA8DEBF, 0xBE363BDA, 0xA266043A, 0xB0BEA0E7, 0xA70F8D89,
    0x8B50560B, 0x3DDD3C2E, 0x536D674E, 0x61AC03CB, 0x7589AB86, 0x8B76D760, 0x9A4674FF, 0xA7FC106A, 0x8300462F, 0x712DA28A,
    0x5C6D790A, 0xD71F6F80, 0xC0FD433C, 0xB2CCA6DB, 0xAC819A45, 0x9E25FD8E, 0x877FD042, 0x79D934F5, 0x8B915871, 0x7DE9BD22,
    0x6B0F976E, 0x380920BE, 0x49E4C475, 0x65A7FBFB, 0x76889DBC, 0x8042B130, 0x9CCCEA44, 0xAC8189B1, 0x1FFE70B5, 0x31A21400,
    0x4EA84E0C, 0x96CBDF5A, 0xA1B1F526, 0xAFEB919D, 0xBDB6AD33, 0xCC3F4A44, 0xDB1167E8, 0xE8F303AB, 0x1E9B6F0F, 0x2CD60B88,
    0x3A442664, 0x574146E2, 0x9CF8524F, 0xB3C27FE3, 0x798B8B76, 0x8E1CB498, 0x58004870, 0x6F8F778E, 0x7937BCE7, 0x552974C7,
    0x42FBD06C, 0x3292AF9A, 0x20600B35, 0xF7D839FA, 0xE82F9AA9, 0x567A773D, 0x44BCD3C2, 0x02A4A9AB, 0x5866552D, 0x751A8E9D,
    0x0CCECCB8, 0xF760A1DC, 0xE8F60507, 0xE3CAFAB1, 0xD5795E0E, 0xE3E1FAE3, 0xD5B05E80, 0xC01A3354, 0xB24D97BB, 0xF4D8229B,
    0x13495F7D, 0x59736BD0, 0xE3AC8044, 0x6B28682F, 0x5D61CCA2, 0x4798A110, 0x39DF059D, 0x2CFDEBDB, 0x1D3B4C56, 0x103F325E,
    0x03F119C2, 0xF4DC7B95, 0x11378613, 0xDD231E2B, 0xB0E1C5A9, 0xF9A7D734, 0x0B71FAC8, 0xA7DA339A, 0x79AC573F, 0x1227A854,
    0x009A853A, 0x2F5562AF, 0xB3C1EB86, 0xA133C66A, 0x4F74A2ED, 0x7CA5FD4F, 0x75E0E07E, 0x40F2F6A3, 0x1B29AB11, 0xDE373129,
    0x308755CC, 0x01E9F88E, 0xD4281D0B, 0x9785A3C7, 0x7B5B708D, 0xFBB8F162, 0xEE0755FF, 0x981CAA2B, 0x8A720ED6, 0x25A44538,
    0x1666A6BD, 0xE1D23D95, 0x33FBE1E7, 0x410B7ADE, 0x32B6DE35, 0xDD543371, 0xCF8A97DE, 0x7810E8E8, 0x5D7EB3C4, 0x143BA13F,
    0x05FC04C0, 0x1740A366, 0x05063356, 0x8BFD8FEF, 0x4B05CAAD, 0x9BC2E95D, 0xB99AE042, 0xF0FAD292, 0x082AEF7E, 0x84C90081,
    0x34C31CDA, 0xDBBB16B1, 0xA31E6F88, 0xA680766C, 0x33E01129, 0x4AEF3F47, 0x5934DBD2, 0x5DC8E4FA, 0xF2FA0F5E, 0x0243ADF1,
    0x0F7D4864, 0xCEE94869, 0x811B2CCE, 0x8B1F40CA, 0x3CF42471, 0x37D31A2F, 0x6A8FFFA8, 0x5545D514, 0x05FEB687, 0x20E5EC55,
    0x0BA8C1DB, 0x2A757BF4, 0xB79A9640, 0xA1A46A84, 0x2EF584F0, 0x763C93B5, 0x9285CC47, 0xD6A2547F, 0xE4D3F0E2, 0xBB229D80,
    0xCB813E3D, 0xF74F96C1, 0x6590F342, 0xBE4324E1, 0x2BBDFFA1, 0xDDC063DB, 0xCF7EC758, 0x8781B75F, 0x713B8AD3, 0xAAE47E24,
    0x94A951AE, 0x2FB6845A, 0x3DF520D7, 0x7FB42458, 0xCDEF40CD, 0xA429ED43, 0x726B09C6, 0xC95BB7A6, 0x16FAD2E3, 0xDDE7E0BE,
    0xBB1C9B28, 0x6B9B7D4B, 0xF9CB19AC, 0x52E74BDF, 0x601A6645, 0x37089422, 0x4546309D, 0x99B8D989, 0xA701F41B, 0xDE1CE250,
    0x8C543EC0, 0x646AEB82, 0x56214EEF, 0xABC97A42, 0x9E1FDEEF, 0x7F37A11F, 0x718105B2, 0xD2C0C830, 0x005B2364, 0xCA713791,
    0xE3AA6A03, 0xA82C7454, 0x9A10D81D, 0xDDEEDFA4, 0x0C0EBBE3, 0xC07924B9, 0xAEAD8122, 0x14F64DB2, 0x45282E15, 0xFB721AAA,
    0x29B57730, 0x79D380EE, 0x8B062353, 0x4A3C21C4, 0x2083CE50, 0x76D8FAFD, 0x3CE7871B, 0xE322538E, 0xF5CC78E2, 0x040D9564,
    0x124031C9, 0x2296512D, 0x514AAE99, 0x500A2C40, 0x2367D2F8, 0x6BEDE407, 0x3FE28BF1, 0x1872BD0E, 0xEA30608A, 0x3753FAD0,
    0x091F1E67, 0x7DC3EC63, 0x6083B1E3, 0x126A958E, 0x2C28C90A, 0x3F5F6F77, 0x480280C1, 0xD5809BBB, 0xE45F3978, 0xF141533C,
    0x0364F783, 0x128F14BB, 0x03D0773E, 0xEEFA4D92, 0xD8442026, 0x7F226DE0, 0x6870407C, 0x5B3FA61B, 0x44E07959, 0xC771FE7E,
    0xB1BBD312, 0x9557C542, 0x4F5B394A, 0x79110CB5, 0xA2B86003, 0xEE637758, 0x8834AAFC, 0xF180FDAF, 0xDDD1D651, 0xD023BAF5,
    0xD0F3BC95, 0x729580E6, 0xA4E46583, 0xD6E3C981, 0x88B4AD24, 0xBB9F12F8, 0xED49F64D, 0x1FBF5B37, 0xCE7C38B2, 0x28876CC3,
    0x12C5413F, 0x33B8920D, 0x660F76BA, 0x370F18BE, 0x6A82FFA5, 0x8AB6400B, 0x3CFE249C, 0x6F588950, 0xA19A6DD3, 0xEA9F7FD8,
    0xD3DE5256, 0x4AF841AC, 0xFCC02539, 0x2E8D88D7, 0x603B6C32, 0x042133BF, 0x55CD571A, 0x2783FA84, 0xF95A1E31, 0x8CDB4535,
    0xA7967AAB, 0x620E6330, 0x7FB69E80, 0x8BC4B69C, 0x9B7455FB, 0xA919F146, 0xC7042D1A, 0xB8548FD7, 0xC49D2868, 0xD2DF44EC,
    0xE144E1B7, 0xCE9BBD75, 0xBD551AE8, 0xAB0DF65A, 0x99745327, 0x8970B320, 0x743F88BE, 0x62AA6594, 0x506CC119, 0x60C961C6,
    0x4F083E44, 0xB46F05C0, 0xE6426966, 0xB64A8993, 0xE7996C30, 0x0ABAB272, 0xFC10151D, 0x2D75F7E8, 0x1F7EDBFA, 0x426421AC,
    0x34178513, 0xAF207C43, 0xBD6218C6, 0xCB833508, 0xD9CDD19D, 0xAB337461, 0x798C9114, 0xCEB83B6A, 0x9D6A58CF, 0xD2C8C38B,
    0xC0879F09, 0xB1FDC4F4, 0xA73CAF72, 0x966B0DCF, 0x7790D01B, 0xFAD156A2, 0xEC123924, 0xDF2C9F59, 0xC17463E1, 0x4314E728,
    0x31AC4457, 0x3725C8D6, 0xE8CBAC23, 0xD37A8181, 0x053464F4, 0x91D97E3C, 0x7B8B51A0, 0x2E743773, 0x481B6AC1, 0x648EA413,
    0x52CC008E, 0x4DC9F53E, 0xD7DD0966, 0xEA27ADFB, 0xFA684E7C, 0x767D46A4, 0x20D29B50, 0x33113FCD, 0x3B50504B, 0x58F98B89,
    0x6ADA2F4A, 0x02AA6224, 0xE0691DA2, 0xEE56B97D, 0xBBE05489, 0x20461D57, 0x2DEFB8AA, 0xFBA8541C, 0xD9610F8E, 0x595B8F81,
    0x67392B3C, 0x2E152F3D, 0x4FDD72CD, 0x08916436, 0xFAA84864, 0x634C99B7, 0x94797C10, 0x4194D63C, 0x7128B56F, 0x9C320B81,
    0xCDE4EEE6, 0x2A5CB458, 0x391F51DD, 0x4E847CA7, 0x5C3A1812, 0xE367266E, 0xF225C3EB, 0x04DCE959, 0x159E8ADC, 0x986D9074,
    0xAEF7BD88, 0x2808AED0, 0x35E24A83, 0x5B299511, 0x68D8306E, 0xEF133CE6, 0xFCFED8BD, 0x0281E3C3, 0x17DB0E75, 0x95E98A8C,
    0xBB37D528, 0x29CF3579, 0x1A1C9614, 0x0CDB7B92, 0xFEB1DF3F, 0x6869B2AD, 0x5A131600, 0x4CE5FBA6, 0x3EB85F4B, 0x9F152003,
    0x921285FE, 0xC8D17B3B, 0x5A611E5C, 0x8B368006, 0x9EE2275D, 0x935A9052, 0xA5A834ED, 0xF7BCD919, 0x09ED7D7A, 0x3EF8E790,
    0xE8603A60, 0x049DED47, 0x3B6DDAE6, 0xE9333672, 0x8F8D031F, 0xBDCC5F9D, 0xF042C491, 0x9E6FA0E4, 0x6851B4AD, 0x560B1020,
    0xCCC0FD8A, 0xD6F5E6CF, 0xC837C953, 0xF03F9962, 0x6262FDA7, 0x82C98B2B, 0x6582624D, 0xEE45DF9F, 0xD6057100, 0xDF7CA845,
    0x97B48F8B, 0x691FE532, 0xC138C2C1, 0x68E510EF, 0xAD2576D1, 0xAB4A4EEB, 0xA2F04A0D, 0x28B6D5CB, 0x52B83662, 0xCB19EC97,
    0x74265E93, 0x5E98F6BE, 0x2B67B3F1, 0x52CA3266, 0x653A219B, 0x521B7E54, 0x0F8AC5DD, 0x6C8870A3, 0x2B02365A, 0x4254A188,
    0xA539F30A, 0x2708959B, 0x2E399177, 0x6DAB17F2, 0xEED658E3, 0x19BDDA73, 0x572E80F9, 0x0860B7B9, 0x6C6CAB75, 0xE821AA64,
    0x459290FB, 0xF6181328, 0xD2637EE8, 0xA0159A4D, 0x50C8C888, 0x33C441B0, 0xCEFAF090, 0x53C7AD65, 0xB02CE62E, 0xABD9FEA9,
    0xB74F8002, 0xB7397FD6, 0xA173544A, 0x92AEB6C1, 0x6CF96B53, 0x5856420D, 0x4AC3A6E8, 0x43D79910, 0x3641FDE5, 0x7441B757,
    0x628A13E8, 0xE2559381, 0xBCAD482D, 0xAAF324B9, 0x998181D6, 0x1889000F, 0x2B73A5E4, 0x3D39C970, 0x4DF16ADF, 0xD2FCF614,
    0xC13F5299, 0x41A0D346, 0x2E5DACC0, 0x1C2D085F, 0x0AE2E5CB, 0x8AF265EC, 0x7884C111, 0x65449A91, 0x53187635, 0xFAB1CB21,
    0xAF473441, 0x30E5B788, 0x1EBD1337, 0x546B7E93, 0x4239DA30, 0xE8B426F6, 0xD8058599, 0x0D2FEFED, 0xFA7C4A86, 0x85B6E219,
    0x1C020EAD, 0x991588D6, 0xBF54D554, 0xD08277AF, 0x62C79C3B, 0xE1551980, 0xF31BBD0D, 0xF5F7C2C5, 0x07B16638, 0xB5F94891,
    0xDBD99451, 0x5A9C11D8, 0x90557D4A, 0x7EC3DA27, 0xA5722783, 0x2338A30A, 0x120800A9, 0x47D26C3D, 0x365CC952, 0xCB68F474,
    0xAD6CB894, 0x7F29DC0F, 0xB2F543A5, 0xC4B7E72A, 0x66972AEA, 0x38FA4F99, 0x8F2D7C16, 0x59EA1190, 0x248D26BF, 0xEA6825DE,
    0x52FB7703, 0x654B9BA7, 0x1E988E3E, 0x40BFD28C, 0x8A42E595, 0x9A808610, 0x75EE3CEC, 0x7805411A, 0xDF869017, 0xF3F53A40,
    0x0D5AECE3, 0xFF98D15F, 0xECE5ABF9, 0xDEA60F7A, 0x56387E9D, 0x67FEA22D, 0x31ACB586, 0x236F990C, 0x7B6FC90F, 0xEED53805,
    0x40AC5BB2, 0x84B1E3BC, 0x553284BE, 0x27642922, 0x79964D85, 0x684E2B41, 0xCF64F925, 0x83DCE25E, 0x59818DA8, 0x9C16F4D0,
    0x8AC4522B, 0xC18EBFBF, 0xAE5F1960, 0xDEB1FA05, 0xC281C1A5, 0xF8502D41, 0xCAE7D275, 0x01A63FF1, 0xE47A0599, 0x93B072CB,
    0xCB3161D0, 0xC0804C6E, 0xB68DB889, 0x9DF18751, 0x143CF3E6, 0x0955DE18, 0xDFC90AFB, 0x0EDBE920, 0x3D4045EC, 0x1071ED60,
    0xFA40C0FE, 0x2BF5A46B, 0x1DA807D0, 0x47795B72, 0x793B3EF5, 0x628D1199, 0x745FB53A, 0x5DE48844, 0x8FB46BE3, 0x9091E11E,
    0xC67C4CF2, 0xB447A889, 0xEC4E9896, 0xD99B7330, 0x0FD9DFAC, 0xFD433A7F, 0x151FEA3C, 0x02A2C542, 0x38DCB1B5, 0x34CF33F6,
    0x629F8F96, 0x8F4E68F3, 0xD8C87BDA, 0x6E98A788, 0xB91D3C84, 0xAA6F9F29, 0x62D8E946, 0x398596A0, 0x4753323B, 0xCD743E73,
    0xBDDB04F2, 0x01832C64, 0x03B2CE68, 0x071074BD, 0x07FD127D, 0x0897D401, 0x0B005831, 0x0E91E426, 0x0EAB5DC3, 0x0FC46161,
    0x132900C2, 0x163F266D, 0x17F9E48A, 0x18D179A9, 0x19A8EF4D, 0x19B975A3, 0x19F6EFC3, 0x1A3167AB, 0x1CAD7306, 0x224543AF,
    0x23FA401D, 0x26BE5E24, 0x327C5EE3, 0x366BA856, 0x3A2885AC, 0x3D123C64, 0x3D3C36D9, 0x4354F2A1, 0x43F3C766, 0x449C4B78,
    0x4713C128, 0x4C26FA50, 0x4E590C48, 0x5150DC58, 0x51ABDF52, 0x52CA67D4, 0x55D8953C, 0x5DE029F9, 0x5E1FABD5, 0x5FF750E5,
    0x63DCF56E, 0x6B0A8203, 0x6B7782D1, 0x6CF6367D, 0x6E69F5F0, 0x71722012, 0x71CA0186, 0x73CF7B3A, 0x742F68C2, 0x77BD371D,
    0x7AB7FAFD, 0x7B3FEBDB, 0x7BE487AE, 0x7D35264C, 0x84FC8EE3, 0x8A694F28, 0x90B13046, 0x96E5AB65, 0x970DEBE3, 0x9A8B6CE0,
    0x9B1CCE13, 0x9BA76995, 0x9D0DBEA0, 0x9D1F8143, 0x9FF046DE, 0xA437D1C4, 0xA87F5412, 0xAA05517F, 0xADBF8B5B, 0xB2296B50,
    0xB251A511, 0xB2C303C7, 0xB472752C, 0xB62AEACF, 0xB755F1BF, 0xCA99D304, 0xD017A90B, 0xD0E50A3A, 0xD90C7AC5, 0xDAC0B894,
    0xDCDA07AA, 0xDDC7AB2B, 0xE04D6C7B, 0xE1662969, 0xE188C624, 0xE219F40F, 0xE2E7DE31, 0xE889845C, 0xEA7CBEF6, 0xEB6492C5,
    0xF117FC1A, 0xF15F6C85, 0xF23C4E7E, 0xF288D4AD, 0xF551B2AE, 0xF563683A, 0xFBB85986, 0xFEF58C2F,
}
-- END GENERATED COLLECTIBLE REGISTRY

local KNOWN_ITEMS = {}
for _, key in ipairs(WATCHED_ITEMS) do KNOWN_ITEMS[key] = true end

type TrackerState = {
    online: boolean,
    ts_ms: number,
    x: number,
    y: number,
    z: number,
    heading_rad: number,
    in_vehicle: boolean,
    zone_hash: number,
    emitted_count: number,
    progress_events: number,
    last_telemetry_json: string,
    last_progress_json: string,
}

local function sanitize_num(v: number?): number
    if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then
        return 0.0
    end
    if v == 0.0 then
        return 0.0
    end
    return v
end

local function load_bool_pref(key: string, fallback: boolean): boolean
    local v = vise.storage.get(key)
    if type(v) == "boolean" then
        return v
    end
    return fallback
end

local enabled: boolean = load_bool_pref("enabled", true)

local state: TrackerState = {
    online = false,
    ts_ms = 0,
    x = 0.0,
    y = 0.0,
    z = 0.0,
    heading_rad = 0.0,
    in_vehicle = false,
    zone_hash = 0,
    emitted_count = 0,
    progress_events = 0,
    last_telemetry_json = "",
    last_progress_json = "",
}

-- Scan state is process-local; never persist previously reported positives.
-- BEGIN EXACT POLL STATE
local sent_at = {}
local item_cursor = 1
local pending_item = nil
local last_clock = nil
local retry_at = 0
local logged_native_error = false

local function reset_collectible_scan()
    sent_at = {}
    item_cursor = 1
    pending_item = nil
    last_clock = nil
    retry_at = 0
    logged_native_error = false
end

-- END EXACT POLL STATE
-- Invalidate the previous script instance's last-event storage on reload.
vise.storage.set("last_progress_json", "")
local telemetry_accum_s = 0.0
local collectable_accum_s = 0.0
local pending_force_emit = false
local pending_save_prefs = false

local function format_hex32(val: number): string
    local u = math.floor(val) % 4294967296
    return string.format("0x%08X", u)
end

local function current_ts_ms(): number
    local stats = vise.stats()
    if type(stats) == "table" and type(stats.uptime_ms) == "number" and
        stats.uptime_ms >= 0 and stats.uptime_ms < math.huge then
        return math.floor(stats.uptime_ms)
    end
    return math.floor(os.clock() * 1000.0)
end

local function serialize_telemetry(): string
    return string.format(
        '{"type":"telemetry","ts":%d,"pos":{"x":%.4f,"y":%.4f,"z":%.4f},"heading_rad":%.6f,"in_vehicle":%s,"zone_hash":"%s"}',
        state.ts_ms,
        sanitize_num(state.x),
        sanitize_num(state.y),
        sanitize_num(state.z),
        sanitize_num(state.heading_rad),
        if state.in_vehicle then "true" else "false",
        format_hex32(state.zone_hash)
    )
end

local function serialize_progress_update(category: string, item_hash_hex: string, native_id_hex: string): string
    return string.format(
        '{"type":"progress_update","ts":%d,"source":"runtime_hook","native_id":"%s","item_hash":"%s","category":"%s","pos":{"x":%.4f,"y":%.4f,"z":%.4f},"zone_hash":"%s"}',
        state.ts_ms,
        native_id_hex,
        item_hash_hex,
        category,
        sanitize_num(state.x),
        sanitize_num(state.y),
        sanitize_num(state.z),
        format_hex32(state.zone_hash)
    )
end

local function get_player_ped(): string?
    local ok, ped = pcall(vise.native.call, "PLAYER::GET_PLAYER_PED", "i32->h", 0)
    if ok and vise.native.handle_valid(ped) then
        return ped
    end
    local ok2, ped2 = pcall(vise.native.call, "PLAYER::PLAYER_PED_ID", "->h")
    if ok2 and vise.native.handle_valid(ped2) then
        return ped2
    end
    return nil
end

local function is_ped_in_vehicle(ped: string): boolean
    local ok_v, veh = pcall(vise.native.call, "PED::GET_VEHICLE_PED_IS_USING", "h,b->h", ped, false)
    if ok_v and vise.native.handle_valid(veh) then
        local ok_ex, exists = pcall(vise.native.call, "ENTITY::DOES_ENTITY_EXIST", "h->b", veh)
        if ok_ex and exists == true then
            return true
        end
    end
    return false
end

local function mark_offline()
    if state.online or state.last_progress_json ~= "" then
        reset_collectible_scan()
        state.last_progress_json = ""
        vise.storage.set("last_progress_json", "")
    end
    state.online = false
end

local function emit_telemetry(): boolean
    if not vise.native.available() then
        mark_offline()
        return false
    end

    local ped = get_player_ped()
    if ped == nil then
        mark_offline()
        return false
    end

    local ok_pos, x, y, z = pcall(vise.native.call, "ENTITY::GET_ENTITY_COORDS", "h,b->v3", ped, true)
    if not ok_pos or type(x) ~= "number" or type(y) ~= "number" or type(z) ~= "number" or
        x ~= x or y ~= y or z ~= z or math.abs(x) == math.huge or math.abs(y) == math.huge or math.abs(z) == math.huge
        or (x == 0 and y == 0 and z == 0) then
        mark_offline()
        return false
    end

    -- GTA VI 1.0.2.1 ENTITY::GET_ENTITY_HEADING returns radians directly.
    local ok_hdg, hdg_rad = pcall(vise.native.call, "ENTITY::GET_ENTITY_HEADING", "h->f32", ped)
    local heading_rad = if ok_hdg and type(hdg_rad) == "number" then sanitize_num(hdg_rad) else 0.0

    state.online = true
    state.ts_ms = current_ts_ms()
    state.x = sanitize_num(x)
    state.y = sanitize_num(y)
    state.z = sanitize_num(z)
    state.heading_rad = heading_rad
    state.in_vehicle = is_ped_in_vehicle(ped)
    -- The optional zone native can hang VODKA during the loading transition.
    state.zone_hash = 0
    state.emitted_count += 1

    local payload_json = serialize_telemetry()
    state.last_telemetry_json = payload_json

    -- Persist latest telemetry atomically to <scripts>/.data/auto_tracker.json
    -- for companion bridge consumption, and broadcast on VISE cross-script bus.
    vise.storage.set("telemetry_json", payload_json)
    vise.storage.set("telemetry", {
        type = "telemetry",
        ts = state.ts_ms,
        pos = { x = state.x, y = state.y, z = state.z },
        heading_rad = state.heading_rad,
        in_vehicle = state.in_vehicle,
        zone_hash = format_hex32(state.zone_hash),
    })

    vise.events.emit("auto_tracker:telemetry", {
        type = "telemetry",
        ts = state.ts_ms,
        pos = { x = state.x, y = state.y, z = state.z },
        heading_rad = state.heading_rad,
        in_vehicle = state.in_vehicle,
        zone_hash = format_hex32(state.zone_hash),
    })

    return true
end

-- BEGIN EXACT POLL IMPLEMENTATION
local function publish_collectible(key, now)
    local item_hash = format_hex32(key)
    state.ts_ms = now
    local progress_json = serialize_progress_update("collectibles", item_hash, COLLECTABLE_GET_NUM_FOUND_ID)
    state.progress_events = state.progress_events + 1
    state.last_progress_json = progress_json
    vise.storage.set("last_progress_json", progress_json)
    vise.events.emit("auto_tracker:progress_update", {
        type = "progress_update",
        ts = now,
        source = "runtime_hook",
        native_id = COLLECTABLE_GET_NUM_FOUND_ID,
        item_hash = item_hash,
        category = "collectibles",
        pos = { x = state.x, y = state.y, z = state.z },
        zone_hash = format_hex32(state.zone_hash),
    })
end

local function poll_collectables()
    if not enabled or not state.online or not vise.native.available() then
        reset_collectible_scan()
        return
    end
    local now = current_ts_ms()
    if type(now) ~= "number" or now ~= now or now < 0 or now >= math.huge then return end
    if last_clock ~= nil and now < last_clock then reset_collectible_scan() end
    last_clock = now
    if now < retry_at then return end

    local emitted = 0
    -- A custom hook can request at most one priority query in a batch.
    -- It cannot supply proof or starve the normal round-robin scan.
    for i = 1, COLLECTABLE_BATCH_SIZE do
        if emitted >= COLLECTABLE_MAX_EMITS then break end
        local key
        if i == 1 and pending_item ~= nil then
            key = pending_item
            pending_item = nil
        else
            key = WATCHED_ITEMS[item_cursor]
            item_cursor = item_cursor + 1
            if item_cursor > #WATCHED_ITEMS then item_cursor = 1 end
        end
        local ok, count = pcall(vise.native.call, COLLECTABLE_GET_NUM_FOUND_ID, "u32->i32", key)
        if not ok then
            -- Missing/unsupported native: don't repeatedly fault every frame.
            retry_at = now + COLLECTABLE_RETRY_MS
            if not logged_native_error then
                vise.log("auto_tracker: per-item native unavailable; no collectible progress emitted from counters")
                logged_native_error = true
            end
            return
        end
        logged_native_error = false
        if type(count) == "number" and count == math.floor(count) and count >= 0 and count <= 2147483647 then
            if count == 0 then
                sent_at[key] = nil
            elseif sent_at[key] == nil or now - sent_at[key] >= COLLECTABLE_RESYNC_MS then
                -- Every emission follows a fresh positive native response.
                -- Do not call it a pickup at the current location: a sweep can be delayed.
                publish_collectible(key, now)
                sent_at[key] = now
                emitted = emitted + 1
            end
        end
        -- Negative, nonfinite, fractional and wrongly typed responses are unknown.
    end
end

-- An exact known 32-bit key is only a query hint. The callback never invokes
-- a native outside the script tick, nor forwards caller-supplied progress.
vise.events.on("auto_tracker:pickup_hook", function(payload)
    if type(payload) ~= "table" or type(payload.item_hash) ~= "string" then return end
    local raw = payload.item_hash:gsub("^0[xX]", "")
    if #raw == 0 or #raw > 8 or not raw:match("^%x+$") then return end
    local key = tonumber(raw, 16)
    if key and KNOWN_ITEMS[key] then pending_item = key end
end)
-- END EXACT POLL IMPLEMENTATION

vise.on_unload(function(reason: "reload" | "removed" | "shutdown")
    reset_collectible_scan()
    state.online = false
    state.last_progress_json = ""
    -- A replacement has already initialized and owns storage on reload.
    -- Its startup clears the old event; the old instance must not write there.
    if reason ~= "reload" then
        -- Removal/shutdown do not require natives. Retry invalidation even if
        -- the tracker was already offline: an earlier disk write could fail.
        local ok, cleared = pcall(vise.storage.set, "last_progress_json", "")
        if not ok or cleared ~= true then
            vise.log("auto_tracker: could not invalidate stored progress on " .. reason)
        end
    end
    vise.log("auto_tracker: unloading (" .. reason .. ")")
end)

vise.log("auto_tracker: loaded (VISE v0.4.0 | F10 Force Emit)")

vise.on_tick(function(dt: number)
    local step_dt = if dt > 0.0 and dt < 0.5 then dt else (1.0 / 60.0)

    if pending_save_prefs then
        pending_save_prefs = false
        vise.storage.set("enabled", enabled)
    end

    if vise.input.just_pressed("F10") then
        pending_force_emit = true
    end

    if not enabled then
        mark_offline()
        pending_force_emit = false
        return
    end

    if pending_force_emit then
        pending_force_emit = false
        emit_telemetry()
        telemetry_accum_s = 0.0
    end

    telemetry_accum_s += step_dt
    if telemetry_accum_s >= TELEMETRY_INTERVAL_S then
        telemetry_accum_s = 0.0
        emit_telemetry()
    end

    collectable_accum_s += step_dt
    if collectable_accum_s >= COLLECTABLE_POLL_INTERVAL_S then
        collectable_accum_s = 0.0
        poll_collectables()
    end
end)

vise.ui.on_menu(function()
    vise.ui.window("LootGoblin 100% Auto-Tracker", function()
        vise.ui.text(string.format("Status: %s | Packets: %d | Item reports: %d", if state.online then "LIVE" else "OFFLINE", state.emitted_count, state.progress_events))
        vise.ui.text(string.format("Pos: (%.1f, %.1f, %.1f) | Hdg: %.3f rad", state.x, state.y, state.z, state.heading_rad))
        vise.ui.text(string.format("Vehicle: %s | Zone: %s", if state.in_vehicle then "Yes" else "No", format_hex32(state.zone_hash)))
        vise.ui.separator()

        local next_en, ch_en = vise.ui.checkbox("Enable Telemetry", enabled)
        if ch_en then
            enabled = next_en
            pending_save_prefs = true
        end
        if vise.ui.button("Emit Snapshot Now (F10)") then
            pending_force_emit = true
        end
    end, {
        x = 32,
        y = 320,
        w = 340,
        auto_resize = true,
    })
end)
