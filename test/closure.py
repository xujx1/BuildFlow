"""Run both product boundaries, including when one fails."""
import subprocess, sys, unittest
from test_assessment import Signals
from test_engine import Acceptance

suite=unittest.TestSuite(Acceptance(name) for name in (
    'test_delivery_closure','test_host_meter_source','test_cost_rate_card'))
suite.addTest(Signals("test_rejection_requires_repair_then_retest"))
suite.addTest(Signals("test_trace_correlates_case_without_raw_input"))
result=unittest.TextTestRunner(verbosity=2).run(suite)
node=subprocess.run(['node','--test','test/closure.test.mjs'])
sys.exit(int(not result.wasSuccessful() or node.returncode!=0))
