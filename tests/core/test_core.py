import unittest
from pathlib import Path
from dataclasses import replace
from renderer.core import *

ROOT=Path(__file__).resolve().parents[2]
# Synthetic catalog for parser tests ONLY. No rendering claims.
LIB=Library(Path('/not-real'),frozenset({'3020.dat','3003.dat','3004.dat'}),frozenset({1,4,7,14,16,24}))
FIX=(ROOT/'pdf-poc/fixtures/instructions.mpd').read_bytes()
P='1 16 0 0 0 1 0 0 0 1 0 0 0 1 3004.dat'
def model(s): return preflight(s.encode(),LIB)
class Core(unittest.TestCase):
    def reject(self,s,code,limits=Limits()):
        with self.assertRaises(ModelError) as e: preflight(s if isinstance(s,bytes) else s.encode(),LIB,limits)
        self.assertEqual(e.exception.code,code)
    def test_existing_fixture(self):
        m=preflight(FIX,LIB)
        self.assertEqual(dict(m.bom),{(1,'3020.dat'):1,(4,'3003.dat'):1,(14,'3004.dat'):2})
        self.assertEqual([len(x.cumulative) for x in m.require_sequence()],[1,2,1,2,4])
        self.assertEqual([e.model for e in m.events],['instructions.ldr','instructions.ldr','stack.ldr','stack.ldr','instructions.ldr'])
        self.assertEqual(m.source_sha256,sha256(FIX).hexdigest())
        self.assertNotIn(b'!LPUB',snapshot(m.parts))
    def test_no_steps(self):
        m=model(P); self.assertEqual(len(m.parts),1)
        with self.assertRaisesRegex(ModelError,'BUILD_SEQUENCE_REQUIRED'): m.require_sequence()
    def test_color_and_reuse(self):
        s='0 FILE main.ldr\n'+P.replace('16','4',1).replace('3004.dat','Sub.ldr')+'\n0 STEP\n'+P.replace('16','1',1).replace('3004.dat','sub.ldr').replace('0 0 0 1','20 0 0 1',1)+'\n0 FILE sub.ldr\n'+P
        m=model(s); self.assertEqual(dict(m.bom),{(1,'3004.dat'):1,(4,'3004.dat'):1}); self.assertEqual(len(m.events),4)
        self.assertEqual(m.parts[1].pos,(20,0,0)); self.assertNotEqual(m.events[0].instance,m.events[2].instance)
    def test_transform(self):
        s='0 FILE main.ldr\n1 4 100 0 0 0 0 1 0 1 0 -1 0 0 sub.ldr\n0 FILE sub.ldr\n'+P.replace('0 0 0 1','20 0 0 1',1)
        p=model(s).parts[0];self.assertEqual(p.pos,(100,0,-20));self.assertEqual(p.matrix,(0,0,1,0,1,0,-1,0,0))
    def test_rotstep_modes(self):
        s='\n'.join([P,'0 ROTSTEP 0 90 0 ABS',P,'0 ROTSTEP 0 90 0 ADD',P,'0 ROTSTEP 0 90 0 REL',P,'0 ROTSTEP END'])
        views=[e.view for e in model(s).events]; expected=[euler(0,90,0),euler(0,180,0),mul(DEFAULT_VIEW,euler(0,90,0)),DEFAULT_VIEW]
        for a,b in zip(views,expected):
            for x,y in zip(a,b): self.assertAlmostEqual(x,y)
    def test_cycle(self): self.reject('0 FILE main.ldr\n'+P.replace('3004.dat','main.ldr'),'INVALID_MODEL')
    def test_missing(self): self.reject(P.replace('3004.dat','unknown.dat'),'MISSING_PARTS')
    def test_traversal(self):
        for target in ['../3004.dat','/tmp/3004.dat','C:\\3004.dat','https://x/3004.dat','s\\3004.dat','a..b.dat']:
            self.reject(P.replace('3004.dat',target),'INVALID_MODEL')
    def test_unsafe_meta(self):
        for cmd in ['!TEXMAP START','!COLOUR Fake CODE 999','!LPUB INCLUDE path','WRITE x','GHOST x','!DATA x']:
            self.reject('0 '+cmd+'\n'+P,'UNSUPPORTED_META')
    def test_bad_values(self):
        self.reject(P.replace('0 0 0 1','nan 0 0 1',1),'INVALID_MODEL')
        self.reject(P.replace('0 0 0 1','1e99 0 0 1',1),'RESOURCE_LIMIT')
        self.reject(P.replace('0 0 0 1','0 0 0 2',1),'INVALID_MODEL')
        self.reject(P.replace('1 16','1 24'),'INVALID_MODEL')
    def test_duplicate(self): self.reject('0 FILE A.ldr\n'+P+'\n0 FILE a.ldr\n'+P,'INVALID_MODEL')
    def test_limits(self):
        self.reject(FIX,'RESOURCE_LIMIT',replace(Limits(),bytes=4))
        self.reject(FIX,'RESOURCE_LIMIT',replace(Limits(),parts=3))
        self.reject(FIX,'RESOURCE_LIMIT',replace(Limits(),depth=1))
        self.reject(FIX,'RESOURCE_LIMIT',replace(Limits(),steps=4))
        self.reject(FIX,'RESOURCE_LIMIT',replace(Limits(),snapshot_parts=2))
    def test_exponential(self):
        s=''
        for i in range(20):
            s+=f'0 FILE n{i}.ldr\n'+(P.replace('3004.dat',f'n{i+1}.ldr')+'\n')*2
        s+='0 FILE n20.ldr\n'+P
        self.reject(s,'RESOURCE_LIMIT')
    def test_unreachable_invalid(self): self.reject('0 FILE main.ldr\n'+P+'\n0 FILE unused.ldr\n'+P.replace('3004.dat','missing.dat'),'MISSING_PARTS')
    def test_embedded_part(self): self.reject('0 FILE 3004.dat\n'+P,'INVALID_MODEL')
    def test_nested_without_steps(self):
        s='0 FILE main.ldr\n'+P.replace('3004.dat','sub.ldr')+'\n0 FILE sub.ldr\n'+P
        m=model(s); self.assertEqual(len(m.parts),1)
        with self.assertRaisesRegex(ModelError,'BUILD_SEQUENCE_REQUIRED'): m.require_sequence()
    def test_repeated_fixture(self):
        m=preflight((ROOT/'tests/core/repeated.mpd').read_bytes(),LIB)
        self.assertEqual(dict(m.bom),{(1,'3020.dat'):1,(4,'3004.dat'):2,(14,'3004.dat'):2})
        self.assertEqual([len(x.cumulative) for x in m.events],[1,1,2,1,2,5])
    def test_independent_rotation(self):
        # Rx(90) Ry(90) Rz(0) maps x -> y, y -> z, z -> x.
        for a,b in zip(euler(90,90,0),(0,0,1,1,0,0,0,1,0)):
            self.assertAlmostEqual(a,b)
    def test_library_index(self):
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as d:
            p=Path(d); (p/'parts').mkdir(); (p/'p').mkdir()
            (p/'parts/3004.dat').write_text('0 Test part')
            (p/'parts/3003.dat').write_text('0 Ambiguous part')
            (p/'p/3003.dat').write_text('0 Primitive')
            (p/'parts/999.dat').symlink_to(p/'parts/3004.dat')
            (p/'LDConfig.ldr').write_text('0 !COLOUR Grey CODE 7 VALUE #AAAABB EDGE #111111\n')
            lib=Library.load(p)
            self.assertEqual(lib.parts,{'3004.dat'})
            self.assertEqual(lib.colors,{7})
    def test_control(self): self.reject(P.encode()+b'\x00','INVALID_MODEL')
    def test_metadata_only(self): self.reject('0 FILE empty.ldr\n0 Name: empty.ldr','INVALID_MODEL')

    def test_explicit_default_rotstep_persists(self):
        # Includes same-matrix ABS, empty ROTSTEP, and END, which explicitly
        # prescribes the default rather than enabling automatic cameras.
        s="\n".join([P,"0 STEP","0 ROTSTEP 30 45 0 ABS",P,"0 STEP",P,"0 ROTSTEP END",P])
        events=model(s).events
        self.assertEqual([e.explicit_view for e in events],[False,True,True,True])
        self.assertTrue(all(e.view==DEFAULT_VIEW for e in events))

if __name__=='__main__': unittest.main()
