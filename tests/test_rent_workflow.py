"""Independent small cases. Run with python -m unittest discover -s tests -p test_rent_workflow.py."""
import itertools
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"engine"))
import proj_fix

proj_fix.fix_proj(verbose=False)
from rent import datasets, model, workflow


class RentTests(unittest.TestCase):
    def test_bh(self):
        np.testing.assert_allclose(model.bh([.01,.04,.03,.002]),[.02,.04,.04,.008])
        self.assertEqual(len(model.bh([])),0)

    def test_gi_matches_exhaustive_conditional_permutations(self):
        values=[1,3,9,22]
        cells=[{"x":i*500,"y":0,"n":3,"median":val,"status":"untestable","gi_z":None,"q":None}
               for i,val in enumerate(values)]
        orders=np.array(list(itertools.permutations(range(4))))
        params=workflow.validate({"radius_m":500,"weights":"distance"}) | {"permutations":24}
        with patch.object(model.np.random,"default_rng") as rng:
            rng.return_value.permuted.return_value=orders
            model.gi_star(cells,params)
        expected=[]
        for i in range(4):
            observed=sum(values[j] for j in range(4) if abs(j-i)==1)
            neighbors=[v for j,v in enumerate(values) if i!=j]
            k=1 if i in (0,3) else 2
            mean=k*sum(neighbors)/3
            candidate=[sum(choice) for choice in itertools.combinations(neighbors,k)]
            above=sum(abs(s-mean)>=abs(observed-mean)-1e-10 for s in candidate)
            expected.append((above*8+1)/25)
        np.testing.assert_allclose([c["p"] for c in cells],expected)
        np.testing.assert_allclose([c["q"] for c in cells],model.bh(expected))
        self.assertTrue(all(c["status"]=="not_significant" for c in cells))

    def test_grid_ids_kde_and_untestable(self):
        p=workflow.validate({})
        x,y=190100,2500100
        rows=[{"x":x,"y":y,"rent_month_m2":v} for v in (30,50,100)]
        for scale in (250,500,1000):
            grid=list(model.make_grid(rows,scale,"all",3))
            cell=next(c for c in grid if c["n"])
            self.assertEqual(cell["grid_id"],f"utm50_{scale}_{x//scale}_{y//scale}")
            self.assertEqual(cell["median"],50)
            model.gi_star(grid,p)
            self.assertEqual(cell["status"],"untestable")
            self.assertTrue(any(c["status"]=="no_samples" for c in grid))
        self.assertEqual(next(c for c in model.make_grid(rows,500,"west",4) if c["n"])["status"],"insufficient")
        density,_=model.kde(rows,"all",500)
        self.assertAlmostEqual(density.sum()*datasets.CONFIG["kde_pixel_m"]**2/1e6,3)

    def test_separated_high_and_low_groups(self):
        cells=[{"x":group*10000+i*100,"y":0,"n":3,"median":value,"status":"untestable"}
               for group,value in enumerate((20,200)) for i in range(10)]
        params=workflow.validate({"radius_m":1000,"weights":"distance","permutations":999,"seed":17})
        model.gi_star(cells,params)
        self.assertEqual([c["status"] for c in cells],["cold"]*10+["hot"]*10)
        self.assertTrue(all(c["p"]<=c["q"]<=params["alpha"] for c in cells))

    def test_dataset_gate_and_malformed_rows(self):
        with tempfile.TemporaryDirectory() as work:
            folder=Path(work)/datasets.CONFIG["datasets"]["commercial"]["handoff"]
            (folder/"config").mkdir(parents=True)
            (folder/"data").mkdir()
            doc={"period":"2023","source":"fixture","unit":"other","raw_crs":"unspecified","crs":"EPSG:4326"}
            (folder/"config/metadata.json").write_text(json.dumps(doc),encoding="utf-8")
            rows=[",".join(datasets.FIELDS),
                  "first,commercial,114.1,22.5,55,2023,f,1",
                  "first,commercial,114.1,22.5,55,2023,f,1",
                  "second,commercial,22.5,114.1,55,2023,f,1",
                  "third,commercial,114.1,22.5,,2023,f,1",
                  "fourth,commercial,114.1,22.5,55,2024,f,1"]
            (folder/"data/cleaned.csv").write_text("\n".join(rows),encoding="utf-8")
            data=datasets.DeliveredHandoffs(Path(work)).read("commercial")
            self.assertEqual(data.quality["invalid"],{"invalid_sample_id":1,"invalid_coordinate":1,"invalid_rent":1,"metadata_mismatch":1})
            self.assertIsNone(data.metadata["crs"])
            with self.assertRaises(ValueError):
                workflow.available_input(data,"exploratory")
        info=datasets.inspect("office")
        self.assertTrue(info["quality"]["analysis_ready"])
        self.assertTrue(info["quality"]["formal_ready"])
        plan=workflow.make_plan({"datasets":["office"],"parameters":{"purpose":"formal"}})
        self.assertEqual(plan["datasets"],["office"])
        # The documented judgement must come from the explicit CRS declaration
        # plus the independent verification record, not a loose substring.
        with patch.object(datasets,"OFFICE_CHECK_RECORD",Path("missing/record.json")):
            self.assertIsNone(datasets.office_coordinate_record())
            bad=datasets.DeliveredHandoffs().read("office")
            self.assertFalse(bad.quality["formal_ready"])
            self.assertFalse(bad.metadata["crs"])

    def test_invalid_parameters(self):
        for value in ({"scale_m": 300},{"min_n":True},{"alpha":float("nan")},{"permutations":1},
                      {"weights":"unknown"},{"junk":42},{"region":["west"]},{"bandwidth_m":"1000"}):
            with self.subTest(value=value),self.assertRaises(ValueError):
                workflow.validate(value)
