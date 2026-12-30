const SCAN_RATIOS = [0.12, 0.2, 0.28, 0.36, 0.44, 0.52, 0.6, 0.68, 0.76, 0.84, 0.9]

export function detectGrid(data, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2
    || data.length < width * height * 4) {
    return null
  }

  const luminance = new Uint8Array(width * height)
  let brightPixelCount = 0
  for (let pixel = 0, offset = 0; pixel < luminance.length; pixel++, offset += 4) {
    const value = Math.round(data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114)
    luminance[pixel] = value
    if (value >= 128) brightPixelCount++
  }

  const horizontal = detectAxis(luminance, width, height, 'horizontal')
  const vertical = detectAxis(luminance, width, height, 'vertical')
  if (!horizontal || !vertical) return null

  const cols = horizontal.centers.length
  const rows = vertical.centers.length
  if (cols < 2 || rows < 2) return null

  const cellPolarity = horizontal.polarity === vertical.polarity
    ? horizontal.polarity
    : brightPixelCount / luminance.length >= 0.5 ? 'bright' : 'dark'

  return {
    cols,
    rows,
    xCenters: horizontal.centers,
    yCenters: vertical.centers,
    cellPolarity,
  }
}

export function getGridGeometry(width, height, detectedGrid, cols, rows) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) return null

  const xCenters = detectedGrid?.cols === cols && detectedGrid.xCenters.length === cols
    ? [...detectedGrid.xCenters]
    : evenCenters(width, cols)
  const yCenters = detectedGrid?.rows === rows && detectedGrid.yCenters.length === rows
    ? [...detectedGrid.yCenters]
    : evenCenters(height, rows)
  const xBounds = getBounds(xCenters, width)
  const yBounds = getBounds(yCenters, height)

  return {
    cols,
    rows,
    xCenters,
    yCenters,
    xBounds,
    yBounds,
    cellWidths: xBounds.slice(1).map((right, index) => right - xBounds[index]),
    cellHeights: yBounds.slice(1).map((bottom, index) => bottom - yBounds[index]),
  }
}

export function nearestCenterIndex(centers, coordinate) {
  let low = 0
  let high = centers.length - 1
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (centers[middle] < coordinate) low = middle + 1
    else high = middle
  }
  if (low > 0 && Math.abs(centers[low - 1] - coordinate) <= Math.abs(centers[low] - coordinate)) {
    return low - 1
  }
  return low
}

export function imageThreshold(data, width, height) {
  const histogram = new Uint32Array(256)
  const pixelCount = width * height
  for (let pixel = 0, offset = 0; pixel < pixelCount; pixel++, offset += 4) {
    const value = Math.round(data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114)
    histogram[value]++
  }
  return otsuThreshold(histogram, pixelCount)
}

function detectAxis(luminance, width, height, axis) {
  const length = axis === 'horizontal' ? width : height
  const crossLength = axis === 'horizontal' ? height : width
  const samples = {
    bright: [],
    dark: [],
  }

  for (let scanIndex = 0; scanIndex < SCAN_RATIOS.length; scanIndex++) {
    const cross = Math.min(crossLength - 1, Math.floor(crossLength * SCAN_RATIOS[scanIndex]))
    const line = new Uint8Array(length)
    for (let position = 0; position < length; position++) {
      const x = axis === 'horizontal' ? position : cross
      const y = axis === 'horizontal' ? cross : position
      line[position] = luminance[y * width + x]
    }

    const { threshold, min, max } = thresholdLine(line)
    if (max - min < 6) continue
    const minRunLength = Math.max(2, length * 0.003)
    for (const polarity of ['bright', 'dark']) {
      const runs = getRuns(line, threshold, polarity, minRunLength)
      if (runs.length < 2) continue
      for (const run of runs) {
        samples[polarity].push({ ...run, scanIndex })
      }
    }
  }

  const profiles = Object.entries(samples)
    .map(([polarity, runs]) => ({
      polarity,
      ...clusterRuns(runs, length),
    }))
    .filter((profile) => profile.centers.length >= 2)
    .sort((a, b) => b.medianRunWidth - a.medianRunWidth
      || b.averageSupport - a.averageSupport
      || b.centers.length - a.centers.length)

  return profiles[0] ?? null
}

