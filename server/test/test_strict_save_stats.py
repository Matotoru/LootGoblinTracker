"""Synthetic raw indexed STATS schema controls (never game/personal saves)."""
import json
import pathlib
import sys
import unittest
from copy import deepcopy

ROOT=pathlib.Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'server'),str(ROOT/'vendor/save-garage/tests')]
import synth
from strict_save_stats import validate_stats_section, validate_collectibles_section, TABLES, INDEXES, VALUES


class StrictStats(unittest.TestCase):
    def body(self, rows):
        return json.loads(synth.stats_section(rows))

    def root(self, doc):
        return doc['$0x7a47cb05']['$0x0635cbd9']

    def reject(self, doc):
        with self.assertRaises(ValueError):
            validate_stats_section(json.dumps(doc).encode())

    def test_actual_game_group_types_allow_floats_unknown_fields_and_typed_empty(self):
        rows=[('u8','highestmedal','beginner','griffin3pointrange',2),
              ('int32','completionstate','routea','story000',1),
              ('bool','meditatedatspot','spot','story000',True),
              ('float','totalprogressmade',0,'story000',17.5),
              ('int16','unrelated',0,'story000',22),('u32','unrelated',0,'story000',4294967295),
              ('int64','unrelated',0,'story000',9007199254740995)]
        raw=synth.stats_section(rows);validate_stats_section(raw)
        doc=json.loads(raw);root=self.root(doc)
        # Signed and unsigned spellings are both documented 32-bit hashes.
        for name in TABLES:
            root[name]={'$content':'int_array','$data':[v if v<2**31 else v-2**32 for v in root[name]]}
        root['$0x21b27639']={key:{'$content':'int_array'} for key in (*INDEXES, VALUES)}
        root['$0x99999999']={'extra':1.5}
        validate_stats_section(json.dumps(doc).encode())
        validate_stats_section(b'{"$0x7a47cb05":{"$0x0635cbd9":{}}}')

    def test_raw_hash_aliases_noninteger_and_bool_rejected(self):
        original=self.body([('u8','highestmedal','beginner','griffin3pointrange',2)])
        for name in TABLES:
            for invalid in [2**32, -(2**31)-1, True, 2.0, '12345678', None]:
                doc=deepcopy(original);self.root(doc)[name][0]=invalid;self.reject(doc)
            doc=deepcopy(original);self.root(doc)[name][0]+=2**32;self.reject(doc)

    def test_raw_indices_require_exact_integer_in_bound(self):
        original=self.body([('u8','highestmedal','beginner','griffin3pointrange',2)])
        for name in INDEXES:
            for invalid in [-1, 999, 0.0, True, '0', None]:
                doc=deepcopy(original);self.root(doc)['$0x456ae73c'][name][0]=invalid;self.reject(doc)
            doc=deepcopy(original);self.root(doc)['$0x456ae73c'][name]=[];self.reject(doc)

    def test_integer_values_do_not_accept_decimal_or_bool(self):
        for group in ('u8','int32','int16','u32','int64'):
            original=self.body([(group,'unrelated','q','o',2)])
            group_key=next(k for k in self.root(original) if k not in TABLES)
            for invalid in [2.0,1.5,True,'2',None]:
                doc=deepcopy(original);self.root(doc)[group_key][VALUES][0]=invalid;self.reject(doc)
        original=self.body([('bool','hoopscored','hoop','story000',True)])
        for invalid in (1,0,1.0,'true'):
            doc=deepcopy(original);self.root(doc)['$0x77096582'][VALUES][0]=invalid;self.reject(doc)

    def test_float_values_and_unknown_fields_must_be_finite_json(self):
        for token in ('NaN','Infinity','-Infinity','1e309'):
            doc=b'{"$0x7a47cb05":{"$0x0635cbd9":{"unknown":'+token.encode()+b'}}}'
            with self.assertRaises(ValueError):validate_stats_section(doc)
        original=self.body([('float','unrelated','q','o',2.5)])
        for invalid in (True,'2.5',None):
            doc=deepcopy(original);self.root(doc)['$0x0d49085d'][VALUES][0]=invalid;self.reject(doc)

    def test_raw_duplicate_keys_invalid_wrapper_and_vectors_rejected(self):
        raw=synth.stats_section([('u8','highestmedal','beginner','griffin3pointrange',2)])
        for pattern in [b'"$0x450ce2f0":[2]',b'"$0x92f37a48":[0]']:
            assert pattern in raw
            with self.assertRaises(ValueError):validate_stats_section(raw.replace(pattern,pattern+b','+pattern))
        for bad in [b'{}',b'{"$0x7a47cb05":{"$0x0635cbd9":[]}}',b'{"$0x7a47cb05":{"$0x0635cbd9":{"$0x50983a95":"abc"}}}']:
            with self.assertRaises(ValueError):validate_stats_section(bad)

class StrictCollectibles(unittest.TestCase):
    def raw(self, payload):
        return synth.code_section(0xe4fcc5fa,payload)

    def test_partial_optional_vectors_and_known_game_duplicate_layout(self):
        from test_collectibles2_kenton import tables,K
        valid=tables({K.SCAN146[0]:(1,5)},{})
        validate_collectibles_section(self.raw(valid))
        validate_collectibles_section(self.raw({}))
        validate_collectibles_section(self.raw({'unsupported':{'numbers':[1.5]}}))
        validate_collectibles_section(self.raw({'$0xbc515b02':{'$0x2c99b768':[-2,4294967295]}}))

    def test_invalid_raw_hash_alias_and_typed_values(self):
        from test_collectibles2_kenton import tables,K
        original=tables({K.SCAN146[0]:(1,5)},{})
        valid_hash=original[K.K_U][K.K_KEYS]['$data'][0]
        for name,invalids in [(K.K_KEYS,[valid_hash+2**32,-2**31-1,True,1.0,'1']),
          (K.K_FLAGS,[5.0,True,-1,256,'5']), (K.K_TIME,[1.0,True,-1,2**64]),
          (K.K_COUNT,[5.0,True,-1,2**32]), (K.K_TURNED,[5.0,True,-1,2**32])]:
            table=K.K_I if name in (K.K_COUNT,K.K_TURNED) else K.K_U
            for invalid in invalids:
                data=deepcopy(original);data[table][name]['$data'][0]=invalid
                with self.assertRaises(ValueError):validate_collectibles_section(self.raw(data))
        data=deepcopy(original);data[K.K_U][K.K_FLAGS]['$data'].pop()
        with self.assertRaises(ValueError):validate_collectibles_section(self.raw(data))

    def test_raw_duplicate_and_legacy_alias(self):
        data={'$0xbc515b02':{'$0x2c99b768':[1],'$0xcab27d5f':[5]}}
        raw=self.raw(data);pattern=b'"$0xcab27d5f":[5]';assert pattern in raw
        with self.assertRaises(ValueError):validate_collectibles_section(raw.replace(pattern,pattern+b','+pattern))
        for invalid in [{'UniqueCollectibles':{},'$0xbc515b02':{}},
                        {'$0xbc515b02':{'keys':[1],'$0x2c99b768':[1]}}]:
            with self.assertRaises(ValueError):validate_collectibles_section(self.raw(invalid))


if __name__=='__main__':unittest.main()
