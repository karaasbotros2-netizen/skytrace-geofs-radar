function rotateVector(vector = {}, quaternion = {}) {
	const vx = Number(vector.x) || 0;
	const vy = Number(vector.y) || 0;
	const vz = Number(vector.z) || 0;
	const qx = Number(quaternion.x) || 0;
	const qy = Number(quaternion.y) || 0;
	const qz = Number(quaternion.z) || 0;
	const qw = Number(quaternion.w) || 1;
	const ix = qw * vx + qy * vz - qz * vy;
	const iy = qw * vy + qz * vx - qx * vz;
	const iz = qw * vz + qx * vy - qy * vx;
	const iw = -qx * vx - qy * vy - qz * vz;
	return {
		x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
		y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
		z: iz * qw + iw * -qz + ix * -qy - iy * -qx
	};
}

function averageCenter(detectors) {
	const centers = Array.isArray(detectors)
		? detectors.map(detector => detector && detector.center).filter(center => center && "object" === typeof center)
		: [];
	if (centers.length === 0) return null;
	return {
		x: centers.reduce((sum, center) => sum + (Number(center.x) || 0), 0) / centers.length,
		y: centers.reduce((sum, center) => sum + (Number(center.y) || 0), 0) / centers.length,
		z: centers.reduce((sum, center) => sum + (Number(center.z) || 0), 0) / centers.length
	};
}

export function mapGuidanceDecision(state = {}, actionSpace = []) {
	const target = averageCenter(state.nextCheckpointDetectors) || averageCenter(state.finishDetectors);
	if (!target) return null;
	const position = state.position || {};
	const quaternion = state.quaternion || {};
	const localTarget = rotateVector({
		x: target.x - (Number(position.x) || 0),
		y: target.y - (Number(position.y) || 0),
		z: target.z - (Number(position.z) || 0)
	}, {
		x: -(Number(quaternion.x) || 0),
		y: -(Number(quaternion.y) || 0),
		z: -(Number(quaternion.z) || 0),
		w: Number(quaternion.w) || 1
	});
	const targetDistance = Math.hypot(localTarget.x, localTarget.z);
	const steeringAngle = Math.atan2(localTarget.x, localTarget.z);
	const steering = steeringAngle < -0.08 ? 1 : steeringAngle > 0.08 ? -1 : 0;
	const angle = Math.abs(steeringAngle);
	let targetSpeed = angle > 0.9 ? 45 : angle > 0.55 ? 65 : angle > 0.28 ? 90 : 125;
	if (targetDistance < 35) targetSpeed = Math.min(targetSpeed, 60);
	const speed = Math.max(Number(state.speedKmh) || 0, 0);
	const throttle = !state.started || speed < 20 || speed < targetSpeed;
	const brake = !throttle && speed > targetSpeed + 12;
	const label = steering < 0
		? brake ? "brake_left" : throttle ? "throttle_left" : "left"
		: steering > 0
			? brake ? "brake_right" : throttle ? "throttle_right" : "right"
			: brake ? "brake" : throttle ? "throttle" : "coast";
	const actionIndex = actionSpace.findIndex(action => action[0] === label);
	if (actionIndex < 0) return null;
	const [actionLabel, controls] = actionSpace[actionIndex];
	return {
		actionIndex,
		label: actionLabel,
		controls: {
			up: true === controls.up,
			right: true === controls.right,
			down: true === controls.down,
			left: true === controls.left
		},
		logits: [],
		observationSize: 0,
		observationSchema: "map-guidance"
	};
}