function thresholdLine(line) {
  const histogram = new Uint32Array(256)
  let min = 255
  let max = 0
  for (const value of line) {
    histogram[value]++
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  return { threshold: otsuThreshold(histogram, line.length), min, max }
}

function otsuThreshold(histogram, count) {
  let total = 0
  for (let value = 0; value < histogram.length; value++) {
    total += value * histogram[value]
  }

  let backgroundCount = 0
  let backgroundSum = 0
  let bestVariance = -1
  let threshold = 0
  for (let value = 0; value < histogram.length; value++) {
    backgroundCount += histogram[value]
    if (backgroundCount === 0) continue
    const foregroundCount = count - backgroundCount
    if (foregroundCount === 0) break
    backgroundSum += value * histogram[value]
    const backgroundMean = backgroundSum / backgroundCount
    const foregroundMean = (total - backgroundSum) / foregroundCount
    const variance = backgroundCount * foregroundCount * (backgroundMean - foregroundMean) ** 2
    if (variance > bestVariance) {
      bestVariance = variance
      threshold = value
    }
  }
  return threshold
}

function getRuns(line, threshold, polarity, minRunLength) {
  const runs = []
  let runStart = -1
  for (let position = 0; position <= line.length; position++) {
    const matches = position < line.length
      && (polarity === 'bright' ? line[position] > threshold : line[position] <= threshold)
    if (matches && runStart === -1) runStart = position
    if (!matches && runStart !== -1) {
      const length = position - runStart
      if (length >= minRunLength) {
        runs.push({ center: (runStart + position - 1) / 2, width: length })
      }
      runStart = -1
    }
  }
  return runs
}

function clusterRuns(runs, axisLength) {
  if (!runs.length) return { centers: [], medianRunWidth: 0, averageSupport: 0 }

  const sorted = [...runs].sort((a, b) => a.center - b.center)
  const medianWidth = median(sorted.map((run) => run.width))
  const tolerance = Math.max(1, Math.min(axisLength * 0.008, medianWidth * 0.2))
  const clusters = []

  for (const run of sorted) {
    const cluster = clusters.at(-1)
    if (cluster && Math.abs(cluster.center - run.center) <= tolerance) {
      cluster.samples.push(run)
      cluster.center = cluster.samples.reduce((sum, sample) => sum + sample.center, 0) / cluster.samples.length
    } else {
      clusters.push({ center: run.center, samples: [run] })
    }
  }

  const minimumSupport = Math.max(2, Math.ceil(SCAN_RATIOS.length * 0.25))
  const stableClusters = clusters.filter((cluster) => {
    const scans = new Set(cluster.samples.map((sample) => sample.scanIndex))
    return scans.size >= minimumSupport
  })

  return {
    centers: stableClusters.map((cluster) => cluster.center),
    medianRunWidth: median(stableClusters.flatMap((cluster) => cluster.samples.map((sample) => sample.width))),
    averageSupport: stableClusters.length
      ? stableClusters.reduce((sum, cluster) => sum + new Set(cluster.samples.map((sample) => sample.scanIndex)).size, 0) / stableClusters.length
      : 0,
  }
}

function median(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function evenCenters(length, count) {
  return Array.from({ length: count }, (_, index) => (index + 0.5) * length / count)
}

function getBounds(centers, length) {
  if (centers.length === 1) return [0, length]
  const bounds = [Math.max(0, centers[0] - (centers[1] - centers[0]) / 2)]
  for (let index = 1; index < centers.length; index++) {
    bounds.push((centers[index - 1] + centers[index]) / 2)
  }
  bounds.push(Math.min(length, centers.at(-1) + (centers.at(-1) - centers.at(-2)) / 2))
  return bounds
}
