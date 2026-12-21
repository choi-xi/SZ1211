"""Reproduce the delivered v7 reference using the actual input. Generates maps in a temporary directory."""
import sys,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'engine'))
import group_v7
class V7Test(unittest.TestCase):
    def test_reference(self):
        with tempfile.TemporaryDirectory() as d:
            p=group_v7.make_plan({'pipeline':'group-v7-rent','theme':'dark'})
            p['approval']={'confirmed':True};res=group_v7.run_workflow(p,Path(d),lambda e:None)['results']['rent']
            self.assertTrue(res['reference_match']);self.assertEqual(len(res['checks']),13)
            self.assertTrue(all(res['checks'].values()))
            self.assertEqual(res['union_cells'],1708)
            self.assertEqual([res['summary'][k]['hot'] for k in group_v7.KINDS],[61,110,308])
            self.assertEqual([res['summary'][k]['cold'] for k in group_v7.KINDS],[33,129,412])
if __name__=='__main__':unittest.main()
