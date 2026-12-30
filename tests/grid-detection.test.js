import test from 'node:test'
import assert from 'node:assert/strict'
import { detectGrid, getGridGeometry, imageThreshold, nearestCenterIndex } from '../src/grid-detection.js'

function createBoard({ width, height, xBounds, yBounds, polarity = 'bright', gradient = 0 }) {
  const data = new Uint8ClampedArray(width * height * 4)
  const isBright = polarity === 'bright'

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const shade = Math.round(gradient * x / width + gradient * y / height)
      const lineValue = isBright ? 32 + shade * 0.2 : 215 - shade * 0.2
      const offset = (y * width + x) * 4
      data[offset] = lineValue
      data[offset + 1] = lineValue
      data[offset + 2] = lineValue
      data[offset + 3] = 255
    }
  }

  for (let row = 0; row < yBounds.length - 1; row++) {
    for (let col = 0; col < xBounds.length - 1; col++) {
      const left = Math.round(xBounds[col] * width)
      const right = Math.round(xBounds[col + 1] * width)
      const top = Math.round(yBounds[row] * height)
      const bottom = Math.round(yBounds[row + 1] * height)
      const insetX = Math.max(2, Math.round((right - left) * 0.055))
      const insetY = Math.max(2, Math.round((bottom - top) * 0.055))

      for (let y = top + insetY; y < bottom - insetY; y++) {
        for (let x = left + insetX; x < right - insetX; x++) {
          const shade = Math.round(gradient * x / width + gradient * y / height)
          const value = isBright ? 224 - shade * 0.2 : 38 + shade * 0.2
          const offset = (y * width + x) * 4
          data[offset] = value
          data[offset + 1] = value
          data[offset + 2] = value
        }
      }
    }
  }

  return { data, width, height }
}

function expectedCenters(bounds, length) {
  return bounds.slice(0, -1).map((edge, index) => (edge + bounds[index + 1]) * length / 2)
}

function assertCenters(actual, expected, tolerance) {
  assert.equal(actual.length, expected.length)
  for (let index = 0; index < expected.length; index++) {
    assert.ok(Math.abs(actual[index] - expected[index]) <= tolerance,
      `center ${index}: expected ${expected[index]}, got ${actual[index]}`)
  }
}

test('detects an uneven grid at a small image resolution', () => {
  const image = createBoard({
    width: 320,
    height: 260,
    xBounds: [0, 0.12, 0.31, 0.53, 0.78, 1],
    yBounds: [0, 0.18, 0.37, 0.69, 1],
  })
  const detected = detectGrid(image.data, image.width, image.height)

  assert.equal(detected.cols, 5)
  assert.equal(detected.rows, 4)
  assert.equal(detected.cellPolarity, 'bright')
  assertCenters(detected.xCenters, expectedCenters([0, 0.12, 0.31, 0.53, 0.78, 1], image.width), 2)
  assertCenters(detected.yCenters, expectedCenters([0, 0.18, 0.37, 0.69, 1], image.height), 2)
})

test('detects a larger grid with uneven spacing and a strong lighting gradient', () => {
  const xBounds = [0, 0.08, 0.19, 0.33, 0.48, 0.63, 0.81, 1]
  const yBounds = [0, 0.11, 0.27, 0.43, 0.61, 0.79, 1]
  const image = createBoard({
    width: 1400,
    height: 900,
    xBounds,
    yBounds,
    gradient: 85,
  })
  const detected = detectGrid(image.data, image.width, image.height)

  assert.equal(detected.cols, 7)
  assert.equal(detected.rows, 6)
  assertCenters(detected.xCenters, expectedCenters(xBounds, image.width), 4)
  assertCenters(detected.yCenters, expectedCenters(yBounds, image.height), 4)
})

test('detects a low-resolution grid with narrow separators', () => {
  const xBounds = [0, 0.21, 0.62, 1]
  const yBounds = [0, 0.38, 1]
  const image = createBoard({
    width: 96,
    height: 72,
    xBounds,
    yBounds,
  })
  const detected = detectGrid(image.data, image.width, image.height)

  assert.equal(detected.cols, 3)
  assert.equal(detected.rows, 2)
  assertCenters(detected.xCenters, expectedCenters(xBounds, image.width), 2)
  assertCenters(detected.yCenters, expectedCenters(yBounds, image.height), 2)
})

test('detects dark cells on a bright background', () => {
  const xBounds = [0, 0.16, 0.44, 0.73, 1]
  const yBounds = [0, 0.29, 0.68, 1]
  const image = createBoard({
    width: 240,
    height: 180,
    xBounds,
    yBounds,
    polarity: 'dark',
    gradient: 60,
  })
  const detected = detectGrid(image.data, image.width, image.height)

  assert.equal(detected.cols, 4)
  assert.equal(detected.rows, 3)
  assert.equal(detected.cellPolarity, 'dark')
  assertCenters(detected.xCenters, expectedCenters(xBounds, image.width), 2)
  assertCenters(detected.yCenters, expectedCenters(yBounds, image.height), 2)
})

test('uses detected centers for hit testing and grid geometry', () => {
  const detected = {
    cols: 3,
    rows: 2,
    xCenters: [25, 88, 170],
    yCenters: [40, 120],
  }
  const geometry = getGridGeometry(200, 160, detected, 3, 2)

  assert.deepEqual(geometry.xCenters, [25, 88, 170])
  assert.deepEqual(geometry.yCenters, [40, 120])
  assert.equal(nearestCenterIndex(geometry.xCenters, 95), 1)
  assert.equal(nearestCenterIndex(geometry.yCenters, 115), 1)
  assert.deepEqual(geometry.xBounds, [0, 56.5, 129, 200])
  assert.deepEqual(getGridGeometry(200, 160, detected, 2, 2).xCenters, [50, 150])
})

test('returns no automatic grid when image contrast is insufficient', () => {
  const image = createBoard({
    width: 160,
    height: 160,
    xBounds: [0, 0.5, 1],
    yBounds: [0, 0.5, 1],
  })
  image.data.fill(180)
  assert.equal(detectGrid(image.data, image.width, image.height), null)
  assert.equal(typeof imageThreshold(image.data, image.width, image.height), 'number')
})
