from __future__ import annotations

import math
from typing import Dict, List

from .features import local_target


def fall_risk_speed_limit(
    state: Dict[str, object],
    risk_zones: List[Dict[str, object]] | None = None,
) -> float | None:
    position = state.get("position")
    if not isinstance(position, dict):
        return None
    try:
        x = float(position.get("x", 0.0))
        z = float(position.get("z", 0.0))
        checkpoint = int(state.get("checkpointIndex", 0) or 0)
    except (TypeError, ValueError):
        return None

    nearest_distance = math.inf
    for zone in risk_zones or []:
        if int(zone.get("checkpointIndex", -1)) != checkpoint:
            continue
        dx = x - float(zone["x"])
        dz = z - float(zone["z"])
        nearest_distance = min(nearest_distance, math.hypot(dx, dz))
    if nearest_distance <= 10.0:
        return 20.0
    if nearest_distance <= 22.0:
        return 35.0
    if nearest_distance <= 34.0:
        return 50.0
    return None


def map_guidance_action(
    state: Dict[str, object],
    action_space: List[Dict[str, object]],
    risk_zones: List[Dict[str, object]] | None = None,
) -> int | None:
    detectors = state.get("nextCheckpointDetectors")
    if not isinstance(detectors, list) or not detectors:
        detectors = state.get("finishDetectors")
    valid_detectors = [
        detector
        for detector in detectors
        if isinstance(detector, dict) and isinstance(detector.get("center"), dict)
    ] if isinstance(detectors, list) else []
    if not valid_detectors:
        return None

    target = local_target(state)
    target_distance = math.hypot(target["x"], target["z"])
    steering_angle = math.atan2(target["x"], target["z"])
    steering = 1 if steering_angle < -0.08 else -1 if steering_angle > 0.08 else 0
    angle = abs(steering_angle)

    if angle > 0.9:
        target_speed = 30.0
    elif angle > 0.55:
        target_speed = 45.0
    elif angle > 0.28:
        target_speed = 65.0
    else:
        target_speed = 90.0
    if target_distance < 35.0:
        target_speed = min(target_speed, 45.0)
    risk_limit = fall_risk_speed_limit(state, risk_zones)
    if risk_limit is not None:
        target_speed = min(target_speed, risk_limit)

    speed = max(float(state.get("speedKmh", 0.0)), 0.0)
    ground_sensor = state.get("groundSensor")
    ground_gap = max(
        float(state.get("heightAboveGround", 0.0)),
        float(ground_sensor.get("distance", 0.0)) if isinstance(ground_sensor, dict) else 0.0,
    )
    wheels = state.get("wheelState")
    contact_count = (
        sum(1 for wheel in wheels[:4] if isinstance(wheel, dict) and bool(wheel.get("inContact")))
        if isinstance(wheels, list)
        else 4
    )
    if bool(state.get("started")) and ground_gap > 4.0 and contact_count <= 1:
        target_speed = min(target_speed, 15.0)
    throttle = not bool(state.get("started")) or speed < 20.0 or speed < target_speed
    brake = not throttle and speed > target_speed + 12.0

    if steering < 0:
        label = "brake_left" if brake else "throttle_left" if throttle else "left"
    elif steering > 0:
        label = "brake_right" if brake else "throttle_right" if throttle else "right"
    else:
        label = "brake" if brake else "throttle" if throttle else "coast"
    return next(
        (index for index, action in enumerate(action_space) if action.get("label") == label),
        None,
    )
