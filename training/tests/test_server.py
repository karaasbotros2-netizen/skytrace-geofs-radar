from __future__ import annotations

import asyncio
import tempfile
import unittest
from unittest.mock import patch

from training.actions import get_action_space
from training.driver import fall_risk_speed_limit, map_guidance_action
from training.protocol import PROTOCOL_VERSION, ProtocolError
from training.server import PendingTransition, TrainingCoordinator, build_dashboard_url, build_parser
from training.tests.common import sample_state, sample_track, sample_vision_observation


class ServerTests(unittest.TestCase):
    def test_default_trainer_settings_update_quickly(self) -> None:
        args = build_parser().parse_args([])
        self.assertEqual(args.rollout_steps, 128)
        self.assertEqual(args.batch_size, 64)
        self.assertEqual(args.train_epochs, 2)

    def test_codespaces_binds_services_for_port_forwarding(self) -> None:
        with patch.dict("os.environ", {"CODESPACES": "true"}):
            args = build_parser().parse_args([])
        self.assertEqual(args.host, "0.0.0.0")
        self.assertEqual(args.dashboard_host, "0.0.0.0")

    def test_dashboard_url_uses_codespaces_forwarded_hosts(self) -> None:
        args = build_parser().parse_args([])
        self.assertEqual(
            build_dashboard_url(args, "wss://my-space-8765.app.github.dev"),
            "https://my-space-8766.app.github.dev/training/dashboard/index.html?ws=wss%3A%2F%2Fmy-space-8765.app.github.dev",
        )

    def test_future_waypoints_follow_checkpoint_order(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            session = self.coordinator(directory).create_session()
            session.track = {
                "checkpoints": [
                    {"checkpointOrder": 2, "center": {"x": 30, "y": 0, "z": 0}},
                    {"checkpointOrder": 0, "center": {"x": 10, "y": 0, "z": 0}},
                    {"checkpointOrder": 1, "center": {"x": 20, "y": 0, "z": 0}},
                ],
                "finishDetectors": [{"center": {"x": 40, "y": 0, "z": 0}}],
            }
            waypoints = TrainingCoordinator._future_route_waypoints(session, {"checkpointIndex": 0})
            self.assertEqual([point["x"] for point in waypoints], [10, 20])

    def test_worker_configuration_allows_longer_start_window(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            coordinator = self.coordinator(directory)
            self.assertEqual(coordinator._normalized_config({})["startTimeoutSeconds"], 30.0)

    def test_map_guide_steers_toward_gates_and_launches(self) -> None:
        actions = get_action_space("bucket9")
        state = sample_state(started=True)
        state["speedKmh"] = 50.0
        state["quaternion"] = {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0}
        state["position"] = {"x": 0.0, "y": 0.0, "z": 0.0}
        state["nextCheckpointDetectors"] = [{"center": {"x": 30.0, "y": 0.0, "z": 100.0}}]
        self.assertEqual(actions[map_guidance_action(state, actions)]["label"], "throttle_left")

        state["nextCheckpointDetectors"] = [{"center": {"x": -30.0, "y": 0.0, "z": 100.0}}]
        self.assertEqual(actions[map_guidance_action(state, actions)]["label"], "throttle_right")

        state["started"] = False
        state["speedKmh"] = 0.0
        self.assertTrue(actions[map_guidance_action(state, actions)]["controls"]["up"])

    def test_map_guidance_action_is_used_for_driver_control(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            coordinator = self.coordinator(directory)
            coordinator.environment_fingerprint = "test"
            coordinator._build_agent(5)
            session = coordinator.create_session()
            state = sample_state(started=True)
            state["speedKmh"] = 50.0
            state["quaternion"] = {"x": 0.0, "y": 0.0, "z": 0.0, "w": 1.0}
            state["position"] = {"x": 0.0, "y": 0.0, "z": 0.0}
            state["nextCheckpointDetectors"] = [{"center": {"x": 30.0, "y": 0.0, "z": 100.0}}]
            action_index, _, _, collect, teacher_action = coordinator._select_action(session, state, [0.0] * 5)
            self.assertEqual(coordinator.action_space[action_index]["label"], "throttle_left")
            self.assertEqual(teacher_action, action_index)
            self.assertTrue(collect)

    def test_map_driver_slows_in_learned_fall_zone(self) -> None:
        actions = get_action_space("bucket9")
        state = sample_state(started=True)
        state["position"] = {"x": 0.0, "y": 2.0, "z": 0.0}
        state["checkpointIndex"] = 1
        state["speedKmh"] = 70.0
        state["nextCheckpointDetectors"] = [{"center": {"x": 0.0, "y": 2.0, "z": 100.0}}]
        zones = [{"x": 0.0, "z": 0.0, "checkpointIndex": 1}]
        self.assertEqual(fall_risk_speed_limit(state, zones), 20.0)
        self.assertEqual(actions[map_guidance_action(state, actions, zones)]["label"], "brake")

    def test_airborne_driver_brakes_until_ground_contact(self) -> None:
        actions = get_action_space("bucket9")
        state = sample_state(started=True)
        state["speedKmh"] = 70.0
        state["heightAboveGround"] = 12.0
        state["wheelState"] = [{"inContact": False}] * 4
        state["nextCheckpointDetectors"] = [{"center": {"x": 0.0, "y": 2.0, "z": 100.0}}]
        self.assertEqual(actions[map_guidance_action(state, actions)]["label"], "brake")

    def test_fall_memory_is_persisted_per_track(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            coordinator = self.coordinator(directory)
            coordinator.fall_memory_by_track["track-b"] = [
                {"x": -5.0, "z": -6.0, "checkpointIndex": 1}
            ]
            session = coordinator.create_session()
            session.config["trackId"] = "track-a"
            session.track = {"trackId": "track-a"}
            session.checkpoint_index = 2
            session.recent_driving_states.extend(
                [
                    {"x": 10.0, "z": 20.0, "checkpointIndex": 2.0},
                    {"x": 20.0, "z": 30.0, "checkpointIndex": 2.0},
                ]
            )
            coordinator._remember_fall(session)
            restored = self.coordinator(directory)
            restored._load_fall_memory("track-a")
            self.assertEqual(len(restored.fall_memory_by_track["track-a"]), 2)
            self.assertEqual(restored.fall_memory_by_track["track-a"][0]["checkpointIndex"], 2)
            self.assertEqual(restored.fall_memory_by_track["track-b"][0]["x"], -5.0)

    def test_worker_agent_receives_map_aware_observation_schema(self) -> None:
        async def exercise() -> None:
            with tempfile.TemporaryDirectory() as directory:
                coordinator = self.coordinator(directory)
                session = coordinator.create_session()
                state = sample_state(started=True)
                state["checkpointIndex"] = 0
                track = sample_track()
                track["checkpoints"] = [
                    {"checkpointOrder": 0, "center": {"x": 10, "y": 1, "z": 10}},
                    {"checkpointOrder": 1, "center": {"x": 20, "y": 2, "z": 20}},
                    {"checkpointOrder": 2, "center": {"x": 30, "y": 3, "z": 30}},
                ]
                await coordinator.on_worker_hello(
                    session,
                    {
                        "type": "hello",
                        "protocol": PROTOCOL_VERSION,
                        "config": {"launchKey": "map-input-test", "checkpointMode": "fresh", "trackId": "test-track"},
                        "sensorConfig": {"sensorAnglesDegrees": list(range(9))},
                        "track": track,
                        "state": state,
                    },
                )
                self.assertEqual(coordinator.agent.obs_dim, 44)
                self.assertEqual(
                    coordinator.feature_names[25:32],
                    [
                        "route_waypoint_1_x",
                        "route_waypoint_1_y",
                        "route_waypoint_1_z",
                        "route_waypoint_2_x",
                        "route_waypoint_2_y",
                        "route_waypoint_2_z",
                        "fall_risk_speed_limit",
                    ],
                )

        asyncio.run(exercise())

    def test_slow_car_at_start_gets_throttle_until_it_moves(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            coordinator = self.coordinator(directory)
            coordinator.environment_fingerprint = "test"
            coordinator._build_agent(5)
            session = coordinator.create_session()

            action_index, _, _, collect, _ = coordinator._select_action(
                session,
                {"started": True, "speedKmh": 4.0, "checkpointIndex": 0},
                [0.0] * 5,
            )

            self.assertEqual(coordinator.action_space[action_index]["label"], "throttle")
            self.assertTrue(collect)

    def coordinator(self, directory: str) -> TrainingCoordinator:
        args = build_parser().parse_args(
            [
                "--checkpoint-dir",
                f"{directory}/checkpoints",
                "--run-dir",
                f"{directory}/runs",
                "--rollout-steps",
                "100",
                "--hidden-size",
                "16",
                "--train-epochs",
                "1",
            ]
        )
        return TrainingCoordinator(args)

    def test_truncation_bootstraps_but_termination_does_not(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            coordinator = self.coordinator(directory)
            coordinator.environment_fingerprint = "test"
            coordinator._build_agent(3)
            session = coordinator.create_session()
            session.pending_rollout.append(PendingTransition([0.0, 0.0, 0.0], 0, -0.2, 10.0, 1.0, 20.0, False, True))
            coordinator._flush_session_rollout(session)
            truncated_return = coordinator.agent.buffer.returns[-1]
            coordinator.agent.buffer.clear()
            session.pending_rollout.append(PendingTransition([0.0, 0.0, 0.0], 0, -0.2, 10.0, 1.0, 20.0, True, False))
            coordinator._flush_session_rollout(session)
            terminated_return = coordinator.agent.buffer.returns[-1]
            self.assertAlmostEqual(truncated_return, 1.0 + coordinator.agent.gamma * 20.0, places=6)
            self.assertAlmostEqual(terminated_return, 1.0, places=6)

    def test_lockstep_replays_duplicate_and_rejects_gap(self) -> None:
        async def exercise() -> None:
            with tempfile.TemporaryDirectory() as directory:
                coordinator = self.coordinator(directory)
                session = coordinator.create_session()
                state = sample_state()
                await coordinator.on_worker_hello(
                    session,
                    {
                        "type": "hello",
                        "protocol": PROTOCOL_VERSION,
                        "config": {"launchKey": "test", "checkpointMode": "fresh", "trackId": "test-track"},
                        "sensorConfig": {"sensorAnglesDegrees": list(range(9))},
                        "track": sample_track(),
                        "state": state,
                    },
                )
                message = {"type": "state", "protocol": PROTOCOL_VERSION, "stepId": 0, "state": state}
                response = await coordinator.on_worker_state(session, message)
                duplicate = await coordinator.on_worker_state(session, message)
                self.assertIs(response, duplicate)
                with self.assertRaises(ProtocolError):
                    await coordinator.on_worker_state(
                        session,
                        {"type": "state", "protocol": PROTOCOL_VERSION, "stepId": 2, "state": sample_state(frame=100)},
                    )

        asyncio.run(exercise())

    def test_visual_hello_builds_scratch_cnn_and_accepts_frames(self) -> None:
        async def exercise() -> None:
            with tempfile.TemporaryDirectory() as directory:
                coordinator = self.coordinator(directory)
                session = coordinator.create_session()
                state = sample_state()
                vision = sample_vision_observation(64, 48)
                response = await coordinator.on_worker_hello(
                    session,
                    {
                        "type": "hello",
                        "protocol": PROTOCOL_VERSION,
                        "config": {
                            "launchKey": "vision-test",
                            "checkpointMode": "fresh",
                            "trackId": "test-track",
                            "observationMode": "vision",
                            "visionWidth": 64,
                            "visionHeight": 48,
                            "visionMemoryFrames": 2,
                        },
                        "sensorConfig": {"sensorAnglesDegrees": list(range(9))},
                        "track": sample_track(),
                        "state": state,
                        "visionObservation": vision,
                    },
                )
                self.assertEqual(coordinator.agent.encoder_type, "cnn")
                self.assertEqual(coordinator.normalizer.passthrough_prefix, 64 * 48 * 3 * 2)
                self.assertEqual(response["featureNames"], ["pixels[2x48x64xRGB]"])
                control = await coordinator.on_worker_state(
                    session,
                    {
                        "type": "state",
                        "protocol": PROTOCOL_VERSION,
                        "stepId": 0,
                        "state": sample_state(frame=100, time_seconds=0.1),
                        "visionObservation": vision,
                    },
                )
                self.assertEqual(control["type"], "control")
                self.assertEqual(len(session.vision_frame_history), 2)

        asyncio.run(exercise())

    def test_checkpoint_success_teaches_the_route_to_other_workers(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            coordinator = self.coordinator(directory)
            teacher = coordinator.create_session()
            for index, (checkpoint, x, y, z) in enumerate(
                [(0, 0.0, 1.0, 0.0), (0, 8.0, 4.0, -8.0), (0, 16.0, 8.0, -16.0), (1, 20.0, 9.0, -12.0)]
            ):
                state = sample_state(index * 100, index * 0.2, started=True, x=x, z=z)
                state["position"]["y"] = y
                state["checkpointIndex"] = checkpoint
                state["distanceToCurrentCheckpoint"] = 30.0 - index
                coordinator.telemetry.observe(teacher.worker_id, teacher.episode, state)
                teacher.checkpoint_index = checkpoint
                coordinator._observe_route_progress(teacher, state)

            self.assertIn("0", coordinator.learned_leg_references)
            learner = coordinator.create_session()
            learner.checkpoint_index = 0
            reference = coordinator._route_reference(learner)
            self.assertIs(reference, coordinator.learned_leg_references["0"])
            self.assertEqual(reference["source"], "learned-checkpoint-leg")
            spatial = coordinator._spatial_snapshot(learner.worker_id)
            self.assertEqual(spatial["routeGuidance"][0]["source"], "learned-checkpoint-leg")


if __name__ == "__main__":
    unittest.main()
