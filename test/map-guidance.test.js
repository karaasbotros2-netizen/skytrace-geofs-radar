import assert from 'node:assert/strict'
import test from 'node:test'
import { mapGuidanceDecision } from '../training/web/map_guidance.js'

const actionSpace = [
  ['coast', {}],
  ['throttle', { up: true }],
  ['throttle_left', { up: true, left: true }],
  ['throttle_right', { up: true, right: true }],
  ['brake', { down: true }],
  ['brake_left', { down: true, left: true }],
  ['brake_right', { down: true, right: true }],
  ['left', { left: true }],
  ['right', { right: true }],
]

function stateForTarget(x) {
  return {
    started: true,
    speedKmh: 50,
    position: { x: 0, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    nextCheckpointDetectors: [{ center: { x, y: 0, z: 100 } }],
  }
}

test('local positive X is car-left and guidance turns left toward that checkpoint', () => {
  const decision = mapGuidanceDecision(stateForTarget(30), actionSpace)
  assert.equal(decision.label, 'throttle_left')
  assert.equal(decision.controls.left, true)
  assert.equal(decision.controls.right, false)
})

test('guidance turns right for a checkpoint to car-right', () => {
  const decision = mapGuidanceDecision(stateForTarget(-30), actionSpace)
  assert.equal(decision.label, 'throttle_right')
  assert.equal(decision.controls.right, true)
  assert.equal(decision.controls.left, false)
})

test('guidance follows finish gates when there are no checkpoints left', () => {
  const state = stateForTarget(0)
  state.nextCheckpointDetectors = []
  state.finishDetectors = [{ center: { x: 0, y: 0, z: 100 } }]
  assert.equal(mapGuidanceDecision(state, actionSpace).label, 'throttle')
})
