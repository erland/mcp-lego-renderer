import unittest
from run import fixture, parse, snapshot_text, Y90, IDENTITY

class Tests(unittest.TestCase):
    def test_fixture(self):
        models,root,events,expected=fixture()
        self.assertEqual(sum(expected.values()),4)
        self.assertEqual(len(events),5)
        self.assertEqual(events[1]["view"],Y90)
    def test_rotation_wrapper(self):
        models,root,events,_=fixture()
        s=snapshot_text(models,events[1]["cumulative"],Y90)
        self.assertIn("1 16 0 0 0 "+Y90+" assembly.ldr",s)
        self.assertNotEqual(s,snapshot_text(models,events[1]["cumulative"],IDENTITY))
        self.assertIn(events[1]["added"][0],s)
    def test_unsupported_rotation(self):
        from run import FIXTURES
        source=(FIXTURES/"instructions.mpd").read_text().replace("0 ROTSTEP 0 90 0 REL","0 ROTSTEP 10 20 30 ABS")
        with self.assertRaisesRegex(ValueError,"UNSUPPORTED_ROTSTEP"):
            parse(source)
if __name__=="__main__":
    unittest.main()
