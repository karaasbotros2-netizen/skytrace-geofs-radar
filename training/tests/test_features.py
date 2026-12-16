from __future__ import annotations

import json
import subprocess
import unittest
from pathlib import Path

from training.features import flatten_state, observation_feature_names, step_reward
from training.tests.common import sample_state


class FeatureTests(unittest.TestCase):
    def test_observation_schema_has_fixed_wheels_and_applied_controls(self) -> None:
        observation = flatten_state(sample_state())
        self.assertEqual(len(observation), 44)
        self.assertEqual(len(observation), len(observation_feature_names(9)))
        self.assertEqual(observation[-12:-8], [1.0, 1.0, 0.0, 0.0])
        self.assertEqual(observation[-4:], [1.0, 0.0, 0.0, 1.0])

    def test_upcoming_map_waypoints_are_encoded_relative_to_car(self) -> None:
        state = sample_state()
        observation = flatten_state(
            state,
            [
                {"x": 20.0, "y": 5.0, "z": 24.0},
                {"x": -14.0, "y": 1.0, "z": 44.0},
            ],
        )
        self.assertAlmostEqual(observation[25], -18.0 / 160.0)
        self.assertAlmostEqual(observation[26], 4.0 / 80.0)
        self.assertAlmostEqual(observation[27], 20.0 / 160.0)
        self.assertEqual(observation[28:31], [0.1, 0.0, 0.25])

    def test_on_track_reward_favors_grounded_motion(self) -> None:
        previous = sample_state(started=True)
        current = sample_state(started=True)
        current["wheelState"] = [{"inContact": True, "skidInfo": 1.0}] * 4
        grounded = step_reward(previous, current, apply_off_track_step_penalty=False)
        current["wheelState"] = []
        airborne = step_reward(previous, current, apply_off_track_step_penalty=False)
        self.assertGreater(grounded, airborne)

    def test_step_reward_penalizes_moving_away_from_next_checkpoint(self) -> None:
        previous = sample_state(started=True)
        current = sample_state(started=True)
        previous["distanceToCurrentCheckpoint"] = 20.0
        current["distanceToCurrentCheckpoint"] = 22.0
        self.assertLess(step_reward(previous, current, apply_off_track_step_penalty=False), 0.0)

    def test_browser_and_python_feature_extractors_match(self) -> None:
        state = sample_state()
        module_path = Path(__file__).resolve().parents[1] / "web" / "features.js"
        script = (
            "import {flattenTrainingState} from "
            + json.dumps(module_path.as_uri())
            + "; process.stdout.write(JSON.stringify(flattenTrainingState(JSON.parse(process.argv[1]))));"
        )
        completed = subprocess.run(
            ["node", "--input-type=module", "-e", script, json.dumps(state)],
            check=True,
            capture_output=True,
            text=True,
        )
        browser_observation = json.loads(completed.stdout)
        python_observation = flatten_state(state)
        self.assertEqual(len(browser_observation), len(python_observation))
        for browser_value, python_value in zip(browser_observation, python_observation):
            self.assertAlmostEqual(browser_value, python_value, places=6)

    def test_browser_and_python_feature_extractors_match_with_route_waypoints(self) -> None:
        state = sample_state()
        state["routeWaypoints"] = [
            {"x": 20.0, "y": 5.0, "z": 24.0},
            {"x": -14.0, "y": 1.0, "z": 44.0},
        ]
        state["fallRiskSpeedLimit"] = 35.0
        module_path = Path(__file__).resolve().parents[1] / "web" / "features.js"
        script = (
            "import {flattenTrainingState} from "
            + json.dumps(module_path.as_uri())
            + "; process.stdout.write(JSON.stringify(flattenTrainingState(JSON.parse(process.argv[1]))));"
        )
        completed = subprocess.run(
            ["node", "--input-type=module", "-e", script, json.dumps(state)],
            check=True,
            capture_output=True,
            text=True,
        )
        browser_observation = json.loads(completed.stdout)
        python_observation = flatten_state(state)
        self.assertEqual(len(browser_observation), len(python_observation))
        for browser_value, python_value in zip(browser_observation, python_observation):
            self.assertAlmostEqual(browser_value, python_value, places=6)
        self.assertAlmostEqual(python_observation[31], 35.0 / 150.0)


if __name__ == "__main__":
    unittest.main()
